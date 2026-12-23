import { Request, Response } from "@elements/app";
import {
  authorize,
  currentUserEmail,
  currentUserId,
  settle,
  storeOrdersHooks,
  storeOrdersOptions,
} from "../../configure";
import {
  Address,
  COUNTRIES,
  Country,
  OrderLineInput,
  Quote,
  StoreOrdersAction,
} from "../../models";
import { findOrder, findOrderByToken, listOrders } from "../../orders";
import { listShippingRates, quote } from "../../rates";
import { cancelOrder } from "../../services";

/** The fields of the checkout form. region is a code, or empty for none. */
export interface CheckoutFields {
  email: string;
  name: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  shippingRateId: string;
}

/** What the checkout page shows. */
export interface CheckoutData {
  title: string;
  checkoutPath: string;
  cartPath: string;
  currency: string;

  /**
   * The token of the shopper's cart, which the page gives back to its rpc
   * functions. It comes from the app's `cartToken` hook. An app with no such
   * hook sets it on this object after load() returns.
   */
  cartToken: string | null;

  /** True for a signed-in shopper: the email is the account's and cannot be changed. */
  emailFixed: boolean;

  /** The countries a shipping rate ships to. */
  countries: Country[];
  form: CheckoutFields;
  lines: OrderLineInput[];
  quote: Quote;

  /** A line to show above the form, such as that a payment was not completed. */
  notice: string;
}

/* The countries some active shipping rate ships to. A rate with no
   countries ships everywhere, and then the form lists every country. */
function shippedCountries(): Country[] {
  const rates = listShippingRates().filter((rate) => rate.active);

  if (rates.length === 0 || rates.some((rate) => rate.countries.length === 0)) {
    return COUNTRIES;
  }

  const codes = new Set<string>();

  for (const rate of rates) {
    rate.countries.forEach((code) => codes.add(code));
  }

  const known = COUNTRIES.filter((country) => codes.has(country.code));

  for (const code of codes) {
    if (!known.some((country) => country.code === code)) {
      known.push({ code, name: code, regions: [] });
    }
  }

  return known;
}

/* The address of a signed-in shopper's latest order, to start the form with. */
function lastAddress(userId: string | null): Address | null {
  if (userId === null) {
    return null;
  }

  const latest = listOrders({ userId, limit: 1 }).orders[0];

  return latest ? findOrder(latest.id).shipping : null;
}

/* A shopper who left the payment page comes back with the order's token.
   The unpaid order is canceled, so the stock it held is released, and the
   cart is as it was. */
function cancelAbandoned(token: unknown): string {
  if (typeof token !== "string" || token === "") {
    return "";
  }

  try {
    const order = findOrderByToken(token);

    if (order.paidAt === null) {
      cancelOrder(order.id);
    }
  } catch (error) {
    return "";
  }

  return "Your payment was not completed, and you have not been charged. Your cart is unchanged.";
}

/**
 * Loads the checkout page: the lines of the shopper's cart from the app's
 * `cartLines` hook, the countries the store ships to, and a first quote. It
 * reads `canceled` from the query string, the token of an order whose
 * payment page the shopper left, and cancels that order. It has a route's
 * signature, so it can call redirect() or set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): CheckoutData {
  authorize(StoreOrdersAction.Shop);

  const options = storeOrdersOptions();
  const hooks = storeOrdersHooks();
  const notice = cancelAbandoned(req.query.canceled);
  const lines = hooks.cartLines ? settle(hooks.cartLines(req)) : [];
  const cartToken = hooks.cartToken ? settle(hooks.cartToken(req)) : null;
  const userId = currentUserId();
  const accountEmail = userId === null ? null : currentUserEmail();
  const address = lastAddress(userId);
  const countries = shippedCountries();
  const shipsTo = countries.some((country) => country.code === address?.country);
  const country = address && shipsTo ? address.country : countries[0].code;
  const region = address && shipsTo ? address.region ?? "" : "";
  const priced = quote({ lines, country, region: region || null });

  return {
    title: "Checkout",
    checkoutPath: options.checkoutPath,
    cartPath: options.cartPath,
    currency: options.currency,
    cartToken,
    emailFixed: accountEmail !== null,
    countries,
    form: {
      email: accountEmail ?? "",
      name: address?.name ?? "",
      line1: address?.line1 ?? "",
      line2: address?.line2 ?? "",
      city: address?.city ?? "",
      region,
      postalCode: address?.postalCode ?? "",
      country,
      shippingRateId: priced.shippingRateId ?? "",
    },
    lines,
    quote: priced,
    notice,
  };
}
