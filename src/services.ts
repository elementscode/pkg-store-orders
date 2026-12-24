import { ForbiddenError, ValidationError, db, sql } from "@elements/app";
import {
  confirmPayment,
  currentUserId,
  refundPayment,
  reportCanceled,
  reportConfirmationEmail,
  reportFulfilled,
  reportPaid,
  reportPlaced,
  reportRefunded,
  reportShippedEmail,
  paymentUrls,
  startPayment,
  storeOrdersOptions,
} from "./configure";
import { removeCheckoutDraft } from "./drafts";
import { isOneEmailAddress } from "./email-address";
import { orderConfirmationData, orderShippedData } from "./email-data";
import {
  Address,
  AddressKind,
  CARRIERS,
  COUNTRIES,
  ConfirmedPayment,
  Fulfillment,
  FulfillInput,
  HookOrder,
  LineQuantity,
  MOST_ADDRESS_FIELD,
  MOST_EMAIL,
  Order,
  OrderEventKind,
  OrderLineInput,
  PaidResult,
  PaymentMode,
  PaymentOptions,
  PaymentStart,
  PlaceOrderInput,
  Quote,
  Refund,
  RefundInput,
  RefundResult,
  carrierName,
  formatMoney,
  refundAmountOf,
} from "./models";
import { findOrder, findOrderByToken, pendingOrderOfCart } from "./orders";
import { countryCode, quote, regionCode, taxesByRegion } from "./rates";
import { NoPaymentProviderError, paymentMode, testPaymentOf } from "./test-payment";

/* Text a person typed, with no space at its ends, or null when it is empty. */
function textOrNull(text: string | null | undefined): string | null {
  const trimmed = (text ?? "").trim();

  return trimmed === "" ? null : trimmed;
}

/*
 * A part of an address as it is stored: MOST_ADDRESS_FIELD characters at
 * most, with each control character, a line break included, as a space,
 * and no space at its ends. The length is checked before the text is read,
 * and a longer text is refused. An address is printed on a label and
 * written into an email, so it is one line of plain text.
 */
function addressText(text: string | null | undefined): string {
  const given = typeof text === "string" ? text : "";

  if (given.length > MOST_ADDRESS_FIELD) {
    throw new ValidationError(`A part of an address is at most ${MOST_ADDRESS_FIELD} characters.`);
  }

  return given.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

/* A part of an address that must be there. */
function required(text: string | null | undefined, message: string): string {
  const cleaned = addressText(text);

  if (cleaned === "") {
    throw new ValidationError(message);
  }

  return cleaned;
}

/*
 * The region of an address in a country. A country whose regions the
 * package lists, such as the states of the United States, has one of them:
 * tax is charged by region there, so an address with no region, or with a
 * region the country does not have, is refused and cannot be taxed as if
 * it had none. In any other country a region is whatever was written, and
 * it can be left out only where no tax rate of the merchant's names a
 * region of that country.
 */
function regionIn(country: string, region: string | null | undefined): string | null {
  const code = regionCode(addressText(region));
  const listed = COUNTRIES.find((each) => each.code === country)?.regions ?? [];

  if (listed.length > 0 && !listed.some((each) => each.code === code)) {
    throw new ValidationError("An address has a state or province.");
  }

  // The merchant's own tax rates are the list for any other country: where
  // one of them names a region of the country, an address there has a
  // region. Any region is taken. One no rate names is charged the
  // country's own rate, when there is one, as every address there is.
  if (listed.length === 0 && code === null && taxesByRegion(country)) {
    throw new ValidationError("An address has a state or province.");
  }

  return code;
}

/* An address as it is stored: trimmed, with capital country and region codes. */
function cleanAddress(address: Address): Address {
  const country = countryCode(address.country);

  return {
    name: required(address.name, "An address has a name."),
    line1: required(address.line1, "An address has a street address."),
    line2: addressText(address.line2) || null,
    city: required(address.city, "An address has a city."),
    region: regionIn(country, address.region),
    postalCode: required(address.postalCode, "An address has a postal code."),
    country,
  };
}

function checkLines(lines: OrderLineInput[]): void {
  if (lines.length === 0) {
    throw new ValidationError("An order has at least one line.");
  }

  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new ValidationError("A quantity is a whole number, 1 or more.");
    }

    if (!Number.isInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
      throw new ValidationError("A price is a whole number of cents, 0 or more.");
    }
  }
}

