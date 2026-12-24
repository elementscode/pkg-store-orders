import { AuthError, ForbiddenError, Request, Response, session, test, assert, equal, throws } from "@elements/app";
import { allows, authorize, configure } from "./configure";
import { Carrier, StoreOrdersAction } from "./models";
import { findOrder, listOrders } from "./orders";
import { listShippingRates } from "./rates";
import * as rpcs from "./rpc";
import accountOrderLoad from "./pages/account-order";
import accountOrdersLoad from "./pages/account-orders";
import checkoutLoad from "./pages/checkout";
import checkoutReturnLoad from "./pages/checkout-return";
import confirmationLoad from "./pages/confirmation";
import customersLoad from "./pages/customers";
import { Customers } from "./pages/customers/template";
import orderLoad from "./pages/order";
import ordersLoad from "./pages/orders";
import shippingRatesLoad from "./pages/shipping-rates";
import { ShippingRates } from "./pages/shipping-rates/template";
import taxRatesLoad from "./pages/tax-rates";
import { TaxRates } from "./pages/tax-rates/template";
import testPaymentLoad from "./pages/test-payment";
import {
  checkoutCancel,
  checkoutPayTest,
  checkoutPlace,
  checkoutQuote,
  checkoutSaveDraft,
  deleteShippingRate,
  deleteTaxRate,
  fulfillOrder,
  refundOrder,
  updateShippingRate,
  updateTaxRate,
} from "./rpc";
import { recordPayment } from "./services";
import {
  LINKS,
  addressIn,
  allowAll,
  makeEmail,
  makeOrder,
  makePaidOrder,
  makePlace,
  paymentOf,
  strayAddresses,
} from "./test-store";

const NO_ID = "00000000-0000-4000-8000-000000000000";

/* A request with no params and no query, and a response nothing reads. A
   refused load function throws before it reads either. */
const REQUEST = { params: {}, query: {}, headers: {} } as unknown as Request;

const RESPONSE = {} as unknown as Response;

const ADDRESS = {
  name: "Ada Moss",
  line1: "12 Kiln Lane",
  city: "Portland",
  region: "OR",
  postalCode: "97201",
  country: "US",
};

const FORM = { email: "ada@test.dev", shipping: ADDRESS, shippingRateId: NO_ID };

const FIELDS = { ...ADDRESS, email: "ada@test.dev", line2: "", shippingRateId: NO_ID };

const ACTIONS = [
  StoreOrdersAction.Shop,
  StoreOrdersAction.ReadOwn,
  StoreOrdersAction.Read,
  StoreOrdersAction.Fulfill,
  StoreOrdersAction.Refund,
  StoreOrdersAction.ManageSettings,
];

/* Every function a browser can reach, under the action it passes to the
   authorize hook. */
const GUARDED: Record<StoreOrdersAction, Record<string, () => unknown>> = {
  [StoreOrdersAction.Shop]: {
    "checkout load": () => checkoutLoad(REQUEST, RESPONSE),
    "checkout-return load": () => checkoutReturnLoad(REQUEST, RESPONSE),
    "confirmation load": () => confirmationLoad(REQUEST, RESPONSE),
    checkoutQuote: () => checkoutQuote(null, "US", null, null),
    checkoutPlace: () => checkoutPlace(null, FORM),
    checkoutSaveDraft: () => checkoutSaveDraft("cart-of-nobody", FIELDS),
    "test-payment load": () => testPaymentLoad(REQUEST, RESPONSE),
    checkoutPayTest: () => checkoutPayTest("token-of-no-order"),
    checkoutCancel: () => checkoutCancel("token-of-no-order"),
  },

  [StoreOrdersAction.ReadOwn]: {
    "account-orders load": () => accountOrdersLoad(REQUEST, RESPONSE),
    "account-order load": () => accountOrderLoad(REQUEST, RESPONSE),
  },

  [StoreOrdersAction.Read]: {
    "orders load": () => ordersLoad(REQUEST, RESPONSE),
    "order load": () => orderLoad(REQUEST, RESPONSE),
    "customers load": () => customersLoad(REQUEST, RESPONSE),
  },

  [StoreOrdersAction.Fulfill]: {
    fulfillOrder: () => fulfillOrder(NO_ID, { carrier: Carrier.Ups }),
  },

  [StoreOrdersAction.Refund]: {
    refundOrder: () => refundOrder(NO_ID, { reason: "", restock: false }),
  },

  [StoreOrdersAction.ManageSettings]: {
    "shipping-rates load": () => shippingRatesLoad(REQUEST, RESPONSE),
    "tax-rates load": () => taxRatesLoad(REQUEST, RESPONSE),
    updateShippingRate: () => updateShippingRate({ name: "Standard", priceCents: 500 }),
    deleteShippingRate: () => deleteShippingRate(NO_ID),
    updateTaxRate: () => updateTaxRate({ country: "US", name: "Tax", rateBasisPoints: 100 }),
    deleteTaxRate: () => deleteTaxRate(NO_ID),
  },
};

