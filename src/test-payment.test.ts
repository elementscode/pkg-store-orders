import {
  ForbiddenError,
  NotFoundError,
  Request,
  Response,
  test,
  assert,
  equal,
  throws,
} from "@elements/app";
import { configure, StoreOrdersHooks } from "./configure";
import { Order, OrderEventKind, PaymentMode, PaymentStatus } from "./models";
import { findOrder, listOrders, pendingOrderOfCart } from "./orders";
import checkoutReturnLoad from "./pages/checkout-return";
import testPaymentLoad from "./pages/test-payment";
import { TestPayment } from "./pages/test-payment/template";
import { checkoutPayTest, checkoutPlace } from "./rpc";
import { beginPayment, cancelOrder, confirmReturn, recordTestPayment } from "./services";
import {
  NoPaymentProviderError,
  paymentModeOf,
  testPaymentId,
  testPaymentOpen,
} from "./test-payment";
import {
  TEST_PAYMENT_LINKS,
  addressIn,
  makeEmail,
  makeOrder,
  makePlace,
  markDeployMachine,
  returnUrls,
  strayAddresses,
  twoLines,
} from "./test-store";

const RESPONSE = {} as unknown as Response;

function request(params: Record<string, string>, query: Record<string, string> = {}): Request {
  return { params, query, headers: {} } as unknown as Request;
}

/* What the hooks of the last store() call were told. */
let paid: string[] = [];
let mailed: string[] = [];

/* Hooks of a store whose cart holds two lines, with every action allowed
   and no payment hooks unless a test passes them. It counts the orders the
   onPaid hook and the confirmation email hook were given. */
function store(hooks: StoreOrdersHooks = {}): void {
  paid = [];
  mailed = [];

  configure({ storeName: "Kiln" }, {
    authorize: () => true,
    cartLines: () => twoLines(),
    cartLinesOfToken: () => twoLines(),
    cartToken: () => null,
    onPaid: (order) => {
      paid.push(order.id);
    },
    onConfirmationEmail: (data) => {
      mailed.push(data.orderId);
    },
    ...hooks,
  });
}

/* The references a person might put in the return page's address to get an
   order marked paid. */
function guesses(order: Order): string[] {
  return [
    testPaymentId(order.id),
    `test-${order.id}`,
    `test_${order.token}`,
    order.id,
    order.token,
    "test",
    "paid",
  ];
}

function statusOf(order: Order): PaymentStatus {
  return findOrder(order.id).paymentStatus;
}