function insertOrder(input: PlaceOrderInput, email: string, priced: Quote, rateName: string): string {
  const created = db.query<{ id: string }>`
    insert into storeOrders.orders (
      userId,
      email,
      currency,
      cartToken,
      placedAt,
      shippingRateName,
      shippingCents
    ) values (
      ${input.userId},
      ${email},
      ${storeOrdersOptions().currency},
      ${textOrNull(input.cartToken)},
      ${input.at ?? new Date()},
      ${rateName},
      ${priced.shippingCents}
    )
    returning id
  `.firstOrThrow();

  return created.id;
}

function insertAddresses(orderId: string, shipping: Address, billing: Address | null): void {
  const kinds: [AddressKind, Address][] = [[AddressKind.Shipping, shipping]];

  if (billing) {
    kinds.push([AddressKind.Billing, billing]);
  }

  const rows = kinds.map(([kind, address]) => {
    return sql`(
      ${orderId}::uuid,
      ${kind},
      ${address.name},
      ${address.line1},
      ${address.line2 ?? null},
      ${address.city},
      ${address.region},
      ${address.postalCode},
      ${address.country}
    )`;
  });

  db.query`
    insert into storeOrders.addresses (
      orderId,
      kind,
      name,
      line1,
      line2,
      city,
      region,
      postalCode,
      country
    ) values ${sql.join(rows)}
  `;
}

function insertLines(orderId: string, lines: OrderLineInput[]): void {
  const rows = lines.map((line, position) => {
    return sql`(
      ${orderId}::uuid,
      ${line.variantId}::uuid,
      ${line.title},
      ${line.variantTitle ?? ""},
      ${line.sku},
      ${line.unitPriceCents}::bigint,
      ${line.quantity}::integer,
      ${position}::integer
    )`;
  });

  db.query`
    insert into storeOrders.lines (
      orderId,
      variantId,
      title,
      variantTitle,
      sku,
      unitPriceCents,
      quantity,
      position
    ) values ${sql.join(rows)}
  `;
}

function insertTaxLines(orderId: string, priced: Quote): void {
  if (priced.taxLines.length === 0) {
    return;
  }

  const rows = priced.taxLines.map((tax) => {
    return sql`(
      ${orderId}::uuid,
      ${tax.name},
      ${tax.rateBasisPoints}::integer,
      ${tax.amountCents}::bigint
    )`;
  });

  db.query`
    insert into storeOrders.taxLines (
      orderId,
      name,
      rateBasisPoints,
      amountCents
    ) values ${sql.join(rows)}
  `;
}

/* Adds a step to an order's timeline. */
function addEvent(
  orderId: string,
  kind: OrderEventKind,
  occurredAt: Date,
  userId: string | null,
  note: string | null,
): void {
  db.query`
    insert into storeOrders.events (
      orderId,
      kind,
      occurredAt,
      userId,
      note
    ) values (
      ${orderId},
      ${kind},
      ${occurredAt},
      ${userId},
      ${note}
    )
  `;
}

/**
 * Places an order: in one transaction it copies the lines, the addresses,
 * the shipping line and the tax lines into a new order, adds the placed
 * event, and calls the app's `onPlaced` hook, where a store holds the stock.
 * A throw from the hook refuses the order and nothing is written. The order
 * is not paid yet. at is when it was placed, for a seed that writes
 * history.
 *
 * @server
 */
export function placeOrder(input: PlaceOrderInput): Order {
  const sent = typeof input.email === "string" ? input.email : "";

  // The length is checked before the text is read. A form may leave a few
  // spaces around an address, and nothing longer than that is trimmed.
  if (sent.length > MOST_EMAIL + 64) {
    throw new ValidationError("That email address is not complete.");
  }

  const email = sent.trim();
  const shipping = cleanAddress(input.shipping);
  const billing = input.billing ? cleanAddress(input.billing) : null;

  if (email === "") {
    throw new ValidationError("An order has an email address.");
  }

  // The confirmation and the shipping email are sent to this address, so it
  // is one mailbox and nothing else: "a@x.test, b@y.test" is refused.
  if (!isOneEmailAddress(email)) {
    throw new ValidationError("That email address is not complete.");
  }

  checkLines(input.lines);

  return db.tx(() => {
    const priced = quote({
      lines: input.lines,
      country: shipping.country,
      region: shipping.region,
      shippingRateId: input.shippingRateId,
    });

    const rate = priced.shippingOptions.find((option) => option.id === input.shippingRateId);

    if (!rate) {
      throw new ValidationError("That shipping rate does not ship this order to its address.");
    }

    const orderId = insertOrder(input, email, priced, rate.name);

    insertAddresses(orderId, shipping, billing);
    insertLines(orderId, input.lines);
    insertTaxLines(orderId, priced);
    addEvent(orderId, OrderEventKind.Placed, input.at ?? new Date(), input.userId, null);

    const order = findOrder(orderId);

    // The hook's order has the token as it is stored.
    reportPlaced(forHook(order, textOrNull(input.cartToken)), { cartToken: input.cartToken ?? null });

    return order;
  });
}

