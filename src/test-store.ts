import { configure, StoreOrdersHooks } from "./configure";
import { Address, Order, OrderLineInput, PaidResult, PaymentUrls, ShippingRate } from "./models";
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

function letter(): string {
  return LETTERS[Math.floor(Math.random() * LETTERS.length)];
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

/** Places an order of the two lines with standard shipping: $64 + $8 + $4.64 tax = $76.64. */
export function makeOrder(place: Place, email: string = makeEmail(), at?: Date): Order {
  return placeOrder({
    userId: null,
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
  cart: "/t-bag",
  shop: "/t-shop",
};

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

/** Sets hooks that allow every action, with any others a test passes. */
export function allowAll(hooks: StoreOrdersHooks = {}): void {
  configure({ storeName: "Kiln" }, { authorize: () => true, paymentUrls: returnUrls, ...hooks });
}
