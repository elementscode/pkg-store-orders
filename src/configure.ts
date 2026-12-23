import { ForbiddenError, Request } from "@elements/app";
import {
  Fulfillment,
  Order,
  OrderEmail,
  OrderLineInput,
  PaidResult,
  PaymentUrls,
  PlacedContext,
  Refund,
  RefundResult,
  StoreOrdersAction,
} from "./models";

/**
 * Plain values from the app's config.jsoc, passed as `config.storeOrders`.
 */
export interface StoreOrdersOptions {
  /** The path the app routes the merchant pages under. An order is at `${path}/:number`. */
  path?: string;

  /** The path of the checkout page. The page a payment returns to is `${checkoutPath}/return`. */
  checkoutPath?: string;

  /** The path of the signed-in customer's orders. One order is at `${accountPath}/:number`. */
  accountPath?: string;

  /** The path of the confirmation page. An order's is `${confirmationPath}/:token`. */
  confirmationPath?: string;

  /** The path of the cart, where an empty checkout sends the shopper. */
  cartPath?: string;

  /** The path of the storefront, where "Continue shopping" leads. Empty is the home page. */
  shopPath?: string;

  /** The app's address with no slash at its end, "https://store.example". Links in emails start with it. */
  appUrl?: string;

  /** The currency every order is placed in. */
  currency?: string;

  /** The store's name, in emails and on the confirmation page. */
  storeName?: string;

  /** The address a customer writes to for help. Left out, no page or email names one. */
  supportEmail?: string;
}

/**
 * Functions the app passes. A name starting with `on` is an event the
 * package reports inside its own transaction, so the hook's writes are part
 * of it and a throw rolls both back. A plain verb is a function the app
 * supplies. Every hook may return a promise, and its answer is waited for.
 */
export interface StoreOrdersHooks {
  /**
   * Decides whether the current session may take an action. It returns
   * `true` to allow. Anything else refuses: `false`, no return value, or a
   * throw. Every page's load and every `@rpc` function calls it first. With
   * no `authorize` passed, they refuse.
   */
  authorize?: (action: StoreOrdersAction) => boolean | Promise<boolean>;

  /** The id of the signed-in user, or null. An order and a timeline event record it. */
  currentUserId?: () => string | null | Promise<string | null>;

  /**
   * The email address of the signed-in user, or null. The checkout page
   * fills its email field with it and keeps the field fixed.
   */
  currentUserEmail?: () => string | null | Promise<string | null>;

  /** The lines of the shopper's cart, read from the request of the checkout page. */
  cartLines?: (req: Request) => OrderLineInput[] | Promise<OrderLineInput[]>;

  /**
   * The token of the shopper's cart, read from the request of the checkout
   * page, or null. The page gives it back to its `@rpc` functions. Left out,
   * the app sets `data.cartToken` on what the page's load returns.
   */
  cartToken?: (req: Request) => string | null | Promise<string | null>;

  /**
   * The lines of the cart with a token. The checkout page's `@rpc` functions
   * call it, because an rpc has no request to read a cookie from.
   */
  cartLinesOfToken?: (token: string | null) => OrderLineInput[] | Promise<OrderLineInput[]>;

  /**
   * Starts a payment of an order at the payment vendor and returns the
   * address to send the shopper to. It appends the vendor's id of the
   * payment to `urls.successUrl` as `&reference=`.
   */
  startPayment?: (order: Order, urls: PaymentUrls) => { url: string } | Promise<{ url: string }>;

  /**
   * Asks the payment vendor whether the payment with a reference was made.
   * It is given the order the shopper returned for, so it can refuse a
   * payment that was made for another one.
   */
  confirmPayment?: (reference: string, order: Order) => PaidResult | Promise<PaidResult>;

  /** Refunds an amount of an order's payment at the payment vendor. */
  refundPayment?: (order: Order, amountCents: number) => RefundResult | Promise<RefundResult>;

  /** An order was placed and is not paid yet. A store holds its stock here. A throw refuses the order. */
  onPlaced?: (order: Order, context: PlacedContext) => unknown;

  /** An order was paid. */
  onPaid?: (order: Order) => unknown;

  /** A shipment of an order was recorded. */
  onFulfilled?: (fulfillment: Fulfillment, order: Order) => unknown;

  /** An order was refunded. `refund.restocked` says whether its lines go back into stock. */
  onRefunded?: (refund: Refund, order: Order) => unknown;

  /** An unpaid order was canceled. A store releases the stock it held here. */
  onCanceled?: (order: Order) => unknown;

  /** Sends an email. With none passed, the package sends no email. */
  sendEmail?: (message: OrderEmail) => unknown;
}

const DEFAULTS: Required<StoreOrdersOptions> = {
  path: "/orders",
  checkoutPath: "/checkout",
  accountPath: "/account/orders",
  confirmationPath: "/orders",
  cartPath: "/cart",
  shopPath: "",
  appUrl: "",
  currency: "USD",
  storeName: "Store",
  supportEmail: "",
};

let options: Required<StoreOrdersOptions> = DEFAULTS;

let hooks: StoreOrdersHooks = {};

/**
 * Sets the options and hooks. Call it in the app's setup/packages.ts, which
 * the web server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: StoreOrdersOptions, fns?: StoreOrdersHooks): void {
  options = { ...DEFAULTS, ...opts };
  hooks = { ...fns };
}

/** @server */
export function storeOrdersOptions(): Required<StoreOrdersOptions> {
  return options;
}

/** @server */
export function storeOrdersHooks(): StoreOrdersHooks {
  return hooks;
}

/**
 * Returns the value of a hook that may be async. A hook the app passes can
 * query the database, and the build then makes it async. The build awaits
 * this call, so the functions that call hooks are written like the rest of
 * the package, without `await`.
 *
 * @redirect to=settleAsync
 */
export function settle<T>(value: T | Promise<T>): T {
  return value as T;
}

export async function settleAsync<T>(value: T | Promise<T>): Promise<T> {
  return await value;
}

/**
 * Throws unless the app's `authorize` hook returns `true` for the action.
 * No hook, `false`, no return value and any other value all refuse. The
 * hook's answer is waited for, so a hook that reads the user's roles from
 * the database refuses before anything is loaded or written. An error the
 * hook throws, such as an AuthError that sends a signed-out person to sign
 * in, passes through unchanged.
 *
 * @server
 */
export function authorize(action: StoreOrdersAction): void {
  if (!hooks.authorize) {
    throw new ForbiddenError(
      "@elements/store-orders: pass an authorize function to storeOrders.configure() to allow access.",
    );
  }

  const answer: unknown = settle(hooks.authorize(action));

  if (answer !== true) {
    throw new ForbiddenError("You do not have access to this.");
  }
}

/**
 * Whether the app's `authorize` hook allows an action, for showing or
 * leaving out a control. Only `true` from the hook is yes. The function
 * behind the control asks again with authorize().
 *
 * @server
 */
export function allows(action: StoreOrdersAction): boolean {
  try {
    authorize(action);

    return true;
  } catch (error) {
    return false;
  }
}

/**
 * The id of the signed-in user from the app's `currentUserId` hook, or null
 * when there is no hook or nobody is signed in.
 *
 * @server
 */
export function currentUserId(): string | null {
  if (!hooks.currentUserId) {
    return null;
  }

  return settle(hooks.currentUserId());
}

/** @server */
export function currentUserEmail(): string | null {
  if (!hooks.currentUserEmail) {
    return null;
  }

  return settle(hooks.currentUserEmail());
}