/* Whether an order waiting for its payment is the order this input would
   place: the same buyer, address, lines, shipping rate and total. */
function sameOrder(pending: Order, input: PlaceOrderInput): boolean {
  const shipping = cleanAddress(input.shipping);

  const priced = quote({
    lines: input.lines,
    country: shipping.country,
    region: shipping.region,
    shippingRateId: input.shippingRateId,
  });

  const rate = priced.shippingOptions.find((option) => option.id === input.shippingRateId);

  const sameLines = pending.lines.length === input.lines.length && input.lines.every((line, at) => {
    const placed = pending.lines[at];

    return (
      placed.variantId === line.variantId &&
      placed.quantity === line.quantity &&
      placed.unitPriceCents === line.unitPriceCents &&
      placed.title === line.title &&
      placed.variantTitle === (line.variantTitle ?? "") &&
      placed.sku === line.sku
    );
  });

  const sameAddress =
    pending.shipping.name === shipping.name &&
    pending.shipping.line1 === shipping.line1 &&
    pending.shipping.line2 === shipping.line2 &&
    pending.shipping.city === shipping.city &&
    pending.shipping.region === shipping.region &&
    pending.shipping.postalCode === shipping.postalCode &&
    pending.shipping.country === shipping.country;

  return (
    sameLines &&
    sameAddress &&
    pending.billing === null &&
    !input.billing &&
    pending.userId === input.userId &&
    pending.email === input.email.trim() &&
    pending.shippingRateName === rate?.name &&
    pending.totalCents === priced.totalCents
  );
}

/**
 * The order a checkout continues to its payment with. A cart has one order
 * waiting for payment at most, so its stock is held once. When the cart's
 * waiting order is the one this input would place, that order is returned
 * and nothing is written. When the shopper changed the address, the
 * shipping rate or the cart, the waiting order is canceled and a new one is
 * placed, in one transaction: a new order that is refused leaves the
 * waiting one as it was. With no cartToken it places an order.
 *
 * @server
 */
export function placeCartOrder(input: PlaceOrderInput): Order {
  const cartToken = textOrNull(input.cartToken);

  if (cartToken === null) {
    return placeOrder(input);
  }

  return db.tx(() => {
    // Two requests of one cart wait for each other, so a second press of
    // the button finds the order the first one placed.
    db.query`select pg_advisory_xact_lock(hashtextextended(${cartToken}, 0))`;

    const pending = pendingOrderOfCart(cartToken);

    if (pending === null) {
      return placeOrder(input);
    }

    if (sameOrder(pending, input)) {
      return pending;
    }

    cancelOrder(pending.id);

    return placeOrder(input);
  });
}

/* The payment columns of an order, read with a lock on its row, so two
   payments, two refunds or a payment and a cancel wait for each other. */
interface LockedOrder {
  id: string;
  number: number;
  paidAt: Date | null;
  canceledAt: Date | null;
  vendorId: string | null;
  cartToken: string | null;
}

function lockOrder(orderId: string): LockedOrder {
  return db.query<LockedOrder>`
    select
      id,
      number,
      paidAt,
      canceledAt,
      vendorId,
      cartToken
    from storeOrders.orders
    where id = ${orderId}
    for update
  `.firstOrThrow("No order has that id.");
}

/* An order as a hook is given it: a copy with the token of its cart. The
   order a function returns goes on to pages and browsers, so the token is
   never put on that one. */
function forHook(order: Order, cartToken: string | null): HookOrder {
  return { ...order, cartToken };
}

/* The token of the cart an order was placed from, or null, for a function
   that reports to a hook and has not locked the order's row. */