function everyGuarded(): [string, () => unknown][] {
  return ACTIONS.flatMap((action) => Object.entries(GUARDED[action]));
}

/* configure() sets hooks for the whole worker, so every test here is nested
   under one top-level test, where tests run one after another. */
test("authorize, settings and customers", () => {
  test("with no authorize hook every load and every rpc refuses", () => {
    configure();

    for (const [name, call] of everyGuarded()) {
      const error = throws(call);

      assert(error instanceof ForbiddenError || error instanceof AuthError, `${name}: got ${error}`);
    }

    // Signed in, the missing hook is what refuses.
    session.login(crypto.randomUUID());

    for (const [name, call] of everyGuarded()) {
      const error = throws(call);

      assert(error instanceof ForbiddenError, `${name}: got ${error}`);
    }
  });

  test("with nobody signed in and a hook that allows everyone, only the Shop functions reach the hook, and nothing is written", () => {
    const place = makePlace();
    const paid = makePaidOrder(place);
    const asked: StoreOrdersAction[] = [];

    configure({}, {
      authorize: (action) => {
        asked.push(action);

        return true;
      },
    });

    const named = everyGuarded().map(([name]) => name);

    // Every @rpc function of the package is in the table, so a new one
    // cannot be left out of this test.
    for (const name of Object.keys(rpcs)) {
      assert(named.includes(name), `${name} is an rpc this test does not call`);
    }

    const staff: Record<string, () => unknown> = {
      ...GUARDED[StoreOrdersAction.ReadOwn],
      ...GUARDED[StoreOrdersAction.Read],
      ...GUARDED[StoreOrdersAction.ManageSettings],
      fulfillOrder: () => fulfillOrder(paid.id, { carrier: Carrier.Ups }),
      refundOrder: () => refundOrder(paid.id, { reason: "", restock: false }),
      updateShippingRate: () => updateShippingRate({ id: place.express.id, name: "Changed", priceCents: 1 }),
      deleteShippingRate: () => deleteShippingRate(place.express.id),
    };

    for (const [name, call] of Object.entries(staff)) {
      const error = throws(call);

      assert(error instanceof AuthError, `${name}: got ${error}`);
    }

    equal(asked, []);

    for (const action of ACTIONS) {
      equal(allows(action), action === StoreOrdersAction.Shop);
    }

    const after = findOrder(paid.id);
    const rate = listShippingRates().find((each) => each.id === place.express.id);

    equal(after.fulfillments.length, 0);
    equal(after.refunds.length, 0);
    equal(rate?.name, "Express");
    equal(rate?.priceCents, 2500);
  });

  test("a hook that refuses one action refuses exactly the functions of that action", () => {
    session.login(crypto.randomUUID());

    for (const refusedAction of ACTIONS) {
      configure({}, { authorize: (action) => action !== refusedAction });

      for (const [name, call] of Object.entries(GUARDED[refusedAction])) {
        const error = throws(call);

        assert(error instanceof ForbiddenError, `${name}: got ${error}`);
      }

      for (const action of ACTIONS) {
        equal(allows(action), action !== refusedAction);
      }
    }
  });

  test("a person who may ship or refund and may not read orders gets no order back, and nothing is written", () => {
    allowAll();

    const paid = makePaidOrder(makePlace());

    configure({}, { authorize: (action) => action !== StoreOrdersAction.Read });

    const shipping = throws(() => fulfillOrder(paid.id, { carrier: Carrier.Ups }));
    const refunding = throws(() => refundOrder(paid.id, { reason: "", restock: false }));

    assert(shipping instanceof ForbiddenError, `fulfillOrder: got ${shipping}`);
    assert(refunding instanceof ForbiddenError, `refundOrder: got ${refunding}`);

    const after = findOrder(paid.id);

    equal(after.fulfillments.length, 0);
    equal(after.refunds.length, 0);
  });

  test("a hook that returns nothing is refused", () => {
    const nothing = (() => undefined) as unknown as () => boolean;

    session.login(crypto.randomUUID());
    configure({}, { authorize: nothing });

    const error = throws(() => authorize(StoreOrdersAction.Read));

    assert(error instanceof ForbiddenError, `got ${error}`);
    equal(allows(StoreOrdersAction.Read), false);
  });

  test("an async hook that returns true is allowed", () => {
    session.login(crypto.randomUUID());
    configure({}, { authorize: async () => true });

    authorize(StoreOrdersAction.Read);

    equal(allows(StoreOrdersAction.Fulfill), true);
    equal(ordersLoad(REQUEST, RESPONSE).title, "Orders");
  });

  test("an async hook that returns false is refused", () => {
    session.login(crypto.randomUUID());
    configure({}, { authorize: async () => false });

    const error = throws(() => ordersLoad(REQUEST, RESPONSE));

    assert(error instanceof ForbiddenError, `got ${error}`);
    equal(allows(StoreOrdersAction.Read), false);
  });

  test("an async hook that rejects refuses a refund before the payment vendor is asked", () => {
    let asked = 0;

    session.login(crypto.randomUUID());
    configure({}, { authorize: () => true });

    const order = makePaidOrder(makePlace());

    configure({}, {
      authorize: async () => {
        throw new ForbiddenError("no");
      },
      refundPayment: (refunded, amountCents) => {
        asked += 1;

        return { vendorId: "re_1", amountCents, feeRefundedCents: 0 };
      },
    });

    const error = throws(() => refundOrder(order.id, { reason: "", restock: false }));

    assert(error instanceof ForbiddenError, `got ${error}`);
    equal(asked, 0);
  });

  test("the hook's own error passes through unchanged", () => {
    class SignInFirst extends Error {}

    session.login(crypto.randomUUID());

    configure({}, {
      authorize: () => {
        throw new SignInFirst("sign in");
      },
    });

    const error = throws(() => authorize(StoreOrdersAction.ReadOwn));

    assert(error instanceof SignInFirst, `got ${error}`);
  });

  test("the customers page lists a customer with their orders and what they spent", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const order = makeOrder(place, email);

    recordPayment(order.id, paymentOf(order), undefined, { notify: false });
    makeOrder(place, email);

    const request = { params: {}, query: { q: email } } as unknown as Request;
    const data = customersLoad(request, RESPONSE);
    const page = new Customers({ data, links: LINKS }).toHtml();

    assert(!page.includes("action="), "the search is sent to the page's own address");
    assert(page.includes(`href='/t-orders?q=${encodeURIComponent(email)}'`), "a customer opens their orders");
    assert(page.includes("href='?'"), "the search is cleared with an empty query");
    equal(strayAddresses(page), []);
    equal(data.list.total, 1);
    equal(data.list.customers[0].orders, 2);
    assert(page.includes("Ada Moss"), "the customer is named");
    assert(page.includes("$76.64"), "what they spent is shown");
  });

  test("the shipping rates page has a row for each rate and a row that adds one", () => {
    allowAll();

    const place = makePlace();
    const data = shippingRatesLoad(REQUEST, RESPONSE);
    const page = new ShippingRates({ data }).toHtml();

    assert(data.rates.some((rate) => rate.id === place.express.id), "the rate is listed");
    assert(page.includes("Shipping Rates"), "the page is headed");
    assert(page.includes("Express"), "the rate's name is in its row");
    assert(page.includes("Add"), "the last row adds a rate");
  });

  test("the rpc functions of the shipping rates page save and remove a rate", () => {
    allowAll();

    const saved = updateShippingRate({ name: "Courier", countries: ["XG"], priceCents: 1900 });
    const rate = saved.find((each) => each.name === "Courier" && each.countries[0] === "XG");

    assert(rate !== undefined, "the rate is in the list that comes back");
    equal(deleteShippingRate(rate?.id ?? "").some((each) => each.id === rate?.id), false);
  });

  test("the tax rates page has a row for each rate, and its rpc functions save and remove one", () => {
    allowAll();

    const region = crypto.randomUUID().slice(0, 8).toUpperCase();
    const saved = updateTaxRate({ country: "XH", region, name: "Harbor tax", rateBasisPoints: 825 });
    const rate = saved.find((each) => each.region === region);
    const data = taxRatesLoad(REQUEST, RESPONSE);
    const page = new TaxRates({ data }).toHtml();

    assert(rate !== undefined, "the rate is in the list that comes back");
    assert(page.includes("Harbor tax"), "the rate's name is in its row");
    assert(page.includes("8.25"), "the rate is shown as a percent");
    equal(deleteTaxRate(rate?.id ?? "").some((each) => each.id === rate?.id), false);
  });

  test("checkoutPlace is refused without the Shop action, and no order is written", () => {
    const place = makePlace();
    const email = makeEmail();

    configure({}, {
      authorize: (action) => action !== StoreOrdersAction.Shop,
      cartLinesOfToken: () => [],
    });

    const error = throws(() => {
      checkoutPlace(null, {
        email,
        shipping: addressIn(place),
        shippingRateId: place.standard.id,
      });
    });

    configure({}, { authorize: () => true });

    assert(error instanceof ForbiddenError, `got ${error}`);
    equal(listOrders({ email }).total, 0);
  });
});
