import {
  AuthError,
  NotFoundError,
  Request,
  Response,
  ValidationError,
  db,
  session,
  test,
  assert,
  equal,
  throws,
} from "@elements/app";
import { configure, StoreOrdersHooks } from "./configure";
import { findCheckoutDraft, removeCheckoutDraft, saveCheckoutDraft } from "./drafts";
import {
  Carrier,
  CheckoutFields,
  MOST_ADDRESS_FIELD,
  MOST_EMAIL,
  OrderLineInput,
  PaymentStatus,
} from "./models";
import { customers, findOrder, findOrderByToken, listOrders, ordersOfUser, pendingOrderOfCart } from "./orders";
import accountOrderLoad from "./pages/account-order";
import { AccountOrder } from "./pages/account-order/template";
import accountOrdersLoad, { ACCOUNT_ORDERS_PAGE_SIZE } from "./pages/account-orders";
import { AccountOrders } from "./pages/account-orders/template";
import checkoutLoad from "./pages/checkout";
import { Checkout } from "./pages/checkout/template";
import checkoutReturnLoad from "./pages/checkout-return";
import { CheckoutReturn } from "./pages/checkout-return/template";
import confirmationLoad from "./pages/confirmation";
import { Confirmation } from "./pages/confirmation/template";
import { saveShippingRate, saveTaxRate } from "./rates";
import customersLoad from "./pages/customers";
import orderLoad from "./pages/order";
import ordersLoad from "./pages/orders";
import {
  checkoutCancel,
  checkoutPlace,
  checkoutQuote,
  checkoutSaveDraft,
  fulfillOrder,
  refundOrder,
} from "./rpc";
import {
  cancelOrder,
  fulfill,
  placeCartOrder,
  placeOrder,
  recordPayment,
  refund,
} from "./services";
import {
  LINKS,
  Place,
  RETURN_LINKS,
  addressIn,
  allowAll,
  confirmedOf,
  makeEmail,
  makeOrder,
  makePaidOrder,
  makePlace,
  paymentOf,
  returnUrls,
  strayAddresses,
  twoLines,
} from "./test-store";

const RESPONSE = {} as unknown as Response;

function request(params: Record<string, string>, query: Record<string, string> = {}): Request {
  return { params, query, headers: {} } as unknown as Request;
}

/* The token of the cart of the test that called shop() last. Each test has
   its own, so no test finds the waiting order of another. */
let cart = "";

/* Hooks of a store whose cart holds the lines given, with every action
   allowed. A test that passes a currentUserId hook has that user signed in
   to its session, as an app's hook answers the session's user. With none
   the shopper is a guest. */
