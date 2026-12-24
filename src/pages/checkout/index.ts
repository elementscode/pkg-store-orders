import { Request, Response } from "@elements/app";
import {
  authorize,
  currentUserEmail,
  currentUserId,
  readCartLines,
  readCartToken,
  storeOrdersOptions,
} from "../../configure";
import { findCheckoutDraft, removeCheckoutDraft } from "../../drafts";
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

/*
 * The waiting order of the cart when the form may start with what it
 * holds: when the shopper is signed in and the order is that user's. A
 * cart's cookie stays in a browser after its shopper leaves, so the cookie
 * alone shows nobody an address. A guest who comes back to a cart whose
 * order is placed finds an empty form, and continuing with the same
 * address goes on with the same order.
 */
function ownWaitingOrder(waiting: Order | null, userId: string | null): Order | null {
  if (waiting === null || userId === null) {
    return null;
  }

  return waiting.userId === userId ? waiting : null;
}

/*
 * Whether the shopper of this request is the one who typed a draft. A
 * signed-in user's draft is that user's alone. A guest's draft, which has
 * no user, is shown to a guest only, and only while the cart has no order
 * waiting: once the order is placed, nothing typed for the cart is shown
 * back to whoever holds its cookie.
 */
function typedBy(draft: CheckoutDraft, userId: string | null, waiting: Order | null): boolean {
  if (userId !== null) {
    return draft.userId === userId;
  }

  return draft.userId === null && waiting === null;
}

/* The draft of a cart's checkout form when the form starts with it: the
   cart has lines, the draft is this shopper's, and the shopper changed a
   field after the cart's waiting order was placed or the cart has none. A
   draft the order is newer than is left out, because the order holds what
   the shopper continued with. An empty cart's draft is deleted: the
   checkout it was typed for is over. */
function draftToStart(
  cartToken: string | null,
  userId: string | null,
  waiting: Order | null,
  lines: OrderLineInput[],
): CheckoutDraft | null {
  const draft = cartToken === null ? null : findCheckoutDraft(cartToken);

  if (draft === null || cartToken === null) {
    return null;
  }

  if (lines.length === 0) {
    removeCheckoutDraft(cartToken);

    return null;
  }

  if (!typedBy(draft, userId, waiting)) {
    return null;
  }

  return waiting === null || draft.updatedAt > waiting.placedAt ? draft : null;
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
 * is placed, and is deleted when the order is placed. The order the
 * checkout placed holds what they continued with. A signed-in shopper is
 * shown their own draft and their own waiting order: while the cart has
 * their order waiting for its payment, the form starts with that order's
 * email, address and shipping rate, whether they came back by the payment
 * page's cancel link, by the Back button or by opening the page again, and
 * with a draft they typed since. With neither, their form starts with the
 * address of their latest order. A guest is shown the draft a guest typed
 * for the cart, until the cart's order is placed: after that the form
 * starts empty, because the cart's cookie alone shows nobody an address.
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
  const waiting = cartToken === null ? null : pendingOrderOfCart(cartToken);
  const returned = returnedOrder(req.query.canceled, waiting);

  // The shopper is the signed-in user of the session, from the app's hook.
  const userId = currentUserId();
  const accountEmail = userId === null ? null : currentUserEmail();
  const pending = ownWaitingOrder(waiting, userId);
  const draft = draftToStart(cartToken, userId, waiting, lines);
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
