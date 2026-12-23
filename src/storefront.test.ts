import {
  ForbiddenError,
  NotFoundError,
  Request,
  Response,
  ValidationError,
  test,
  assert,
  equal,
  throws,
} from "@elements/app";
import { configure, StoreOrdersHooks } from "./configure";
import { Carrier, OrderLineInput, PaymentStatus } from "./models";
import { findOrder, findOrderByToken, listOrders } from "./orders";
import accountOrderLoad from "./pages/account-order";
import { AccountOrder } from "./pages/account-order/template";
import accountOrdersLoad from "./pages/account-orders";
import { AccountOrders } from "./pages/account-orders/template";
import checkoutLoad from "./pages/checkout";
import { Checkout } from "./pages/checkout/template";
import checkoutReturnLoad from "./pages/checkout-return";
import { CheckoutReturn } from "./pages/checkout-return/template";
import confirmationLoad from "./pages/confirmation";
import { Confirmation } from "./pages/confirmation/template";
import { checkoutPlace, checkoutQuote } from "./rpc";
import { fulfill, linkOrdersToUser, placeOrder } from "./services";
import {
  Place,
  addressIn,
  makeEmail,
  makeOrder,
  makePaidOrder,
  makePlace,
  paymentOf,
  twoLines,
} from "./test-store";

const RESPONSE = {} as unknown as Response;

function request(params: Record<string, string>, query: Record<string, string> = {}): Request {
  return { params, query, headers: {} } as unknown as Request;
}

/* Hooks of a store whose cart holds the lines given, with every action allowed. */
function shop(lines: OrderLineInput[], hooks: StoreOrdersHooks = {}): void {
  configure(
    { appUrl: "https://store.test", storeName: "Kiln", supportEmail: "help@store.test" },
    {
      authorize: () => true,
      cartLines: () => lines,
      cartLinesOfToken: () => lines,
      cartToken: () => "cart-1",
      startPayment: (order) => ({ url: `https://pay.test/${order.token}` }),
      ...hooks,
    },
  );
}

function formFor(place: Place, email: string) {
  return {
    email,
    shipping: addressIn(place),
    shippingRateId: place.standard.id,
  };
}

