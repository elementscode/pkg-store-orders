import { db, session } from "@elements/app";
import { configure, StoreOrdersHooks } from "./configure";
import { Address, ConfirmedPayment, Order, OrderLineInput, PaidResult, PaymentUrls, ShippingRate } from "./models";
import { saveShippingRate, saveTaxRate } from "./rates";
import { placeOrder, recordPayment } from "./services";

/** A place only one test ships to, with its rates: test files run at the same time. */
export interface Place {
  country: string;
  region: string;
  standard: ShippingRate;
  express: ShippingRate;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/* The letter the next place takes. It starts at a random letter and moves
   on one with each place, so two places made in one test never have the
   same country. A random letter for each place gave both places of a test
   one country once in 26 runs, and each then had the other's rates. */
let nextLetter = Math.floor(Math.random() * LETTERS.length);

function letter(): string {
  const taken = LETTERS[nextLetter];

  nextLetter = (nextLetter + 1) % LETTERS.length;

  return taken;
}

/**
 * Deletes the orders and the rates that a test file which commits left in
 * the test database. Such a file deletes its own rows when a test ends, but
 * a worker stopped in the middle of a test never gets to that, and its place
 * and its email are random, so no later run names them. A committed rate is
 * read by every test whose made-up country has the same letter, which then
 * gets that rate where it expected its own. Only a file with `@test
 * tx=false` calls this, first in each test: it runs while no other test file
 * is running, so every committed order of a test email and every committed
 * rate of a made-up country is a leftover.
 */
export function removeLeftovers(): void {
  db.query`
    delete from storeOrders.fulfillments
    where orderId in (
      select id
      from storeOrders.orders
      where email like 'ada.%@test.dev'
    )
  `;

  db.query`
    delete from storeOrders.orders
    where email like 'ada.%@test.dev'
  `;

  db.query`
    delete from storeOrders.shippingRates
    where cardinality(countries) = 1
      and countries[1] ~ '^X[A-Z]$'
  `;

  db.query`
    delete from storeOrders.taxRates
    where country ~ '^X[A-Z]$'
  `;
}

/**
 * Saves the rates of a made-up place: standard shipping at $8 under $100
 * and at no charge from $100, express at $25, and a 7.25% tax on the lines.
 */
export function makePlace(): Place {
  const country = `X${letter()}`;
  const region = crypto.randomUUID().slice(0, 8).toUpperCase();

  const standard = saveShippingRate({
    name: "Standard",
    countries: [country],
    maxOrderCents: 9999,
    priceCents: 800,
    position: 1,
  });

  saveShippingRate({
    name: "Standard, no charge",
    countries: [country],
    minOrderCents: 10000,
    priceCents: 0,
    position: 1,
  });

  const express = saveShippingRate({
    name: "Express",
    countries: [country],
    priceCents: 2500,
    position: 2,
  });

  saveTaxRate({ country, region, name: "Sales tax", rateBasisPoints: 725 });

  return { country, region, standard, express };
}

export function addressIn(place: Place): Address {
  return {
    name: "Ada Moss",
    line1: "12 Kiln Lane",
    line2: null,
    city: "Portland",
    region: place.region,
    postalCode: "97201",
    country: place.country,
  };
}

/** Two lines that come to $64.00: 2 mugs at $18 and 1 bowl at $28. */
export function twoLines(): OrderLineInput[] {
  return [
    {
      variantId: crypto.randomUUID(),
      title: "Stoneware Mug",
      variantTitle: "Moss",
      sku: "MUG-MOSS",
      unitPriceCents: 1800,
      quantity: 2,
    },
    {
      variantId: crypto.randomUUID(),
      title: "Serving Bowl",
      variantTitle: "",
      sku: "BOWL",
      unitPriceCents: 2800,
      quantity: 1,
    },
  ];
}

/** An email address no other test uses. */
export function makeEmail(): string {
  return `ada.${crypto.randomUUID().slice(0, 8)}@test.dev`;
}

/**
 * Places an order of the two lines with standard shipping: $64 + $8 + $4.64
 * tax = $76.64. It is a guest's order unless `userId` names the user who
 * placed it.
 */
export function makeOrder(place: Place, email: string = makeEmail(), at?: Date, userId: string | null = null): Order {
  return placeOrder({
    userId,
    email,
    shipping: addressIn(place),
    shippingRateId: place.standard.id,
    lines: twoLines(),
    at,
  });
}

/** A payment of an order's whole total, as a payment hook reports it. */
export function paymentOf(order: Order): PaidResult {
  return {
    paid: true,
    vendor: "test",
    vendorId: `pay_${crypto.randomUUID()}`,
    amountCents: order.totalCents,
    feeCents: 252,
    paidAt: new Date(),
  };
}

/** A payment of an order's whole total, as an app's confirmPayment hook answers it. */
export function confirmedOf(order: Order): ConfirmedPayment {
  return { ...paymentOf(order), orderId: order.id, currency: order.currency };
}

export function makePaidOrder(place: Place, email: string = makeEmail()): Order {
  const order = makeOrder(place, email);

  return recordPayment(order.id, paymentOf(order));
}

/**
 * The return addresses an app's paymentUrls hook builds, at paths no
 * package file holds.
 */
export function returnUrls(order: Order): PaymentUrls {
  return {
    successUrl: `https://store.test/t-pay/back?order=${order.token}`,
    cancelUrl: `https://store.test/t-pay/form?canceled=${order.token}`,
  };
}

/**
 * The links an app gives the package's pages, with addresses no package
 * file holds, so a test can tell a link the app gave from one a template
 * wrote itself.
 */
export const LINKS = {
  order: (number: number) => `/t-orders/${number}`,
  orders: "/t-orders",
  ordersOf: (email: string) => `/t-orders?q=${encodeURIComponent(email)}`,
  cart: "/t-cart",
  shop: "/t-shop",
  testPayment: (token: string) => `/t-pay/test/${token}`,
};

/** The links an app gives the test payment page. */
export const TEST_PAYMENT_LINKS = {
  paid: (token: string) => `/t-pay/back?order=${token}`,
  canceled: (token: string) => `/t-pay/form?canceled=${token}`,
};

/**
 * Marks this worker as a deploy machine, as Elements does in the
 * environment, or as a development machine again. A test that marks it
 * unmarks it in a finally block, so the next test runs on a development
 * machine.
 */
export function markDeployMachine(deployed: boolean): void {
  if (deployed) {
    process.env.ELEMENTS_DEPLOY_MACHINE = "1";
  } else {
    delete process.env.ELEMENTS_DEPLOY_MACHINE;
  }
}

/** The link an app gives the checkout-return page. */
export const RETURN_LINKS = {
  order: (token: string) => `/t-thanks/${token}`,
};

/**
 * Every address a page's html links to or posts to that is not a query
 * string on the page's own address, a mail link, or a link the test gave.
 * A carrier's tracking page is outside the app, so it is left out too.
 */
export function strayAddresses(page: string): string[] {
  return [...page.matchAll(/\s(?:href|src|action|formaction)='([^']*)'/g)]
    .map((found) => found[1])
    .filter((address) => !/^(\?|mailto:|https:\/\/|\/t-)/.test(address));
}

/**
 * Signs a user in to the test's session and sets hooks that allow every
 * action, with any others a test passes.
 */
export function allowAll(hooks: StoreOrdersHooks = {}): void {
  session.login(crypto.randomUUID());
  configure({ storeName: "Kiln" }, { authorize: () => true, paymentUrls: returnUrls, ...hooks });
}
