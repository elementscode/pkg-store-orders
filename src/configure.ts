import { AuthError, ForbiddenError, Request, session } from "@elements/app";
import {
  Fulfillment,
  HookOrder,
  Order,
  OrderConfirmationData,
  OrderLineInput,
  OrderShippedData,
  ConfirmedPayment,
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
   * The two addresses the payment vendor sends the shopper back to, which
   * the app builds from `getAppUrl()` and its own routes. `successUrl` is
   * the app's route of the checkout-return page with the order's token as
   * the `order` query parameter, and `cancelUrl` is its route of the
   * checkout page with the token as `canceled`. A payment through the
   * `startPayment` hook cannot start without it.
   */
  paymentUrls?: (order: Order) => PaymentUrls | Promise<PaymentUrls>;

  /**
   * Starts a payment of an order at the payment vendor and returns the
   * address to send the shopper to. `urls` is what the app's `paymentUrls`
   * hook answered. It appends the vendor's id of the payment to
   * `urls.successUrl` as `&reference=`. An app that passes neither this
   * hook nor `confirmPayment` has no payment vendor: the package's test
   * payment page takes its payments on a development machine, and no
   * order can be paid on a deploy machine.
   */
  startPayment?: (order: Order, urls: PaymentUrls) => { url: string } | Promise<{ url: string }>;

  /**
   * Asks the payment vendor whether the payment with the vendor's id was
   * made. It answers what the vendor recorded: the id of the order the
   * payment was made for, its currency and its amount. The package marks
   * the order the shopper returned for paid only when the answer names that
   * order, its currency and its total.
   */
  confirmPayment?: (
    vendorId: string,
    order: Order,
  ) => ConfirmedPayment | Promise<ConfirmedPayment>;

  /** Refunds an amount of an order's payment at the payment vendor. */
  refundPayment?: (order: Order, amountCents: number) => RefundResult | Promise<RefundResult>;

  /** An order was placed and is not paid yet. A store holds its stock here. A throw refuses the order. */
  onPlaced?: (order: HookOrder, context: PlacedContext) => unknown;

  /**
   * An order was paid. `order.cartToken` is the token of the cart it was
   * placed from, or null, and a store marks that cart ordered here: the
   * payment and the cart then change in one transaction, whichever way the
   * payment arrived.
   */
  onPaid?: (order: HookOrder) => unknown;

  /** A shipment of an order was recorded. */
  onFulfilled?: (fulfillment: Fulfillment, order: HookOrder) => unknown;

  /** An order was refunded. `refund.restocked` says whether its lines go back into stock. */
  onRefunded?: (refund: Refund, order: HookOrder) => unknown;

  /** An unpaid order was canceled. A store releases the stock it held here. */
  onCanceled?: (order: HookOrder) => unknown;

  /**
   * The confirmation email of a paid order is due. The app sends its own
   * email template, which holds `OrderConfirmationBody`, with the data and
   * the address of the order's confirmation page, which the app builds
   * from `getAppUrl()`, its route and `data.token`. It
   * is called after the payment is committed, so a throw leaves the order
   * paid and becomes a note on its timeline. With none passed, no
   * confirmation is sent.
   */
  onConfirmationEmail?: (data: OrderConfirmationData) => unknown;

  /**
   * The shipping email of a shipment is due. The app sends its own email
   * template, which holds `OrderShippedBody`, with the data and the address
   * of the order's confirmation page, built as for the confirmation email.
   * It is called
   * after the shipment is committed, so a throw leaves the shipment recorded
   * and becomes a note on the order's timeline. With none passed, no
   * shipping email is sent.
   */
  onShippedEmail?: (data: OrderShippedData) => unknown;
}

const DEFAULTS: Required<StoreOrdersOptions> = {
  currency: "USD",
  storeName: "Store",
  supportEmail: "",
};

/*
 * The actions a person who is not signed in may be allowed by the app's
 * hook. Shop is the one: a guest checks out, pays, and opens their order by
 * the random token in its link. The checkout's `@rpc` functions act only on
 * the cart whose signed token the browser sends, and the confirmation page
 * only on the order whose token it is given. The hook is still asked.
 * ReadOwn needs a user, and Read, Fulfill, Refund and ManageSettings are
 * the merchant's: the package refuses all five with nobody signed in
 * before the hook is asked.
 */
const PUBLIC_ACTIONS: StoreOrdersAction[] = [StoreOrdersAction.Shop];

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

/* What a function says when it is called and not the async one its
   `@redirect` build tag names. The build sends every call to the async one. */
function redirected(name: string): Error {
  return new Error(`@elements/store-orders: ${name}() is called through ${name}Async().`);
}

/* What a function says when the app passed no hook it cannot work without. */
function missing(name: string): Error {
  return new Error(`@elements/store-orders: pass a ${name} function to storeOrders.configure().`);
}