test("storefront", () => {
  test("the checkout page has the cart's lines, the countries shipped to and a first quote", () => {
    const place = makePlace();

    shop(twoLines());

    const data = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data }).toHtml();

    equal(data.lines.length, 2);
    equal(data.cartToken, "cart-1");
    equal(data.emailFixed, false);
    equal(data.quote.subtotalCents, 6400);
    assert(data.countries.some((country) => country.code === place.country), "the place is listed");
    assert(page.includes("Continue to payment"), "the page has the button");
    assert(page.includes("Stoneware Mug"), "the summary lists the lines");
    assert(page.includes("Order summary"), "the page has the summary");
    assert(page.includes("$64.00"), "the summary has the subtotal");
  });

  test("an empty cart shows a link to the cart and no form", () => {
    shop([]);

    const data = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data }).toHtml();

    assert(page.includes("Your cart is empty"), "the page says the cart is empty");
    assert(page.includes("href='/cart'"), "the page links to the cart");
    assert(!page.includes("Continue to payment"), "there is no button");
  });

  test("a signed-in shopper's email is fixed, and the form starts with their last address", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: async () => email });
    makeOrder(place, email);
    linkOrdersToUser(email, userId);

    const data = checkoutLoad(request({}), RESPONSE);

    equal(data.emailFixed, true);
    equal(data.form.email, email);
    equal(data.form.name, "Ada Moss");
    equal(data.form.country, place.country);
    equal(data.form.region, place.region);
    equal(data.quote.taxCents, 464);
  });

  test("coming back from the payment page cancels the unpaid order and says so", () => {
    let released = 0;

    shop(twoLines(), {
      onCanceled: () => {
        released += 1;
      },
    });

    const order = makeOrder(makePlace());
    const data = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    assert(data.notice.includes("not completed"), `got ${data.notice}`);
    assert(findOrder(order.id).canceledAt !== null, "the order is canceled");
    equal(released, 1);
    equal(checkoutLoad(request({}, { canceled: "no-such-token" }), RESPONSE).notice, "");
  });

  test("checkoutQuote prices the cart for an address and a shipping method", () => {
    const place = makePlace();

    shop(twoLines());

    const summary = checkoutQuote("cart-1", place.country, place.region, place.express.id);

    equal(summary.lines.length, 2);
    equal(summary.quote.shippingCents, 2500);
    equal(summary.quote.totalCents, 6400 + 2500 + 464);
  });

  test("checkoutPlace places the cart's order under the account and returns the payment page", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();
    const tokens: (string | null)[] = [];

    shop(twoLines(), {
      currentUserId: () => userId,
      currentUserEmail: () => email,
      onPlaced: (order, context) => {
        tokens.push(context.cartToken);
      },
    });

    const started = checkoutPlace("cart-1", formFor(place, "someone.else@test.dev"));
    const placed = listOrders({ email }).orders[0];

    equal(started.url, `https://pay.test/${placed.token}`);
    equal(placed.userId, userId);
    equal(placed.totalCents, 7664);
    equal(tokens, ["cart-1"]);
  });

  test("an out-of-stock refusal from onPlaced names the product, and no order is written", () => {
    const place = makePlace();
    const email = makeEmail();
    const lines = twoLines();

    shop(lines, {
      onPlaced: async () => {
        const error = new Error("out of stock") as Error & { variantId: string; available: number };

        error.variantId = lines[0].variantId;
        error.available = 1;

        throw error;
      },
    });

    const refused = throws(() => checkoutPlace("cart-1", formFor(place, email)));

    assert(refused instanceof ValidationError, `got ${refused}`);
    assert(refused.message.includes("Only 1 of Stoneware Mug, Moss"), `got ${refused}`);
    equal(listOrders({ email }).total, 0);
  });

  test("an empty cart cannot be placed, and an order whose payment cannot start is canceled", () => {
    const place = makePlace();
    const email = makeEmail();

    shop([]);

    const empty = throws(() => checkoutPlace("cart-1", formFor(place, email)));

    shop(twoLines(), {
      startPayment: async () => {
        throw new ValidationError("The payment page is not available.");
      },
    });

    let message = "";

    try {
      checkoutPlace("cart-1", formFor(place, email));
    } catch (error) {
      message = (error as Error).message;
    }

    const left = listOrders({ email });

    assert(empty instanceof ValidationError, `got ${empty}`);
    equal(message, "The payment page is not available.");
    equal(left.total, 1);
    assert(left.orders[0].canceledAt !== null, "the order was canceled");
  });

  test("the return page records the payment, and reports one it cannot confirm", () => {
    shop(twoLines(), {
      confirmPayment: (reference, order) => {
        if (reference === "wrong") {
          return { ...paymentOf(order), reference, amountCents: 1 };
        }

        return { ...paymentOf(order), reference };
      },
    });

    const order = makeOrder(makePlace());
    const failed = checkoutReturnLoad(request({}, { order: order.token, reference: "wrong" }), RESPONSE);
    const page = new CheckoutReturn({ data: failed }).toHtml();

    equal(failed.message, "We could not confirm your payment.");
    equal(failed.orderUrl, `/orders/${order.token}`);
    assert(page.includes("We could not confirm your payment."), "the page says so");
    assert(page.includes(`href='/orders/${order.token}'`), "the page links to the order");
    equal(findOrderByToken(order.token).paymentStatus, PaymentStatus.Pending);

    const missing = throws(() => checkoutReturnLoad(request({}, {}), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
  });

  test("the confirmation page opens with the token and shows the order, with tracking", () => {
    shop([]);

    const order = makePaidOrder(makePlace());

    fulfill(order.id, { carrier: Carrier.Usps, trackingNumber: "9400111", notify: false });

    const data = confirmationLoad(request({ token: order.token }), RESPONSE);
    const page = new Confirmation({ data }).toHtml();
    const sent = JSON.stringify(data);

    equal(data.title, `Order #${order.number}`);
    assert(page.includes("Thank you for your order"), "the page thanks the customer");
    assert(page.includes(`Order #${order.number}`), "the page has the number");
    assert(page.includes("Stoneware Mug"), "the page lists the lines");
    assert(page.includes("$76.64"), "the page has the total");
    assert(page.includes("12 Kiln Lane"), "the page has the address");
    assert(page.includes("9400111"), "the page has the tracking number");
    assert(page.includes("tools.usps.com"), "the page links to tracking");
    assert(page.includes("help@store.test"), "the page names the support address");
    assert(!sent.includes(order.paymentReference ?? "pay_"), "the vendor's payment id is not sent");
    assert(!sent.includes("processorFeeCents"), "the processing fee is not sent");

    const missing = throws(() => confirmationLoad(request({ token: "nope" }), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
  });

  test("an unpaid order's confirmation page says it waits for payment", () => {
    shop([]);

    const order = makeOrder(makePlace());
    const data = confirmationLoad(request({ token: order.token }), RESPONSE);
    const page = new Confirmation({ data }).toHtml();

    assert(page.includes("Your order is waiting for payment"), "the page says so");
  });

  test("the account pages show the signed-in customer's orders and refuse another user's", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();

    shop([], { currentUserId: () => userId });

    const mine = placeOrder({
      userId,
      email,
      shipping: addressIn(place),
      shippingRateId: place.standard.id,
      lines: twoLines(),
    });

    const theirs = makeOrder(place);
    const list = accountOrdersLoad(request({}), RESPONSE);
    const listPage = new AccountOrders({ data: list }).toHtml();
    const one = accountOrderLoad(request({ number: String(mine.number) }), RESPONSE);
    const onePage = new AccountOrder({ data: one }).toHtml();
    const other = throws(() => accountOrderLoad(request({ number: String(theirs.number) }), RESPONSE));

    equal(list.orders.map((order) => order.number), [mine.number]);
    assert(listPage.includes(`href='/account/orders/${mine.number}'`), "an order links to its page");
    assert(listPage.includes("$76.64"), "the list has the total");
    assert(onePage.includes(`Order #${mine.number}`), "the page has the number");
    assert(onePage.includes("Serving Bowl"), "the page lists the lines");
    assert(onePage.includes("href='/account/orders'"), "the page links back to the list");
    assert(other instanceof NotFoundError, `got ${other}`);
  });

  test("the account pages refuse when nobody is signed in", () => {
    shop([], { currentUserId: () => null });

    const list = throws(() => accountOrdersLoad(request({}), RESPONSE));
    const one = throws(() => accountOrderLoad(request({ number: "1001" }), RESPONSE));

    assert(list instanceof ForbiddenError, `got ${list}`);
    assert(one instanceof ForbiddenError, `got ${one}`);
  });

  test("a customer with no orders sees a link to the shop", () => {
    shop([], { currentUserId: () => crypto.randomUUID() });

    const data = accountOrdersLoad(request({}), RESPONSE);
    const page = new AccountOrders({ data }).toHtml();

    assert(page.includes("No orders yet"), "the page says there are none");
    assert(page.includes("Start shopping"), "the page links to the shop");
  });
});