function cartTokenOf(orderId: string): string | null {
  return db.query<{ cartToken: string | null }>`
    select cartToken
    from storeOrders.orders
    where id = ${orderId}
  `.firstOrThrow("No order has that id.").cartToken;
}

/* Writes an email the app's hook sent on the order's timeline. */
function noteEmailSent(order: Order, what: string, at: Date): void {
  addEvent(order.id, OrderEventKind.EmailSent, at, null, `${what} sent to ${order.email}`);
}

/* An email that cannot be sent must not undo a payment or a shipment that
   happened, so its error becomes a note on the order. */
function noteEmailFailed(order: Order, what: string, at: Date, error: unknown): void {
  const reason = (error as Error).message;

  addEvent(order.id, OrderEventKind.Note, at, null, `${what} could not be sent: ${reason}`);
}

/* Hands the confirmation email of a paid order to the app's
   `onConfirmationEmail` hook, after the payment is committed. */
function sendConfirmation(order: Order, at: Date): void {
  try {
    if (reportConfirmationEmail(orderConfirmationData(order))) {
      noteEmailSent(order, "Order confirmation", at);
    }
  } catch (error) {
    noteEmailFailed(order, "Order confirmation", at, error);
  }
}

/* Hands the shipping email of a shipment to the app's `onShippedEmail`
   hook, after the shipment is committed. */
function sendShipped(order: Order, fulfillment: Fulfillment, at: Date): void {
  try {
    if (reportShippedEmail(orderShippedData(order, fulfillment))) {
      noteEmailSent(order, "Shipping confirmation", at);
    }
  } catch (error) {
    noteEmailFailed(order, "Shipping confirmation", at, error);
  }
}

/* Calls the app's `onPlaced` hook for a canceled order whose payment
   arrived. The money is received whatever the hook answers, so a throw from
   the hook, such as one for stock that was sold since the cancel, undoes
   what the hook wrote and leaves the payment recorded. */
function reportReopened(order: HookOrder): void {
  db.query`savepoint storeOrdersReopened`;

  try {
    reportPlaced(order, { cartToken: order.cartToken });
    db.query`release savepoint storeOrdersReopened`;
  } catch {
    db.query`rollback to savepoint storeOrdersReopened`;
    db.query`release savepoint storeOrdersReopened`;
  }
}

/**
 * Records that an order was paid. In one transaction it writes the payment
 * on the order, adds the paid event, deletes the checkout draft of the
 * order's cart and calls the app's `onPaid` hook. A payment for a canceled
 * order opens the order again, and the app's `onPlaced` hook is called
 * before `onPaid`. It
 * then hands the confirmation email to the `onConfirmationEmail` hook, unless
 * `opts.notify` is false. A second call with the same vendorId changes
 * nothing and sends nothing. A payment whose amount is not the order's total
 * is refused. at is when it was paid, for a seed that writes history, and is
 * `paid.paidAt` when left out.
 *
 * @server
 */
export function recordPayment(
  orderId: string,
  paid: PaidResult,
  at?: Date,
  opts: PaymentOptions = {},
): Order {
  if (!paid.paid) {
    throw new ValidationError("The payment was not made.");
  }

  const paidAt = at ?? paid.paidAt ?? new Date();

  const result = db.tx(() => {
    const locked = lockOrder(orderId);

    if (locked.paidAt && locked.vendorId === paid.vendorId) {
      return { order: findOrder(orderId), recorded: false };
    }

    if (locked.paidAt) {
      throw new ValidationError(`Order #${locked.number} is already paid with another payment.`);
    }

    const totals = db.query<{ totalCents: number }>`
      select totalCents
      from storeOrders.orderTotals
      where id = ${orderId}
    `.firstOrThrow();

    if (paid.amountCents !== totals.totalCents) {
      throw new ValidationError(`That payment is not for the total of order #${locked.number}.`);
    }

    // A payment that arrives after its order was canceled is still money
    // received, so the order is open again and paid.
    db.query`
      update storeOrders.orders
      set
        paidAt = ${paidAt},
        paidCents = ${paid.amountCents},
        processorFeeCents = ${paid.feeCents},
        vendor = ${paid.vendor},
        vendorId = ${paid.vendorId},
        canceledAt = null
      where id = ${orderId}
    `;

    addEvent(orderId, OrderEventKind.Paid, paidAt, null, `${paid.vendor} ${paid.vendorId}`);

    // The checkout of the cart is done, so what its shopper typed is
    // deleted: a later cart with the same token starts with an empty form.
    if (locked.cartToken !== null) {
      removeCheckoutDraft(locked.cartToken);
    }

    const order = findOrder(orderId);

    // The cancel told the app the order was over, so an app that holds
    // stock for a placed order let it go. The order is open again, and the
    // app is told so before it is told the order is paid.
    if (locked.canceledAt) {
      reportReopened(forHook(order, locked.cartToken));
    }

    reportPaid(forHook(order, locked.cartToken));

    return { order, recorded: true };
  });

  if (result.recorded && opts.notify !== false) {
    sendConfirmation(result.order, paidAt);
  }

  return result.order;
}