test("test payment", () => {
  test("payment hooks mean the vendor, none means the test payment, and none on a deploy machine means no payment", () => {
    equal(paymentModeOf(true, false), PaymentMode.Vendor);
    equal(paymentModeOf(true, true), PaymentMode.Vendor);
    equal(paymentModeOf(false, false), PaymentMode.Test);
    equal(paymentModeOf(false, true), PaymentMode.None);
    equal(testPaymentOpen(PaymentMode.Test), true);
    equal(testPaymentOpen(PaymentMode.None), false);
    equal(testPaymentOpen(PaymentMode.Vendor), false);
  });

  test("on a deploy machine with no payment hooks, no path marks an order paid", () => {
    const place = makePlace();
    const email = makeEmail();

    store();

    const order = makeOrder(place);
    const none = PaymentMode.None;

    // The functions that decide, told the mode: the same on any machine.
    assert(throws(() => beginPayment(order.id, none)) instanceof NoPaymentProviderError, "beginPayment");
    assert(throws(() => recordTestPayment(order.token, none)) instanceof NoPaymentProviderError, "recordTestPayment");

    for (const reference of guesses(order)) {
      equal(confirmReturn(order.token, reference, none).paymentStatus, PaymentStatus.Pending);
    }

    equal(statusOf(order), PaymentStatus.Pending);

    // Every address and rpc function a browser reaches, on a machine marked
    // as a deploy machine.
    markDeployMachine(true);

    try {
      const placing = throws(() => {
        checkoutPlace(null, {
          email,
          shipping: addressIn(place),
          shippingRateId: place.standard.id,
        });
      });

      const paying = throws(() => checkoutPayTest(order.token));
      const opening = throws(() => testPaymentLoad(request({ token: order.token }), RESPONSE));

      assert(placing instanceof NoPaymentProviderError, `checkoutPlace: got ${placing}`);
      equal(placing.message, "No payment provider is set up, so an order cannot be paid yet.");
      assert(paying instanceof NoPaymentProviderError, `checkoutPayTest: got ${paying}`);
      assert(opening instanceof NotFoundError, `the test payment page: got ${opening}`);

      for (const reference of guesses(order)) {
        checkoutReturnLoad(request({}, { order: order.token, reference }), RESPONSE);

        equal(statusOf(order), PaymentStatus.Pending);
      }

      for (const name of ["session_id", "payment_intent", "payment", "ref", "id"]) {
        checkoutReturnLoad(request({}, { order: order.token, [name]: testPaymentId(order.id) }), RESPONSE);
      }
    } finally {
      markDeployMachine(false);
    }

    const after = findOrder(order.id);

    equal(after.paymentStatus, PaymentStatus.Pending);
    equal(after.paidAt, null);
    equal(after.vendorId, null);
    equal(after.events.map((event) => event.kind), [OrderEventKind.Placed]);
    equal(listOrders({ email }).total, 0);
    equal(paid, []);
    equal(mailed, []);
  });

  test("on a development machine with no payment hooks, the checkout leads to the test payment page, and Pay pays the order once", () => {
    const place = makePlace();
    const email = makeEmail();

    store();

    const started = checkoutPlace(null, {
      email,
      shipping: addressIn(place),
      shippingRateId: place.standard.id,
    });

    const order = findOrder(listOrders({ email }).orders[0].id);

    equal(started, { url: null, token: order.token });
    equal(statusOf(order), PaymentStatus.Pending);

    // No address pays an order: only the page's Pay button does.
    for (const reference of guesses(order)) {
      checkoutReturnLoad(request({}, { order: order.token, reference }), RESPONSE);
    }

    equal(statusOf(order), PaymentStatus.Pending);

    const data = testPaymentLoad(request({ token: order.token }), RESPONSE);

    equal(data.paid, false);
    equal(data.number, order.number);
    equal(data.totalCents, 7664);

    checkoutPayTest(order.token);
    checkoutPayTest(order.token);

    const after = findOrder(order.id);

    equal(after.paymentStatus, PaymentStatus.Paid);
    equal(after.vendor, "test");
    equal(after.vendorId, testPaymentId(order.id));
    equal(after.paidCents, 7664);
    equal(after.processorFeeCents, 0);
    equal(paid, [order.id]);
    equal(mailed, [order.id]);
    equal(testPaymentLoad(request({ token: order.token }), RESPONSE).paid, true);
  });

  test("onPaid is given the token of the cart an order was placed from when the test payment pays it", () => {
    const place = makePlace();
    const email = makeEmail();
    const cart = `cart-${crypto.randomUUID()}`;
    const tokens: (string | null)[] = [];

    store({
      onPaid: (order) => {
        tokens.push(order.cartToken);
      },
    });

    const started = checkoutPlace(cart, {
      email,
      shipping: addressIn(place),
      shippingRateId: place.standard.id,
    });

    equal(pendingOrderOfCart(cart)?.token, started.token);
    equal(tokens, []);

    checkoutPayTest(started.token);

    // The order is paid before any page opens, so the cart has no waiting
    // order for a page to match: the hook is where the app learns the cart.
    equal(tokens, [cart]);
    equal(pendingOrderOfCart(cart), null);

    const page = testPaymentLoad(request({ token: started.token }), RESPONSE);
    const back = checkoutReturnLoad(request({}, { order: started.token }), RESPONSE);

    equal(back.confirmed, true);
    equal(tokens, [cart]);

    for (const sent of [page, back]) {
      const text = JSON.stringify(sent);

      assert(!text.includes(cart), "the page does not hold the cart's token");
      assert(!text.includes('"cartToken"'), "the page has nothing named cartToken");
    }
  });

  test("an app that passed payment hooks has no test payment", () => {
    store({
      paymentUrls: returnUrls,
      startPayment: (order) => ({ url: `https://pay.test/${order.token}` }),
      confirmPayment: (vendorId, order) => {
        return {
          paid: false,
          vendor: "card",
          vendorId,
          amountCents: order.totalCents,
          feeCents: 0,
          paidAt: new Date(),
          orderId: order.id,
          currency: order.currency,
        };
      },
    });

    const order = makeOrder(makePlace());
    const paying = throws(() => checkoutPayTest(order.token));
    const opening = throws(() => testPaymentLoad(request({ token: order.token }), RESPONSE));

    assert(paying instanceof ForbiddenError, `got ${paying}`);
    assert(throws(() => recordTestPayment(order.token, PaymentMode.Vendor)) instanceof ForbiddenError);
    assert(opening instanceof NotFoundError, `got ${opening}`);
    equal(beginPayment(order.id), { url: `https://pay.test/${order.token}`, token: order.token });
    equal(statusOf(order), PaymentStatus.Pending);
    equal(paid, []);
  });

  test("the test payment page shows the order and links only where the app says", () => {
    store();

    const order = makeOrder(makePlace());
    const data = testPaymentLoad(request({ token: order.token }), RESPONSE);
    const page = new TestPayment({ data, links: TEST_PAYMENT_LINKS }).toHtml();

    assert(page.includes("Test payment: no card is charged"), "the page says it is a test");
    assert(page.includes(`Order #${order.number}`), "the order is named");
    assert(page.includes("Stoneware Mug"), "a line is listed");
    assert(page.includes("Pay $76.64"), "the button names the total");
    assert(page.includes(`href='/t-pay/form?canceled=${order.token}'`), "Cancel leads to the checkout");
    equal(strayAddresses(page), []);

    recordTestPayment(order.token);

    const after = testPaymentLoad(request({ token: order.token }), RESPONSE);
    const paidPage = new TestPayment({ data: after, links: TEST_PAYMENT_LINKS }).toHtml();

    assert(!paidPage.includes("Pay $76.64"), "a paid order has no Pay button");
    assert(paidPage.includes(`href='/t-pay/back?order=${order.token}'`), "a paid order links to its page");
    equal(strayAddresses(paidPage), []);
  });

  test("a token of no order and a canceled order have no test payment page, and a canceled order is not paid", () => {
    store();

    const order = makeOrder(makePlace());

    cancelOrder(order.id);

    assert(throws(() => testPaymentLoad(request({ token: "no-such-token" }), RESPONSE)) instanceof NotFoundError);
    assert(throws(() => testPaymentLoad(request({ token: order.token }), RESPONSE)) instanceof NotFoundError);
    assert(throws(() => testPaymentLoad(request({}), RESPONSE)) instanceof NotFoundError);
    equal(throws(() => checkoutPayTest(order.token)).message, `Order #${order.number} was canceled.`);
    assert(throws(() => checkoutPayTest("no-such-token")) instanceof NotFoundError);
    equal(statusOf(order), PaymentStatus.Pending);
    equal(paid, []);
  });
});