/**
 * Throws unless the app's `authorize` hook returns `true` for the action.
 * No hook, `false`, no return value and any other value all refuse. With
 * nobody signed in, every action but Shop throws an AuthError and the hook
 * is not asked. The
 * hook's answer is waited for, so a hook that reads the user's roles from
 * the database refuses before anything is loaded or written. An error the
 * hook throws, such as an AuthError that sends a signed-out person to sign
 * in, passes through unchanged.
 *
 * @server
 * @redirect to=authorizeAsync
 */
export function authorize(action: StoreOrdersAction): void {
  throw redirected("authorize");
}

/** @server */
export async function authorizeAsync(action: StoreOrdersAction): Promise<void> {
  // Nobody is signed in: the package refuses with the error a missing
  // sign-in gives, so an app's sign-in redirect answers it, and the hook is
  // not asked.
  if (!PUBLIC_ACTIONS.includes(action) && !session.isLoggedIn()) {
    throw new AuthError();
  }

  if (!hooks.authorize) {
    throw new ForbiddenError(
      "@elements/store-orders: pass an authorize function to storeOrders.configure() to allow access.",
    );
  }

  const answer: unknown = await hooks.authorize(action);

  if (answer !== true) {
    throw new ForbiddenError();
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
 * @redirect to=currentUserIdAsync
 */
export function currentUserId(): string | null {
  throw redirected("currentUserId");
}

/** @server */
export async function currentUserIdAsync(): Promise<string | null> {
  return hooks.currentUserId ? await hooks.currentUserId() : null;
}

/**
 * The email address of the signed-in user from the app's `currentUserEmail`
 * hook, or null when there is no hook or nobody is signed in.
 *
 * @server
 * @redirect to=currentUserEmailAsync
 */
export function currentUserEmail(): string | null {
  throw redirected("currentUserEmail");
}

/** @server */
export async function currentUserEmailAsync(): Promise<string | null> {
  return hooks.currentUserEmail ? await hooks.currentUserEmail() : null;
}

/**
 * The lines of the shopper's cart from the app's `cartLines` hook, read
 * from the request of the checkout page. No lines when there is no hook.
 *
 * @server
 * @redirect to=readCartLinesAsync
 */
export function readCartLines(req: Request): OrderLineInput[] {
  throw redirected("readCartLines");
}

/** @server */
export async function readCartLinesAsync(req: Request): Promise<OrderLineInput[]> {
  return hooks.cartLines ? await hooks.cartLines(req) : [];
}

/**
 * The token of the shopper's cart from the app's `cartToken` hook, or null
 * when there is no hook or no cart.
 *
 * @server
 * @redirect to=readCartTokenAsync
 */
export function readCartToken(req: Request): string | null {
  throw redirected("readCartToken");
}

/** @server */
export async function readCartTokenAsync(req: Request): Promise<string | null> {
  return hooks.cartToken ? await hooks.cartToken(req) : null;
}

/**
 * The lines of the cart with a token, from the app's `cartLinesOfToken`
 * hook. Throws when the app passed none, because a checkout cannot price or
 * place a cart it cannot read.
 *
 * @server
 * @redirect to=readCartLinesOfTokenAsync
 */
export function readCartLinesOfToken(token: string | null): OrderLineInput[] {
  throw redirected("readCartLinesOfToken");
}

/** @server */
export async function readCartLinesOfTokenAsync(token: string | null): Promise<OrderLineInput[]> {
  if (!hooks.cartLinesOfToken) {
    throw missing("cartLinesOfToken");
  }

  return await hooks.cartLinesOfToken(token);
}

/**
 * Where the payment vendor sends the shopper back after an order's payment,
 * from the app's `paymentUrls` hook. Throws when the app passed none.
 *
 * @server
 * @redirect to=paymentUrlsAsync
 */
export function paymentUrls(order: Order): PaymentUrls {
  throw redirected("paymentUrls");
}

/** @server */
export async function paymentUrlsAsync(order: Order): Promise<PaymentUrls> {
  if (!hooks.paymentUrls) {
    throw missing("paymentUrls");
  }

  return await hooks.paymentUrls(order);
}

/**
 * Starts the payment of an order through the app's `startPayment` hook and
 * returns the address to send the shopper to. Throws when the app passed
 * none.
 *
 * @server
 * @redirect to=startPaymentAsync
 */
export function startPayment(order: Order, urls: PaymentUrls): { url: string } {
  throw redirected("startPayment");
}

/** @server */
export async function startPaymentAsync(order: Order, urls: PaymentUrls): Promise<{ url: string }> {
  if (!hooks.startPayment) {
    throw missing("startPayment");
  }

  return await hooks.startPayment(order, urls);
}

/**
 * Whether the app passed a payment hook: `startPayment` or
 * `confirmPayment`. With neither, the package's test payment stands in on
 * a development machine, and no order can be paid on a deploy machine.
 *
 * @server
 */
export function hasPaymentHooks(): boolean {
  return hooks.startPayment !== undefined || hooks.confirmPayment !== undefined;
}

/**
 * Asks the app's `confirmPayment` hook whether the payment with the vendor's
 * id was made for the order. Throws when the app passed none.
 *
 * @server
 * @redirect to=confirmPaymentAsync
 */
export function confirmPayment(vendorId: string, order: Order): ConfirmedPayment {
  throw redirected("confirmPayment");
}

/** @server */
export async function confirmPaymentAsync(
  vendorId: string,
  order: Order,
): Promise<ConfirmedPayment> {
  if (!hooks.confirmPayment) {
    throw missing("confirmPayment");
  }

  return await hooks.confirmPayment(vendorId, order);
}

/**
 * Refunds an amount of an order's payment through the app's `refundPayment`
 * hook. Null when the app passed none: the refund is then only recorded.
 *
 * @server
 * @redirect to=refundPaymentAsync
 */
export function refundPayment(order: Order, amountCents: number): RefundResult | null {
  throw redirected("refundPayment");
}

/** @server */
export async function refundPaymentAsync(
  order: Order,
  amountCents: number,
): Promise<RefundResult | null> {
  return hooks.refundPayment ? await hooks.refundPayment(order, amountCents) : null;
}

/**
 * Calls the app's `onPlaced` hook, when one was passed. placeOrder calls it
 * inside its transaction, so a throw from the hook refuses the order.
 *
 * @server
 * @redirect to=reportPlacedAsync
 */
export function reportPlaced(order: HookOrder, context: PlacedContext): void {
  throw redirected("reportPlaced");
}

/** @server */
export async function reportPlacedAsync(order: HookOrder, context: PlacedContext): Promise<void> {
  if (hooks.onPlaced) {
    await hooks.onPlaced(order, context);
  }
}

/**
 * Calls the app's `onPaid` hook, when one was passed, inside the
 * transaction that records the payment.
 *
 * @server
 * @redirect to=reportPaidAsync
 */
export function reportPaid(order: HookOrder): void {
  throw redirected("reportPaid");
}

/** @server */
export async function reportPaidAsync(order: HookOrder): Promise<void> {
  if (hooks.onPaid) {
    await hooks.onPaid(order);
  }
}

/**
 * Calls the app's `onFulfilled` hook, when one was passed, inside the
 * transaction that records the shipment.
 *
 * @server
 * @redirect to=reportFulfilledAsync
 */
export function reportFulfilled(fulfillment: Fulfillment, order: HookOrder): void {
  throw redirected("reportFulfilled");
}

/** @server */
export async function reportFulfilledAsync(fulfillment: Fulfillment, order: HookOrder): Promise<void> {
  if (hooks.onFulfilled) {
    await hooks.onFulfilled(fulfillment, order);
  }
}

/**
 * Calls the app's `onRefunded` hook, when one was passed, inside the
 * transaction that records the refund.
 *
 * @server
 * @redirect to=reportRefundedAsync
 */
export function reportRefunded(refund: Refund, order: HookOrder): void {
  throw redirected("reportRefunded");
}

/** @server */
export async function reportRefundedAsync(refund: Refund, order: HookOrder): Promise<void> {
  if (hooks.onRefunded) {
    await hooks.onRefunded(refund, order);
  }
}

/**
 * Calls the app's `onCanceled` hook, when one was passed, inside the
 * transaction that cancels the order.
 *
 * @server
 * @redirect to=reportCanceledAsync
 */
export function reportCanceled(order: HookOrder): void {
  throw redirected("reportCanceled");
}

/** @server */
export async function reportCanceledAsync(order: HookOrder): Promise<void> {
  if (hooks.onCanceled) {
    await hooks.onCanceled(order);
  }
}

/**
 * Gives the confirmation email's data to the app's `onConfirmationEmail`
 * hook and waits for it. Returns false when the app passed none, so nothing
 * was sent.
 *
 * @server
 * @redirect to=reportConfirmationEmailAsync
 */
export function reportConfirmationEmail(data: OrderConfirmationData): boolean {
  throw redirected("reportConfirmationEmail");
}

/** @server */
export async function reportConfirmationEmailAsync(data: OrderConfirmationData): Promise<boolean> {
  if (!hooks.onConfirmationEmail) {
    return false;
  }

  await hooks.onConfirmationEmail(data);

  return true;
}

/**
 * Gives the shipping email's data to the app's `onShippedEmail` hook and
 * waits for it. Returns false when the app passed none, so nothing was sent.
 *
 * @server
 * @redirect to=reportShippedEmailAsync
 */
export function reportShippedEmail(data: OrderShippedData): boolean {
  throw redirected("reportShippedEmail");
}

/** @server */
export async function reportShippedEmailAsync(data: OrderShippedData): Promise<boolean> {
  if (!hooks.onShippedEmail) {
    return false;
  }

  await hooks.onShippedEmail(data);

  return true;
}