/**
 * Starts the payment of an order. With payment hooks it calls the app's
 * `startPayment` hook and returns the address of the vendor's payment page,
 * and the addresses the vendor sends the shopper back to come from the
 * app's `paymentUrls` hook. With no payment hooks on a development machine
 * it returns no address, and the checkout opens the test payment page. With
 * none on a deploy machine it throws a NoPaymentProviderError. mode is how
 * the app's orders are paid, and is paymentMode() when left out.
 *
 * @server
 */
export function beginPayment(orderId: string, mode: PaymentMode = paymentMode()): PaymentStart {
  if (mode === PaymentMode.None) {
    throw new NoPaymentProviderError();
  }

  const order = findOrder(orderId);

  if (order.paidAt) {
    throw new ValidationError(`Order #${order.number} is already paid.`);
  }

  if (order.canceledAt) {
    throw new ValidationError(`Order #${order.number} was canceled.`);
  }

  if (mode === PaymentMode.Test) {
    return { url: null, token: order.token };
  }

  return { url: startPayment(order, paymentUrls(order)).url, token: order.token };
}

/**
 * Called when the payment vendor sends the shopper back. It asks the app's
 * `confirmPayment` hook about the payment with the vendor's id, and records
 * the payment when the hook says it was made. It returns the order, paid
 * or not. The payment is recorded only when the hook's answer names this
 * order, its currency and its total: an answer of "paid" for another
 * order, another amount or another currency records nothing. With no
 * payment hooks nothing is asked and nothing
 * is recorded, whatever the vendor's id says: no address pays an order.
 * mode is how the app's orders are paid, and is paymentMode() when left
 * out.
 *
 * @server
 */
export function confirmReturn(
  token: string,
  vendorId: string,
  mode: PaymentMode = paymentMode(),
): Order {
  const order = findOrderByToken(token);

  if (order.paidAt || vendorId === "" || mode !== PaymentMode.Vendor) {
    return order;
  }

  const paid = confirmPayment(vendorId, order);

  if (!paid.paid || !isPaymentOf(paid, order)) {
    return order;
  }

  return recordPayment(order.id, paid);
}

/*
 * Whether a payment the app's confirmPayment hook answered is this order's:
 * it names the order by its id, is in the order's currency, and is for the
 * order's stored total. The package checks all three itself before it marks
 * the order paid, so a hook that answers "paid" with the payment of
 * another order, another amount or another currency pays nothing.
 */
function isPaymentOf(paid: ConfirmedPayment, order: Order): boolean {
  const currency = typeof paid.currency === "string" ? paid.currency.toUpperCase() : "";

  return (
    paid.orderId === order.id &&
    currency === order.currency.toUpperCase() &&
    paid.amountCents === order.totalCents
  );
}

/**
 * Records the test payment of the order with a token: the order's whole
 * total, with the vendor "test" and no fee, through recordPayment, so the
 * same rows are written and the same hooks are called as for a card
 * payment. A second call changes nothing. It throws a
 * NoPaymentProviderError on a deploy machine with no payment hooks, and a
 * ForbiddenError in an app that passed payment hooks: the test payment is
 * open only with no payment hooks on a development machine. An order that
 * was canceled is refused. mode is how the app's orders are paid, and is
 * paymentMode() when left out.
 *
 * @server
 */
export function recordTestPayment(token: string, mode: PaymentMode = paymentMode()): Order {
  if (mode === PaymentMode.None) {
    throw new NoPaymentProviderError();
  }

  if (mode !== PaymentMode.Test) {
    throw new ForbiddenError();
  }

  const order = findOrderByToken(token);

  if (order.paidAt) {
    return order;
  }

  if (order.canceledAt) {
    throw new ValidationError(`Order #${order.number} was canceled.`);
  }

  return recordPayment(order.id, testPaymentOf(order));
}

