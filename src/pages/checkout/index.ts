import { Request, Response } from "@elements/app";
import {
  authorize,
  currentUserEmail,
  currentUserId,
  readCartLines,
  readCartToken,
  storeOrdersOptions,
} from "../../configure";
import { findCheckoutDraft } from "../../drafts";
import {
  Address,
  COUNTRIES,
  CheckoutDraft,
  CheckoutFields,
  Country,
  MOST_CART_TOKEN,
  Order,
  OrderLineInput,
  Quote,
  StoreOrdersAction,
  chosenRateId,
} from "../../models";
import { findOrder, findOrderByToken, listOrders, pendingOrderOfCart } from "../../orders";
import { listShippingRates, quote } from "../../rates";

export type { CheckoutFields };

/**
 * The links the checkout page takes from the app. `cart` is the cart page,
 * where a shopper with an empty cart is sent. It is null in an app with no
 * cart page: the empty checkout then says the cart is empty and draws no
 * button. "Continue to payment" sends the browser to the address the app's
 * startPayment hook returned. In an app with no payment hooks it sends the
 * browser to `testPayment`, the app's route of the test payment page for
 * the order's token.
 */
export interface CheckoutLinks {
  cart: string | null;
  testPayment: (token: string) => string;
}

/** What the checkout page shows. */
export interface CheckoutData {
  title: string;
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

  /**
   * The token of an unpaid order the shopper came back from the payment
   * page of and that the cart cannot continue, or "". The page cancels it
   * with the checkoutCancel rpc function once it is open, because opening
   * an address cancels nothing.
   */
  cancelToken: string;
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

/* What the page does about the order a shopper left the payment page of. */
interface Returned {
  /** The line the page says, or "" for a token of no unpaid order. */
  notice: string;

  /** The token of an order for the page to cancel, or "". */
  cancelToken: string;
}

/* A shopper who left the payment page comes back with the order's token in
   the address. Opening an address changes nothing: the page only reads the
   order. The order of the shopper's cart stays as it is, waiting for its
   payment, and continuing goes on with it. An unpaid order that is not the
   cart's waiting order can never be continued, so the page is given its
   token, and the page's template cancels it with the checkoutCancel rpc
   function, which releases the stock it held. */
function returnedOrder(token: unknown, pending: Order | null): Returned {
  const nothing = { notice: "", cancelToken: "" };

  if (typeof token !== "string" || token === "" || token.length > MOST_CART_TOKEN) {
    return nothing;
  }

  try {
    const order = findOrderByToken(token);

    if (order.paidAt !== null) {
      return nothing;
    }

    return {
      notice: "Your payment was not completed, and you have not been charged. Your cart is unchanged.",
      cancelToken: order.id !== pending?.id && order.canceledAt === null ? order.token : "",
    };
  } catch (error) {
    return nothing;
  }
}

/* The draft of a cart's checkout form when the form starts with it: when
   the shopper changed a field after the cart's waiting order was placed, or
   the cart has no waiting order. A draft the order is newer than is left
   out, because the order holds what the shopper continued with. */
function draftToStart(cartToken: string | null, pending: Order | null): CheckoutDraft | null {
  const draft = cartToken === null ? null : findCheckoutDraft(cartToken);

  if (draft === null || pending === null) {
    return draft;
  }

  return draft.updatedAt > pending.placedAt ? draft : null;
}

/* The shipping address the form starts with: the draft's as far as it was
   typed, else the waiting order's, else the one of a signed-in shopper's
   latest order. */
function firstAddress(
  draft: CheckoutDraft | null,
  pending: Order | null,
  userId: string | null,
): Address | null {
  if (draft) {
    return draft;
  }

  return pending ? pending.shipping : lastAddress(userId);
}

/* The cart priced for an address, with the shipping rate of the draft or of
   the cart's waiting order chosen when that rate still ships there. */
function firstQuote(
  lines: OrderLineInput[],
  country: string,
  region: string,
  draft: CheckoutDraft | null,
  pending: Order | null,
): Quote {
  const priced = quote({ lines, country, region: region || null });

  const chosen = priced.shippingOptions.find((option) => {
    return draft ? option.id === draft.shippingRateId : option.name === pending?.shippingRateName;
  });

  if (!chosen || chosen.id === priced.shippingRateId) {
    return priced;
  }

  return quote({ lines, country, region: region || null, shippingRateId: chosen.id });
}

/**
 * Loads the checkout page: the lines of the shopper's cart from the app's
 * `cartLines` hook, the countries the store ships to, and a first quote.
 * What a shopper entered is kept twice. The cart's draft holds the form as
 * the shopper left it, saved as they move between fields, before any order
 * is placed. The order the checkout placed holds what they continued with:
 * while the cart has an order waiting for its payment, the form starts with
 * that order's email, address and shipping rate, whether the shopper came
 * back by the payment page's cancel link, by the Back button or by opening
 * the page again. The form starts with the newer of the two. With neither,
 * a signed-in shopper's form starts with the address of their latest order.
 * A signed-in shopper's email is the account's, whatever the draft holds. It
 * reads `canceled` from the query string,
 * the token of an order whose payment page the shopper left, and says that
 * the payment was not completed. It changes no order: an order the cart
 * cannot continue is canceled by the page, through an rpc function. It has
 * a route's signature, so it can call
 * redirect() or set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): CheckoutData {
  authorize(StoreOrdersAction.Shop);

  const options = storeOrdersOptions();
  const lines = readCartLines(req);
  const cartToken = readCartToken(req);
  const pending = cartToken === null ? null : pendingOrderOfCart(cartToken);
  const returned = returnedOrder(req.query.canceled, pending);
  const userId = currentUserId();
  const accountEmail = userId === null ? null : currentUserEmail();
  const draft = draftToStart(cartToken, pending);
  const address = firstAddress(draft, pending, userId);
  const typedEmail = draft ? draft.email : pending?.email;
  const countries = shippedCountries();
  const shipsTo = countries.some((country) => country.code === address?.country);
  const country = address && shipsTo ? address.country : countries[0].code;
  const region = address && shipsTo ? address.region ?? "" : "";
  const priced = firstQuote(lines, country, region, draft, pending);

  return {
    title: "Checkout",
    currency: options.currency,
    cartToken,
    emailFixed: accountEmail !== null,
    countries,
    form: {
      email: accountEmail ?? typedEmail ?? "",
      name: address?.name ?? "",
      line1: address?.line1 ?? "",
      line2: address?.line2 ?? "",
      city: address?.city ?? "",
      region,
      postalCode: address?.postalCode ?? "",
      country,
      shippingRateId: chosenRateId(priced),
    },
    lines,
    quote: priced,
    notice: returned.notice,
    cancelToken: returned.cancelToken,
  };
}