function shop(lines: OrderLineInput[], hooks: StoreOrdersHooks = {}): void {
  const token = `cart-${crypto.randomUUID()}`;
  const user = hooks.currentUserId ? hooks.currentUserId() : null;

  cart = token;

  if (typeof user === "string") {
    session.login(user);
  }

  configure(
    { storeName: "Kiln", supportEmail: "help@store.test" },
    {
      authorize: () => true,
      paymentUrls: returnUrls,
      cartLines: () => lines,
      cartLinesOfToken: () => lines,
      cartToken: () => token,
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

/* The checkout form with nothing typed into it. */
const EMPTY: CheckoutFields = {
  email: "",
  name: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postalCode: "",
  country: "",
  shippingRateId: "",
};

/* The checkout form filled in for a place, with express shipping chosen. */
function fieldsFor(place: Place, email: string): CheckoutFields {
  return {
    email,
    name: "Ada Moss",
    line1: "12 Kiln Lane",
    line2: "Unit 4",
    city: "Portland",
    region: place.region,
    postalCode: "97201",
    country: place.country,
    shippingRateId: place.express.id,
  };
}

test("storefront", () => {
  test("the checkout page has the cart's lines, the countries shipped to and a first quote", () => {
    const place = makePlace();

    shop(twoLines());

    const data = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data, links: LINKS }).toHtml();

    equal(data.lines.length, 2);
    equal(data.cartToken, cart);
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
    const page = new Checkout({ data, links: LINKS }).toHtml();

    assert(page.includes("Your cart is empty"), "the page says the cart is empty");
    assert(page.includes("href='/t-cart'"), "the page links to the cart");
    equal(strayAddresses(page), []);
    assert(!page.includes("Continue to payment"), "there is no button");
  });

  test("an empty cart with no cart link says the cart is empty and draws no link", () => {
    shop([]);

    const data = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data, links: { ...LINKS, cart: null } }).toHtml();

    assert(page.includes("Your cart is empty"), "the page says the cart is empty");
    assert(!page.includes("Go to your cart"), "there is no button to the cart");
    assert(!page.includes("href="), "the page has no link");
  });

  test("a confirmation page with no shop link shows the order and no Continue shopping", () => {
    shop([]);

    const order = makePaidOrder(makePlace());
    const data = confirmationLoad(request({ token: order.token }), RESPONSE);
    const page = new Confirmation({ data, links: { shop: null } }).toHtml();

    assert(page.includes(`Order #${order.number}`), "the page has the number");
    assert(page.includes("help@store.test"), "the page names the support address");
    assert(!page.includes("Continue shopping"), "there is no button to the shop");
    assert(!page.includes("href=''"), "the page has no empty link");
    equal(strayAddresses(page), []);
  });

  test("a customer with no orders and no shop link sees no Start shopping", () => {
    shop([], { currentUserId: () => crypto.randomUUID() });

    const data = accountOrdersLoad(request({}), RESPONSE);
    const links = { order: LINKS.order, shop: null };
    const page = new AccountOrders({ data, links }).toHtml();

    assert(page.includes("No orders yet"), "the page says there are none");
    assert(!page.includes("Start shopping"), "there is no button to the shop");
    assert(!page.includes("href="), "the page has no link");
  });

  test("a signed-in shopper's email is fixed, and the form starts with their last address", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: async () => email });
    makeOrder(place, email, undefined, userId);

    const data = checkoutLoad(request({}), RESPONSE);

    equal(data.emailFixed, true);
    equal(data.form.email, email);
    equal(data.form.name, "Ada Moss");
    equal(data.form.country, place.country);
    equal(data.form.region, place.region);
    equal(data.quote.taxCents, 464);
  });

  test("opening the checkout with an order's token cancels nothing: the page cancels an order of no cart through the rpc", () => {
    let released = 0;

    shop(twoLines(), {
      onCanceled: () => {
        released += 1;
      },
    });

    const place = makePlace();
    const order = makeOrder(place);
    const paid = makePaidOrder(place);

    // The address alone, opened any number of times, changes no order.
    const data = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    assert(data.notice.includes("not completed"), `got ${data.notice}`);
    equal(findOrder(order.id).canceledAt, null);
    equal(released, 0);
    equal(data.cancelToken, order.token);

    // A token of no order, and of a paid order, gives the page nothing to cancel.
    equal(checkoutLoad(request({}, { canceled: "no-such-token" }), RESPONSE).notice, "");
    equal(checkoutLoad(request({}, { canceled: "no-such-token" }), RESPONSE).cancelToken, "");
    equal(checkoutLoad(request({}, { canceled: paid.token }), RESPONSE).cancelToken, "");
    equal(checkoutLoad(request({}), RESPONSE).cancelToken, "");

    // The page's rpc cancels the order whose token it is given, once.
    checkoutCancel(order.token);
    checkoutCancel(order.token);

    assert(findOrder(order.id).canceledAt !== null, "the order is canceled");
    equal(released, 1);
    equal(checkoutLoad(request({}, { canceled: order.token }), RESPONSE).cancelToken, "");

    // It cancels no paid order, and a token of no order is not found.
    checkoutCancel(paid.token);

    equal(findOrder(paid.id).canceledAt, null);
    assert(throws(() => checkoutCancel("no-such-token")) instanceof NotFoundError);
    assert(throws(() => checkoutCancel(String(order.number))) instanceof NotFoundError);
    assert(throws(() => checkoutCancel(order.id)) instanceof NotFoundError);
  });

  test("the merchant's lists, the order page and its rpc functions carry no order's token", () => {
    const place = makePlace();
    const email = makeEmail();

    allowAll();

    const order = makePaidOrder(place, email);
    const listed = listOrders({ email });
    const ofUser = ordersLoad(request({}, { q: email }), RESPONSE);
    const one = orderLoad(request({ number: String(order.number) }), RESPONSE);
    const shipped = fulfillOrder(order.id, { carrier: Carrier.Ups, notify: false });
    const refunded = refundOrder(order.id, { reason: "", restock: false });

    for (const sent of [listed, ofUser, one, shipped, refunded, customersLoad(request({}, { q: email }), RESPONSE)]) {
      const text = JSON.stringify(sent);

      assert(text.includes(email) || text.includes(String(order.number)), "the order is in what was sent");
      assert(!text.includes(order.token), "the token is not in what was sent");
      assert(!text.includes('"token"'), "nothing named token is sent");
      assert(!text.includes('"cartToken"'), "nothing named cartToken is sent");
    }

    equal(findOrder(order.id).token, order.token);
  });

  test("onPaid is given the token of the cart an order was placed from when a vendor's payment is confirmed", () => {
    const place = makePlace();
    const email = makeEmail();
    const tokens: (string | null)[] = [];

    shop(twoLines(), {
      confirmPayment: (vendorId, order) => ({ ...confirmedOf(order), vendorId }),
      onPaid: (order) => {
        tokens.push(order.cartToken);
      },
    });

    const started = checkoutPlace(cart, formFor(place, email));

    // The order is paid when the return page opens it, so it is no longer
    // the cart's waiting order: a route that looks for one finds none.
    checkoutReturnLoad(request({}, { order: started.token, reference: "pay_1" }), RESPONSE);

    equal(findOrderByToken(started.token).paymentStatus, PaymentStatus.Paid);
    equal(tokens, [cart]);
    equal(pendingOrderOfCart(cart), null);

    // The vendor's webhook and the return page both report the payment, and
    // the hook is called for the first.
    checkoutReturnLoad(request({}, { order: started.token, reference: "pay_1" }), RESPONSE);

    equal(tokens, [cart]);
  });

  test("an order placed from no cart gives onPaid a cartToken of null", () => {
    const tokens: (string | null | undefined)[] = [];

    allowAll({
      onPaid: (order) => {
        tokens.push(order.cartToken);
      },
    });

    const order = makeOrder(makePlace());

    recordPayment(order.id, paymentOf(order), undefined, { notify: false });

    equal(tokens, [null]);
  });

  test("onPlaced, onFulfilled, onRefunded and onCanceled are given the cart's token with the order", () => {
    const place = makePlace();
    const seen: [string, string | null][] = [];

    shop(twoLines(), {
      onPlaced: (order) => {
        seen.push(["placed", order.cartToken]);
      },
      onFulfilled: (fulfillment, order) => {
        seen.push(["fulfilled", order.cartToken]);
      },
      onRefunded: (refund, order) => {
        seen.push(["refunded", order.cartToken]);
      },
      onCanceled: (order) => {
        seen.push(["canceled", order.cartToken]);
      },
    });

    const token = cart;
    const first = placeCartOrder({ userId: null, cartToken: token, lines: twoLines(), ...formFor(place, makeEmail()) });

    cancelOrder(first.id);

    const second = placeCartOrder({ userId: null, cartToken: token, lines: twoLines(), ...formFor(place, makeEmail()) });

    recordPayment(second.id, paymentOf(second), undefined, { notify: false });
    fulfill(second.id, { carrier: Carrier.Ups, notify: false });
    refund(second.id, { reason: "", restock: false });

    equal(seen, [
      ["placed", token],
      ["canceled", token],
      ["placed", token],
      ["fulfilled", token],
      ["refunded", token],
    ]);
  });

  test("a canceled order that is then paid has its stock taken once: onPlaced is called before onPaid", () => {
    // The hooks of the inventory README: a placed order holds its units, a
    // paid order sells the units it holds and a canceled order lets them go.
    const seen: string[] = [];
    let held = 0;
    let sold = 0;

    allowAll({
      onPlaced: (order) => {
        seen.push("placed");
        held += order.lines.reduce((sum, line) => sum + line.quantity, 0);
      },
      onPaid: () => {
        seen.push("paid");
        sold += held;
        held = 0;
      },
      onCanceled: () => {
        seen.push("canceled");
        held = 0;
      },
    });

    const order = makeOrder(makePlace());
    const units = order.lines.reduce((sum, line) => sum + line.quantity, 0);

    cancelOrder(order.id);

    const payment = paymentOf(order);
    const paid = recordPayment(order.id, payment, undefined, { notify: false });

    equal(paid.canceledAt, null);
    equal(seen, ["placed", "canceled", "placed", "paid"]);
    equal(sold, units);
    equal(held, 0);

    // The vendor's second report of the same payment takes nothing more.
    recordPayment(order.id, payment, undefined, { notify: false });

    equal(seen, ["placed", "canceled", "placed", "paid"]);
    equal(sold, units);

    // An order that was never canceled is placed once.
    const plain = makeOrder(makePlace());

    recordPayment(plain.id, paymentOf(plain), undefined, { notify: false });

    equal(seen, ["placed", "canceled", "placed", "paid", "placed", "paid"]);
  });

  test("a payment for a canceled order is recorded when onPlaced refuses, and what the hook wrote is undone", () => {
    let placed = 0;
    let paidSeen = 0;

    allowAll({
      onPlaced: (order) => {
        placed += 1;

        if (placed > 1) {
          db.query`
            update storeOrders.orders
            set shippingRateName = 'written by the hook'
            where id = ${order.id}
          `;

          throw new Error("sold since the cancel");
        }
      },
      onPaid: () => {
        paidSeen += 1;
      },
    });

    const order = makeOrder(makePlace());

    cancelOrder(order.id);

    const paid = recordPayment(order.id, paymentOf(order), undefined, { notify: false });

    equal(placed, 2);
    equal(paidSeen, 1);
    assert(paid.paidAt !== null, "the payment is recorded");
    equal(findOrder(order.id).shippingRateName, order.shippingRateName);
  });

  test("no list, no page and no function's answer holds the cartToken a hook is given", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();
    const tokens: (string | null)[] = [];

    shop(twoLines(), {
      currentUserId: () => userId,
      currentUserEmail: () => email,
      confirmPayment: (vendorId, order) => ({ ...confirmedOf(order), vendorId }),
      onPaid: (order) => {
        tokens.push(order.cartToken);
      },
    });

    const token = cart;
    const placed = placeCartOrder({ userId, cartToken: token, lines: twoLines(), ...formFor(place, email) });
    const returned = checkoutReturnLoad(request({}, { order: placed.token, reference: "pay_1" }), RESPONSE);
    const number = String(placed.number);

    const sent: [string, unknown][] = [
      ["placeCartOrder", placed],
      ["checkout-return", returned],
      ["findOrder", findOrder(placed.id)],
      ["findOrderByToken", findOrderByToken(placed.token)],
      ["listOrders", listOrders({ email })],
      ["ordersOfUser", ordersOfUser(userId)],
      ["customers", customers({ query: email })],
      ["orders page", ordersLoad(request({}, { q: email }), RESPONSE)],
      ["order page", orderLoad(request({ number }), RESPONSE)],
      ["customers page", customersLoad(request({}, { q: email }), RESPONSE)],
      ["confirmation page", confirmationLoad(request({ token: placed.token }), RESPONSE)],
      ["account-orders page", accountOrdersLoad(request({}), RESPONSE)],
      ["account-order page", accountOrderLoad(request({ number }), RESPONSE)],
      ["fulfillOrder", fulfillOrder(placed.id, { carrier: Carrier.Ups, notify: false })],
      ["refundOrder", refundOrder(placed.id, { reason: "", restock: false })],
    ];

    // The hook was given the token, so it is stored and every answer below
    // was read from an order that has one.
    equal(tokens, [token]);

    for (const [name, value] of sent) {
      const text = JSON.stringify(value);

      assert(text.includes(number) || text.includes(email) || text.includes(placed.token), `${name} has the order`);
      assert(!text.includes(token), `${name} does not hold the cart's token`);
      assert(!text.includes('"cartToken"'), `${name} has nothing named cartToken`);
    }
  });

  test("the next person at a browser is shown nothing the last shopper typed", () => {
    const place = makePlace();
    const email = makeEmail();
    const lines = twoLines();
    const ada = crypto.randomUUID();
    const ben = crypto.randomUUID();
    let user: string | null = null;

    // One cart, whose cookie stays in the browser, and whoever is signed in.
    shop(lines);

    const token = cart;

    const as = (userId: string | null) => {
      user = userId;
      session.logout();

      if (userId !== null) {
        session.login(userId);
      }

      configure({ storeName: "Kiln" }, {
        authorize: () => true,
        paymentUrls: returnUrls,
        cartLines: () => lines,
        cartLinesOfToken: () => lines,
        cartToken: () => token,
        currentUserId: () => user,
        currentUserEmail: () => (user === ada ? email : user === null ? null : "ben@test.dev"),
        startPayment: (order) => ({ url: `https://pay.test/${order.token}` }),
      });
    };

    /* Whether anything the shopper typed is in what the page is sent. */
    const shows = () => {
      const sent = JSON.stringify(checkoutLoad(request({}), RESPONSE).form);

      return sent.includes("Kiln Lane") || sent.includes("Unit 4") || sent.includes("97201");
    };

    // A signed-in shopper's draft is shown to her, to no guest and to no other user.
    as(ada);
    checkoutSaveDraft(token, fieldsFor(place, email));
    equal(shows(), true);

    as(null);
    equal(shows(), false);
    equal(checkoutLoad(request({}), RESPONSE).form.email, "");

    as(ben);
    equal(shows(), false);

    // Her waiting order is shown to her, to no guest and to no other user.
    as(ada);
    checkoutPlace(token, formFor(place, email));
    equal(findCheckoutDraft(token), null);
    equal(shows(), true);

    as(null);
    equal(shows(), false);

    as(ben);
    equal(shows(), false);

    // A guest's draft is shown to a guest until the cart's order is placed.
    shop(lines);

    const guestCart = cart;
    const guest = makeEmail();

    checkoutSaveDraft(guestCart, fieldsFor(place, guest));

    const typed = checkoutLoad(request({}), RESPONSE).form;

    checkoutPlace(guestCart, formFor(place, guest));

    const order = findOrder(listOrders({ email: guest }).orders[0].id);
    const after = checkoutLoad(request({}), RESPONSE);
    const byLink = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    equal(typed.line1, "12 Kiln Lane");
    equal(findCheckoutDraft(guestCart), null);
    equal(after.form.email, "");
    equal([after.form.name, after.form.line1, after.form.city, after.form.postalCode], ["", "", "", ""]);
    equal([byLink.form.email, byLink.form.line1], ["", ""]);
    assert(!new Checkout({ data: byLink, links: LINKS }).toHtml().includes("Kiln Lane"), "the page has no address");

    // While the order waits, nothing a guest types for the cart is kept.
    checkoutSaveDraft(guestCart, fieldsFor(place, guest));

    equal(findCheckoutDraft(guestCart), null);
    assert(findOrder(order.id).canceledAt === null, "the order still waits for its payment");

    // A guest's draft is not shown to a user who signs in at that browser.
    shop(lines);
    checkoutSaveDraft(cart, fieldsFor(place, guest));

    const left = cart;

    shop(lines, { currentUserId: () => ben, cartToken: () => left });

    equal(checkoutLoad(request({}), RESPONSE).form.line1, "");

    // An emptied cart's draft is deleted.
    shop(lines);
    checkoutSaveDraft(cart, fieldsFor(place, guest));
    lines.length = 0;
    checkoutLoad(request({}), RESPONSE);

    equal(findCheckoutDraft(cart), null);
  });

  test("a signed-in shopper who leaves the payment page finds the checkout as they filled it", () => {
    const place = makePlace();
    const email = makeEmail();
    const userId = crypto.randomUUID();
    const held: string[] = [];
    const released: string[] = [];

    shop(twoLines(), {
      currentUserId: () => userId,
      currentUserEmail: () => email,
      onPlaced: (order) => {
        held.push(order.id);
      },
      onCanceled: (order) => {
        released.push(order.id);
      },
    });

    const fresh = checkoutLoad(request({}), RESPONSE);

    checkoutPlace(cart, { ...formFor(place, email), shippingRateId: place.express.id });

    equal(fresh.form.email, email);

    const order = findOrder(listOrders({ email }).orders[0].id);

    // By the payment page's cancel link, by the Back button and by opening
    // the page again: the same fields each time.
    const byLink = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);
    const byBack = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data: byLink, links: LINKS }).toHtml();

    equal(fresh.form.name, "");
    assert(byLink.notice.includes("not completed"), `got ${byLink.notice}`);
    assert(byLink.notice.includes("not been charged"), `got ${byLink.notice}`);
    equal(byBack.notice, "");

    for (const data of [byLink, byBack]) {
      equal(data.form, {
        email,
        name: "Ada Moss",
        line1: "12 Kiln Lane",
        line2: "",
        city: "Portland",
        region: place.region,
        postalCode: "97201",
        country: place.country,
        shippingRateId: place.express.id,
      });
      equal(data.quote.shippingCents, 2500);
    }

    assert(page.includes(`value='${email}'`), "the page has the email");
    assert(page.includes("value='12 Kiln Lane'"), "the page has the address");
    assert(findOrder(order.id).canceledAt === null, "the order still waits for its payment");
    equal(held, [order.id]);
    equal(released, []);
  });

  test("continuing again goes on with the same order, and its stock is held once", () => {
    const place = makePlace();
    const email = makeEmail();
    const held: string[] = [];
    const released: string[] = [];
    const started: string[] = [];

    shop(twoLines(), {
      onPlaced: (order) => {
        held.push(order.id);
      },
      onCanceled: (order) => {
        released.push(order.id);
      },
      startPayment: (order) => {
        started.push(order.id);

        return { url: `https://pay.test/${order.token}` };
      },
    });

    const first = checkoutPlace(cart, formFor(place, email));

    checkoutLoad(request({}, { canceled: findOrder(listOrders({ email }).orders[0].id).token }), RESPONSE);

    const again = checkoutPlace(cart, formFor(place, email));
    const orders = listOrders({ email });

    equal(again.url, first.url);
    equal(orders.total, 1);
    equal(held, [orders.orders[0].id]);
    equal(released, []);
    equal(started, [orders.orders[0].id, orders.orders[0].id]);
  });

  test("continuing with another shipping rate replaces the waiting order, and one order holds stock", () => {
    const place = makePlace();
    const email = makeEmail();
    const holds = new Set<string>();
    const userId = crypto.randomUUID();

    shop(twoLines(), {
      currentUserId: () => userId,
      currentUserEmail: () => email,
      onPlaced: (order) => {
        holds.add(order.id);
      },
      onCanceled: (order) => {
        holds.delete(order.id);
      },
    });

    checkoutPlace(cart, formFor(place, email));
    checkoutPlace(cart, { ...formFor(place, email), shippingRateId: place.express.id });

    const orders = listOrders({ email }).orders;
    const waiting = orders.filter((order) => order.canceledAt === null);
    const data = checkoutLoad(request({}), RESPONSE);

    equal(orders.length, 2);
    equal(waiting.length, 1);
    equal([...holds], [waiting[0].id]);
    equal(findOrder(waiting[0].id).shippingRateName, "Express");
    equal(data.form.shippingRateId, place.express.id);
  });

  test("a new order that is refused leaves the waiting order and its hold as they were", () => {
    const place = makePlace();
    const email = makeEmail();
    const lines = twoLines();
    let refuse = false;

    // The cancel of the waiting order and the new order are one
    // transaction, so the refusal undoes the cancel and what its hook wrote.
    shop(lines, {
      onPlaced: () => {
        if (refuse) {
          const error = new Error("out of stock") as Error & { variantId: string; available: number };

          error.variantId = lines[0].variantId;
          error.available = 0;

          throw error;
        }
      },
    });

    checkoutPlace(cart, formFor(place, email));
    refuse = true;

    const refused = throws(() => {
      checkoutPlace(cart, { ...formFor(place, email), shippingRateId: place.express.id });
    });

    const orders = listOrders({ email }).orders;

    assert(refused instanceof ValidationError, `got ${refused}`);
    equal(orders.length, 1);
    assert(orders[0].canceledAt === null, "the waiting order is not canceled");
    equal(findOrder(orders[0].id).shippingRateName, "Standard");
  });

  test("a paid order is not a waiting order: the next checkout of the cart starts empty", () => {
    const place = makePlace();
    const email = makeEmail();

    shop(twoLines());
    checkoutPlace(cart, formFor(place, email));

    const order = findOrder(listOrders({ email }).orders[0].id);

    recordPayment(order.id, paymentOf(findOrder(order.id)), undefined, { notify: false });

    const data = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    equal(data.form.email, "");
    equal(data.form.name, "");
    equal(data.notice, "");
  });

  test("a signed-in shopper's waiting order comes before the address of their last order", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: () => email });
    makeOrder(place, email, undefined, userId);

    const moved = { ...addressIn(place), name: "Ada Moss", line1: "9 Wheel Street", city: "Salem" };

    checkoutPlace(cart, { email, shipping: moved, shippingRateId: place.standard.id });

    const data = checkoutLoad(request({}), RESPONSE);

    equal(data.emailFixed, true);
    equal(data.form.email, email);
    equal(data.form.line1, "9 Wheel Street");
    equal(data.form.city, "Salem");
  });

  test("a draft comes back from the checkout page with every field and the rate, with no order placed", () => {
    const place = makePlace();
    const email = makeEmail();

    shop(twoLines());
    checkoutSaveDraft(cart, { ...EMPTY, email, name: "Ada" });
    checkoutSaveDraft(cart, fieldsFor(place, email));

    const data = checkoutLoad(request({}), RESPONSE);
    const page = new Checkout({ data, links: LINKS }).toHtml();

    equal(data.form, fieldsFor(place, email));
    equal(data.quote.shippingRateId, place.express.id);
    equal(data.quote.shippingCents, 2500);
    equal(data.notice, "");
    assert(page.includes(`value='${email}'`), "the page has the email");
    assert(page.includes("value='Unit 4'"), "the page has the second line of the address");
    equal(listOrders({ email }).total, 0);
  });

  test("a draft of one field is saved as it was typed, and the rest of the form is empty", () => {
    shop(twoLines());
    checkoutSaveDraft(cart, { ...EMPTY, email: "ada@" });

    const onlyEmail = checkoutLoad(request({}), RESPONSE).form;

    checkoutSaveDraft(cart, { ...EMPTY, city: " Port" });

    const onlyCity = checkoutLoad(request({}), RESPONSE).form;
    const draft = findCheckoutDraft(cart);

    equal(onlyEmail.email, "ada@");
    equal([onlyEmail.name, onlyEmail.line1, onlyEmail.city, onlyEmail.postalCode], ["", "", "", ""]);
    equal(onlyCity.city, " Port");
    equal([onlyCity.email, onlyCity.name, onlyCity.line1, onlyCity.postalCode], ["", "", "", ""]);
    equal(draft?.city, " Port");
    equal(draft?.email, "");
    equal(draft?.country, "");
    equal(draft?.shippingRateId, "");
  });

  test("a draft's shipping rate that does not ship to its country is not chosen", () => {
    const place = makePlace();
    const elsewhere = makePlace();

    shop(twoLines());
    checkoutSaveDraft(cart, { ...fieldsFor(place, makeEmail()), shippingRateId: elsewhere.express.id });

    const data = checkoutLoad(request({}), RESPONSE);

    equal(data.form.country, place.country);
    equal(data.form.shippingRateId, place.standard.id);
  });

  test("a draft newer than the cart's waiting order starts the form, and an older one does not", () => {
    const place = makePlace();
    const email = makeEmail();
    const minute = 60 * 1000;
    const userId = crypto.randomUUID();
    const account = { currentUserId: () => userId, currentUserEmail: () => email };

    const order = {
      userId,
      email,
      shipping: addressIn(place),
      shippingRateId: place.standard.id,
      lines: twoLines(),
    };

    // The shopper came back from the payment page and typed a new address.
    shop(order.lines, account);
    placeCartOrder({ ...order, cartToken: cart, at: new Date(Date.now() - minute) });
    checkoutSaveDraft(cart, { ...fieldsFor(place, email), line1: "9 Wheel Street" });

    const newer = checkoutLoad(request({}), RESPONSE);

    // A draft that was saved before the order was placed.
    shop(order.lines, account);
    checkoutSaveDraft(cart, { ...fieldsFor(place, email), line1: "9 Wheel Street" });
    placeCartOrder({ ...order, cartToken: cart, at: new Date(Date.now() + minute) });

    const older = checkoutLoad(request({}), RESPONSE);

    equal(newer.form, { ...fieldsFor(place, email), line1: "9 Wheel Street" });
    equal(newer.quote.shippingCents, 2500);
    equal(older.form.line1, "12 Kiln Lane");
    equal(older.form.line2, "");
    equal(older.form.shippingRateId, place.standard.id);
  });

  test("a signed-in shopper who saved a draft, continued and came back finds every field and the rate", () => {
    const place = makePlace();
    const email = makeEmail();
    const userId = crypto.randomUUID();
    const fields = { ...fieldsFor(place, email), line2: "" };

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: () => email });
    checkoutSaveDraft(cart, fields);
    checkoutPlace(cart, { ...formFor(place, email), shippingRateId: place.express.id });

    const order = findOrder(listOrders({ email }).orders[0].id);
    const data = checkoutLoad(request({}, { canceled: order.token }), RESPONSE);

    equal(data.form, fields);
    equal(data.quote.shippingCents, 2500);
    assert(data.notice.includes("not completed"), `got ${data.notice}`);
    assert(findOrder(order.id).canceledAt === null, "the order still waits for its payment");
  });

  test("placing the cart's order deletes its draft, and so does paying it", () => {
    const place = makePlace();
    const email = makeEmail();
    const userId = crypto.randomUUID();

    shop(twoLines(), { currentUserId: () => userId });
    checkoutSaveDraft(cart, fieldsFor(place, email));

    const typed = findCheckoutDraft(cart);

    checkoutPlace(cart, formFor(place, email));

    const placed = findCheckoutDraft(cart);
    const order = findOrder(listOrders({ email }).orders[0].id);

    // A signed-in shopper who came back and typed again has a draft again.
    checkoutSaveDraft(cart, fieldsFor(place, email));

    const again = findCheckoutDraft(cart);

    recordPayment(order.id, paymentOf(findOrder(order.id)), undefined, { notify: false });

    const data = checkoutLoad(request({}), RESPONSE);

    equal(typed?.email, email);
    equal(typed?.userId, userId);
    equal(placed, null);
    equal(again?.email, email);
    equal(findCheckoutDraft(cart), null);
    equal(data.form.line2, "");
  });

  test("a draft is saved only for a cart with lines, and a field longer than its maximum is not kept", () => {
    const place = makePlace();
    const email = makeEmail();
    const lines = twoLines();
    const fields = fieldsFor(place, email);

    // The app's cart answers the lines of its own token and of no other.
    shop(lines, { cartLinesOfToken: (token) => (token === cart ? lines : []) });

    const drafts = () => {
      return db.query<{ total: number }>`
        select count(*)::integer as total
        from storeOrders.checkoutDrafts
        where email = ${email}
      `.firstOrThrow().total;
    };

    // A token no cart has, signed out, with every field a megabyte.
    const huge = "x".repeat(1024 * 1024);

    checkoutSaveDraft(`cart-${crypto.randomUUID()}`, fields);
    checkoutSaveDraft("made-up", { ...fields, name: huge, line1: huge });
    checkoutSaveDraft(huge, fields);
    checkoutSaveDraft({ token: cart } as unknown as string, fields);

    equal(drafts(), 0);

    // The shopper's own cart, with a field past its maximum.
    checkoutSaveDraft(cart, { ...fields, name: "n".repeat(MOST_ADDRESS_FIELD + 1), line1: huge });

    const kept = findCheckoutDraft(cart);

    equal(drafts(), 1);
    equal(kept?.name, "");
    equal(kept?.line1, "");
    equal(kept?.city, "Portland");
    equal(kept?.email, email);

    checkoutSaveDraft(cart, { ...fields, email: `${"e".repeat(MOST_EMAIL)}@test.dev` });

    equal(findCheckoutDraft(cart)?.email, "");

    // The same cart with nothing in it saves nothing more.
    removeCheckoutDraft(cart);
    lines.length = 0;
    checkoutSaveDraft(cart, fields);

    equal(findCheckoutDraft(cart), null);
  });

  test("a guest's email is one mailbox: a second address, a header line and a long text are refused, and nothing is placed or sent", () => {
    const place = makePlace();
    const victim = makeEmail();
    const sent: string[] = [];

    shop(twoLines(), {
      confirmPayment: (vendorId, order) => ({ ...confirmedOf(order), vendorId }),
      onConfirmationEmail: (data) => {
        sent.push(data.to);
      },
    });

    const refusedEmails = [
      `${victim}, b@evil.test`,
      `${victim}\nBcc: b@evil.test`,
      `${victim}\r\nBcc: b@evil.test`,
      `${victim}; b@evil.test`,
      `Ada <${victim}>`,
      `<${victim}>`,
      `${victim} b@evil.test`,
      `ada\u0000@test.dev`,
      `${victim}\u0000`,
      "a@@x.test",
      "@x.test",
      "a@",
      "a(b@evil.test)@x.test",
      "a(b)@x.test",
      `"ada"@test.dev`,
      "ada@",
      "@test.dev",
      "ada",
      `${"e".repeat(MOST_EMAIL)}@test.dev`,
      `a@${".".repeat(200000)}@`,
      `${"a@".repeat(100000)}`,
    ];

    const started = Date.now();

    for (const email of refusedEmails) {
      const refused = throws(() => checkoutPlace(cart, formFor(place, email)));

      assert(refused instanceof ValidationError, `${email.slice(0, 40)}: got ${refused}`);
      equal(refused.message, "That email address is not complete.");
    }

    assert(Date.now() - started < 5000, `took ${Date.now() - started} ms`);

    const direct = throws(() => {
      placeOrder({
        userId: null,
        email: `${victim}, b@evil.test`,
        shipping: addressIn(place),
        shippingRateId: place.standard.id,
        lines: twoLines(),
      });
    });

    assert(direct instanceof ValidationError, `placeOrder: got ${direct}`);
    equal(listOrders({ query: "evil.test" }).total, 0);
    equal(listOrders({ email: victim }).total, 0);
    equal(sent, []);

    // One address, with the spaces a form leaves around it, is taken as it is.
    checkoutPlace(cart, formFor(place, `  ${victim} `));

    const order = listOrders({ email: victim }).orders[0];

    equal(order.email, victim);
    checkoutReturnLoad(request({}, { order: findOrder(order.id).token, reference: "pay_1" }), RESPONSE);
    equal(sent, [victim]);
  });

  test("a part of an address is at most 200 characters and one line of text", () => {
    const place = makePlace();
    const email = makeEmail();

    shop(twoLines());

    const form = formFor(place, email);
    const long = "n".repeat(MOST_ADDRESS_FIELD + 1);

    for (const part of ["name", "line1", "line2", "city", "postalCode", "region"]) {
      const refused = throws(() => checkoutPlace(cart, { ...form, shipping: { ...form.shipping, [part]: long } }));

      assert(refused instanceof ValidationError, `${part}: got ${refused}`);
      equal(refused.message, "A part of an address is at most 200 characters.");
    }

    equal(listOrders({ email }).total, 0);

    checkoutPlace(cart, {
      ...form,
      shipping: { ...form.shipping, name: "Ada\r\nMoss\u0000", line2: "Unit 4\n\nBcc: x@evil.test" },
    });

    const order = findOrder(listOrders({ email }).orders[0].id);

    equal(order.shipping.name, "Ada  Moss");
    equal(order.shipping.line2, "Unit 4  Bcc: x@evil.test");
  });

  test("a cart with no token saves no draft, and removing a draft leaves the cart with none", () => {
    const place = makePlace();
    const email = makeEmail();

    shop(twoLines());
    checkoutSaveDraft(null, fieldsFor(place, email));
    saveCheckoutDraft("", fieldsFor(place, email));

    const saved = db.query<{ total: number }>`
      select count(*) as total
      from storeOrders.checkoutDrafts
      where email = ${email}
    `.firstOrThrow();

    checkoutSaveDraft(cart, fieldsFor(place, email));
    removeCheckoutDraft(cart);

    equal(saved.total, 0);
    equal(findCheckoutDraft(cart), null);
  });

  test("a signed-in shopper's email is the account's, whatever the draft holds", () => {
    const place = makePlace();
    const email = makeEmail();

    const userId = crypto.randomUUID();

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: () => email });
    checkoutSaveDraft(cart, fieldsFor(place, "someone.else@test.dev"));

    const data = checkoutLoad(request({}), RESPONSE);

    equal(data.emailFixed, true);
    equal(data.form.email, email);
    equal(data.form.line2, "Unit 4");
  });

  test("checkoutQuote prices the cart for an address and a shipping method", () => {
    const place = makePlace();

    shop(twoLines());

    const summary = checkoutQuote(cart,place.country, place.region, place.express.id);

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

    const started = checkoutPlace(cart,formFor(place, "someone.else@test.dev"));
    const placed = findOrder(listOrders({ email }).orders[0].id);

    equal(started.url, `https://pay.test/${placed.token}`);
    equal(placed.userId, userId);
    equal(placed.totalCents, 7664);
    equal(tokens, [cart]);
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

    const refused = throws(() => checkoutPlace(cart,formFor(place, email)));

    assert(refused instanceof ValidationError, `got ${refused}`);
    assert(refused.message.includes("Only 1 of Stoneware Mug, Moss"), `got ${refused}`);
    equal(listOrders({ email }).total, 0);
  });

  test("an empty cart cannot be placed, and an order whose payment cannot start is canceled", () => {
    const place = makePlace();
    const email = makeEmail();

    shop([]);

    const empty = throws(() => checkoutPlace(cart,formFor(place, email)));

    shop(twoLines(), {
      startPayment: async () => {
        throw new ValidationError("The payment page is not available.");
      },
    });

    let message = "";

    try {
      checkoutPlace(cart,formFor(place, email));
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
      confirmPayment: (vendorId, order) => {
        if (vendorId === "wrong") {
          return { ...confirmedOf(order), vendorId, amountCents: 1 };
        }

        return { ...confirmedOf(order), vendorId };
      },
    });

    const order = makeOrder(makePlace());
    const failed = checkoutReturnLoad(request({}, { order: order.token, reference: "wrong" }), RESPONSE);
    const page = new CheckoutReturn({ data: failed, links: RETURN_LINKS }).toHtml();

    equal(failed.confirmed, false);
    equal(failed.message, "We could not confirm your payment.");
    equal(failed.token, order.token);

    // With no reference nothing was asked and nothing is paid, so nothing
    // is confirmed and the app's route does not go on to the order.
    const bare = checkoutReturnLoad(request({}, { order: order.token }), RESPONSE);

    equal(bare.confirmed, false);
    equal(bare.message, "We could not confirm your payment.");
    assert(page.includes("We could not confirm your payment."), "the page says so");
    assert(page.includes(`href='/t-thanks/${order.token}'`), "the page links to the order");
    equal(strayAddresses(page), []);
    equal(findOrderByToken(order.token).paymentStatus, PaymentStatus.Pending);

    // A payment that is confirmed is recorded, and the app's route is told
    // so: it redirects to its own confirmation page for the token.
    const made = checkoutReturnLoad(request({}, { order: order.token, reference: "right" }), RESPONSE);

    equal(made.confirmed, true);
    equal(made.message, "");
    equal(made.token, order.token);
    equal(findOrderByToken(order.token).paymentStatus, PaymentStatus.Paid);

    const missing = throws(() => checkoutReturnLoad(request({}, {}), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
  });

  test("the confirmation page opens with the token and shows the order, with tracking", () => {
    shop([]);

    const order = makePaidOrder(makePlace());

    fulfill(order.id, { carrier: Carrier.Usps, trackingNumber: "9400111", notify: false });

    const data = confirmationLoad(request({ token: order.token }), RESPONSE);
    const page = new Confirmation({ data, links: LINKS }).toHtml();
    const sent = JSON.stringify(data);

    equal(data.title, `Order #${order.number}`);
    assert(page.includes("Thank You for Your Order"), "the page thanks the customer");
    assert(page.includes(`Order #${order.number}`), "the page has the number");
    assert(page.includes("Stoneware Mug"), "the page lists the lines");
    assert(page.includes("$76.64"), "the page has the total");
    assert(page.includes("12 Kiln Lane"), "the page has the address");
    assert(page.includes("9400111"), "the page has the tracking number");
    assert(page.includes("tools.usps.com"), "the page links to tracking");
    assert(page.includes("help@store.test"), "the page names the support address");
    assert(page.includes("href='/t-shop'"), "the page links to the shop");
    equal(strayAddresses(page), []);
    assert(!sent.includes(order.vendorId ?? "pay_"), "the vendor's payment id is not sent");
    assert(!sent.includes("processorFeeCents"), "the processing fee is not sent");

    const missing = throws(() => confirmationLoad(request({ token: "nope" }), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
  });

  test("an unpaid order's confirmation page says it waits for payment", () => {
    shop([]);

    const order = makeOrder(makePlace());
    const data = confirmationLoad(request({ token: order.token }), RESPONSE);
    const page = new Confirmation({ data, links: LINKS }).toHtml();

    assert(page.includes("Your Order Is Waiting for Payment"), "the page says so");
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
    const listPage = new AccountOrders({ data: list, links: LINKS }).toHtml();
    const one = accountOrderLoad(request({ number: String(mine.number) }), RESPONSE);
    const onePage = new AccountOrder({ data: one, links: LINKS }).toHtml();
    const other = throws(() => accountOrderLoad(request({ number: String(theirs.number) }), RESPONSE));

    equal(list.orders.map((order) => order.number), [mine.number]);
    assert(listPage.includes(`href='/t-orders/${mine.number}'`), "an order links to its page");
    equal(strayAddresses(listPage), []);
    assert(listPage.includes("$76.64"), "the list has the total");
    assert(onePage.includes(`Order #${mine.number}`), "the page has the number");
    assert(onePage.includes("Serving Bowl"), "the page lists the lines");
    assert(onePage.includes("href='/t-orders'"), "the page links back to the list");
    equal(strayAddresses(onePage), []);
    assert(other instanceof NotFoundError, `got ${other}`);
  });

  test("the account orders page reads one page of a customer's orders and counts them all", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();
    const extra = 2;

    shop([], { currentUserId: () => userId });

    const before = accountOrdersLoad(request({}), RESPONSE);

    for (let day = 1; day <= ACCOUNT_ORDERS_PAGE_SIZE + extra; day++) {
      placeOrder({
        userId,
        email,
        shipping: addressIn(place),
        shippingRateId: place.standard.id,
        lines: twoLines(),
        at: new Date(Date.UTC(2026, 2, day, 12)),
      });
    }

    const first = accountOrdersLoad(request({}), RESPONSE);
    const second = accountOrdersLoad(request({}, { page: "2" }), RESPONSE);
    const firstPage = new AccountOrders({ data: first, links: LINKS }).toHtml();
    const numbers = [...first.orders, ...second.orders].map((order) => order.number);

    equal(first.total - before.total, ACCOUNT_ORDERS_PAGE_SIZE + extra);
    equal(first.orders.length - before.orders.length, ACCOUNT_ORDERS_PAGE_SIZE);
    equal(second.orders.length, extra);
    equal(second.page, 2);
    equal(new Set(numbers).size, ACCOUNT_ORDERS_PAGE_SIZE + extra);
    assert(first.orders[0].placedAt > second.orders[0].placedAt, "the newest orders are first");
    assert(firstPage.includes("href='?page=2'"), "the page links to the next one with a query string");
    equal(strayAddresses(firstPage), []);
  });

  test("the checkout page starts with the address of the customer's latest order", () => {
    const place = makePlace();
    const userId = crypto.randomUUID();
    const email = makeEmail();

    shop(twoLines(), { currentUserId: () => userId, currentUserEmail: () => email });

    const before = checkoutLoad(request({}), RESPONSE);

    for (const line1 of ["1 First Street", "2 Second Street"]) {
      placeOrder({
        userId,
        email,
        shipping: { ...addressIn(place), line1 },
        shippingRateId: place.standard.id,
        lines: twoLines(),
        at: new Date(line1.startsWith("1") ? "2026-03-01T12:00:00Z" : "2026-03-02T12:00:00Z"),
      });
    }

    const after = checkoutLoad(request({}), RESPONSE);

    equal(before.form.line1, "");
    equal(after.form.line1, "2 Second Street");
    equal(after.form.country, place.country);
  });

  test("an address in a country with listed regions has one of them, so tax is not avoided by sending no region", () => {
    const email = makeEmail();
    const place = makePlace();
    const post = saveShippingRate({ name: "Post", countries: ["AU"], priceCents: 800 });

    saveTaxRate({ country: "AU", region: "TAS", name: "GST", rateBasisPoints: 1000 });
    shop(twoLines());

    const form = (region: string | null, country: string = "AU") => {
      return {
        email,
        shipping: { ...addressIn(place), region, country },
        shippingRateId: country === "AU" ? post.id : place.standard.id,
      };
    };

    for (const region of [null, "", "   ", "ZZ", "Tasmania", "TAS; --"]) {
      const refused = throws(() => checkoutPlace(cart, form(region)));

      assert(refused instanceof ValidationError, `region ${region}: got ${refused}`);
      equal(refused.message, "An address has a state or province.");
    }

    const direct = throws(() => {
      placeOrder({
        userId: null,
        email,
        shipping: { ...addressIn(place), region: null, country: "AU" },
        shippingRateId: post.id,
        lines: twoLines(),
      });
    });

    assert(direct instanceof ValidationError, `placeOrder: got ${direct}`);
    equal(listOrders({ email }).total, 0);

    // The region as a shopper's browser sends it, in any case, is taxed.
    checkoutPlace(cart, form(" tas "));

    const taxed = findOrder(listOrders({ email }).orders[0].id);

    equal(taxed.shipping.region, "TAS");
    equal(taxed.taxLines.map((line) => line.amountCents), [640]);

    // A country whose regions the package does not list, and where no tax
    // rate names a region, takes an address with no region.
    const other = makeEmail();
    const plain = saveShippingRate({ name: "Plain post", countries: ["QQ"], priceCents: 800 });

    checkoutPlace(cart, {
      email: other,
      shipping: { ...addressIn(place), region: null, country: "QQ" },
      shippingRateId: plain.id,
    });

    equal(listOrders({ email: other }).total, 1);
  });

  test("where a tax rate of the merchant's names a region of a country, an address there has a region", () => {
    const email = makeEmail();

    // A made-up country the package lists no regions for, with one rate of
    // 7.25% for one region and no rate for the country.
    const place = makePlace();

    shop(twoLines());

    const form = (region: string | null) => {
      return { email, shipping: { ...addressIn(place), region }, shippingRateId: place.standard.id };
    };

    const taxOf = () => {
      const order = findOrder(listOrders({ email }).orders[0].id);

      cancelOrder(order.id);

      return order.taxLines.map((line) => line.amountCents);
    };

    for (const region of [null, "", "   "]) {
      const refused = throws(() => checkoutPlace(cart, form(region)));

      assert(refused instanceof ValidationError, `region ${region}: got ${refused}`);
      equal(refused.message, "An address has a state or province.");
    }

    equal(listOrders({ email }).total, 0);

    // The region the rate names is charged its rate.
    checkoutPlace(cart, form(place.region.toLowerCase()));
    equal(taxOf(), [464]);

    // Another region is a region: it is charged the country's own rate,
    // which this merchant has not set, and then has.
    checkoutPlace(cart, form("ELSEWHERE"));
    equal(taxOf(), []);

    saveTaxRate({ country: place.country, name: "National tax", rateBasisPoints: 100 });

    checkoutPlace(cart, form("ELSEWHERE"));
    equal(taxOf(), [64]);

    checkoutPlace(cart, form(place.region));
    equal(taxOf(), [64, 464]);

    // With the country's rate set, no region is still refused, so the
    // region's rate is not left out by omission.
    assert(throws(() => checkoutPlace(cart, form(null))) instanceof ValidationError);
  });

  test("the account pages refuse when nobody is signed in, and when the app names no user", () => {
    shop([], { currentUserId: () => null });

    const list = throws(() => accountOrdersLoad(request({}), RESPONSE));
    const one = throws(() => accountOrderLoad(request({ number: "1001" }), RESPONSE));

    assert(list instanceof AuthError, `got ${list}`);
    assert(one instanceof AuthError, `got ${one}`);

    // A session with a user whose id the app's hook does not answer.
    session.login(crypto.randomUUID());

    assert(throws(() => accountOrdersLoad(request({}), RESPONSE)) instanceof AuthError);
    assert(throws(() => accountOrderLoad(request({ number: "1001" }), RESPONSE)) instanceof AuthError);
  });

  test("a customer with no orders sees a link to the shop", () => {
    shop([], { currentUserId: () => crypto.randomUUID() });

    const data = accountOrdersLoad(request({}), RESPONSE);
    const page = new AccountOrders({ data, links: LINKS }).toHtml();

    assert(page.includes("No orders yet"), "the page says there are none");
    assert(page.includes("href='/t-shop'"), "the page links to the shop");
    equal(strayAddresses(page), []);
  });
});