/**
 * Cancels an order that is not paid, adds the canceled event and calls the
 * app's `onCanceled` hook, where a store releases the stock it held. A paid
 * order is refunded, not canceled. Canceling a canceled order changes
 * nothing.
 *
 * @server
 */
export function cancelOrder(orderId: string, at?: Date): Order {
  return db.tx(() => {
    const locked = lockOrder(orderId);

    if (locked.paidAt) {
      throw new ValidationError(`Order #${locked.number} is paid. Refund it instead.`);
    }

    if (locked.canceledAt) {
      return findOrder(orderId);
    }

    const canceledAt = at ?? new Date();

    db.query`
      update storeOrders.orders
      set canceledAt = ${canceledAt}
      where id = ${orderId}
    `;

    addEvent(orderId, OrderEventKind.Canceled, canceledAt, currentUserId(), null);

    const order = findOrder(orderId);

    reportCanceled(forHook(order, locked.cartToken));

    return order;
  });
}

/* The units a shipment carries: the ones asked for, or every unit left to
   ship. Refuses a line of another order and more than is left of a line. */
function linesToFulfill(order: Order, asked: LineQuantity[] | undefined): LineQuantity[] {
  if (!asked) {
    return order.lines
      .filter((line) => line.openQuantity > 0)
      .map((line) => ({ lineId: line.id, quantity: line.openQuantity }));
  }

  const kept = asked.filter((each) => each.quantity > 0);

  for (const each of kept) {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    if (!line) {
      throw new ValidationError("A fulfillment ships lines of its own order.");
    }

    if (!Number.isInteger(each.quantity) || each.quantity > line.openQuantity) {
      throw new ValidationError(`${line.openQuantity} of ${line.title} is left to fulfill.`);
    }
  }

  return kept;
}

function insertFulfillmentLines(fulfillmentId: string, lines: LineQuantity[]): void {
  // The trigger on fulfillmentLines locks the order's line each row ships,
  // after the row's foreign key has taken a weaker lock on it. The lines
  // are locked here first, in the order of their ids: two shipments of one
  // order recorded at once would otherwise each hold a lock the other
  // waits for, whatever order they name the lines in.
  db.query`
    select id
    from storeOrders.lines
    where id = any(${lines.map((each) => each.lineId)}::uuid[])
    order by id
    for update
  `;

  const rows = lines.map((each) => {
    return sql`(
      ${fulfillmentId}::uuid,
      ${each.lineId}::uuid,
      ${each.quantity}::integer
    )`;
  });

  db.query`
    insert into storeOrders.fulfillmentLines (
      fulfillmentId,
      lineId,
      quantity
    ) values ${sql.join(rows)}
  `;
}

/**
 * Records a shipment of an order: the fulfillment with its lines, the
 * fulfilled event, and the app's `onFulfilled` hook, in one transaction.
 * It then hands the shipping email, with the tracking number and a tracking
 * link for a carrier whose tracking page is known, to the `onShippedEmail`
 * hook, unless `input.notify` is false. With no lines it ships every unit left to ship.
 *
 * @server
 */
export function fulfill(orderId: string, input: FulfillInput): Fulfillment {
  if (!CARRIERS.includes(input.carrier)) {
    throw new ValidationError("Choose a carrier.");
  }

  const shippedAt = input.shippedAt ?? new Date();
  const trackingNumber = textOrNull(input.trackingNumber);

  const result = db.tx(() => {
    const order = findOrder(orderId);

    if (order.canceledAt) {
      throw new ValidationError(`Order #${order.number} was canceled.`);
    }

    // Nothing ships before it is paid for.
    if (order.paidAt === null) {
      throw new ValidationError(`Order #${order.number} is not paid.`);
    }

    const lines = linesToFulfill(order, input.lines);

    if (lines.length === 0) {
      throw new ValidationError("Nothing is left to fulfill.");
    }

    const created = db.query<{ id: string }>`
      insert into storeOrders.fulfillments (
        orderId,
        carrier,
        trackingNumber,
        shippedAt
      ) values (
        ${orderId},
        ${input.carrier},
        ${trackingNumber},
        ${shippedAt}
      )
      returning id
    `.firstOrThrow();

    insertFulfillmentLines(created.id, lines);

    const note = [carrierName(input.carrier), trackingNumber ?? ""].join(" ").trim();

    addEvent(orderId, OrderEventKind.Fulfilled, shippedAt, currentUserId(), note);

    const after = findOrder(orderId);
    const fulfillment = after.fulfillments.find((each) => each.id === created.id) as Fulfillment;

    reportFulfilled(fulfillment, forHook(after, cartTokenOf(orderId)));

    return { order: after, fulfillment };
  });

  if (input.notify !== false) {
    sendShipped(result.order, result.fulfillment, shippedAt);
  }

  return result.fulfillment;
}

/* The units a refund names. Refuses a line of another order and more than
   is left of a line to refund. */
function linesToRefund(order: Order, asked: LineQuantity[] | undefined): LineQuantity[] {
  const kept = (asked ?? []).filter((each) => each.quantity > 0);

  for (const each of kept) {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    if (!line) {
      throw new ValidationError("A refund names lines of its own order.");
    }

    const left = line.quantity - line.refundedQuantity;

    if (!Number.isInteger(each.quantity) || each.quantity > left) {
      throw new ValidationError(`${left} of ${line.title} is left to refund.`);
    }
  }

  return kept;
}

function insertRefund(
  order: Order,
  amountCents: number,
  input: RefundInput,
  result: RefundResult | null,
): string {
  const created = db.query<{ id: string }>`
    insert into storeOrders.refunds (
      orderId,
      amountCents,
      reason,
      vendorId,
      feeRefundedCents,
      refundedAt,
      restocked
    ) values (
      ${order.id},
      ${amountCents},
      ${textOrNull(input.reason)},
      ${result ? textOrNull(result.vendorId) : null},
      ${result ? result.feeRefundedCents : 0},
      ${input.at ?? new Date()},
      ${input.restock}
    )
    returning id
  `.firstOrThrow();

  return created.id;
}

function insertRefundLines(refundId: string, lines: LineQuantity[]): void {
  if (lines.length === 0) {
    return;
  }

  const rows = lines.map((each) => {
    return sql`(
      ${refundId}::uuid,
      ${each.lineId}::uuid,
      ${each.quantity}::integer
    )`;
  });

  db.query`
    insert into storeOrders.refundLines (
      refundId,
      lineId,
      quantity
    ) values ${sql.join(rows)}
  `;
}

/**
 * Refunds an order. In one transaction it checks the amount against what
 * was paid less what was already refunded, calls the app's `refundPayment`
 * hook to return the money at the payment vendor, writes the refund with
 * its lines, adds the refunded event and calls the app's `onRefunded` hook.
 * With lines and no amount, the amount is the lines' amounts plus their
 * tax, and no more than is left. With neither, it is everything that is
 * left. With no `refundPayment` hook the refund is only recorded.
 *
 * @server
 */
export function refund(orderId: string, input: RefundInput): Refund {
  return db.tx(() => {
    const locked = lockOrder(orderId);
    const order = findOrder(orderId);

    if (order.paidCents === null) {
      throw new ValidationError(`Order #${order.number} is not paid, so there is nothing to refund.`);
    }

    const leftCents = order.paidCents - order.refundedCents;
    const lines = linesToRefund(order, input.lines);
    let amountCents = leftCents;

    if (input.amountCents !== undefined) {
      amountCents = input.amountCents;
    } else if (lines.length > 0) {
      amountCents = Math.min(refundAmountOf(order, lines), leftCents);
    }

    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > leftCents) {
      const left = formatMoney(leftCents, order.currency);

      throw new ValidationError(`A refund is more than 0 and at most ${left}, what is left of the payment.`);
    }

    const result = refundPayment(order, amountCents);
    const refundId = insertRefund(order, amountCents, input, result);

    insertRefundLines(refundId, lines);

    const refundedAt = input.at ?? new Date();
    const note = [formatMoney(amountCents, order.currency), textOrNull(input.reason) ?? ""];

    addEvent(orderId, OrderEventKind.Refunded, refundedAt, currentUserId(), note.join(" ").trim());

    const after = findOrder(orderId);
    const refunded = after.refunds.find((each) => each.id === refundId) as Refund;

    reportRefunded(refunded, forHook(after, locked.cartToken));

    return refunded;
  });
}
