import { ValidationError, db, sql } from "@elements/app";
import { currentUserId, settle, storeOrdersHooks, storeOrdersOptions } from "./configure";
import { confirmationEmail, shippingEmail } from "./emails";
import {
  Address,
  AddressKind,
  CARRIERS,
  Fulfillment,
  FulfillInput,
  LineQuantity,
  Order,
  OrderEmail,
  OrderEventKind,
  OrderLineInput,
  PaidResult,
  PaymentOptions,
  PaymentUrls,
  PlaceOrderInput,
  Quote,
  Refund,
  RefundInput,
  RefundResult,
  carrierName,
  formatMoney,
  taxOf,
} from "./models";
import { findOrder, findOrderByToken } from "./orders";
import { countryCode, quote, regionCode } from "./rates";

/* Text a person typed, with no space at its ends, or null when it is empty. */
function textOrNull(text: string | null | undefined): string | null {
  const trimmed = (text ?? "").trim();

  return trimmed === "" ? null : trimmed;
}

/* A part of an address that must be there. */
function required(text: string | null | undefined, message: string): string {
  const trimmed = (text ?? "").trim();

  if (trimmed === "") {
    throw new ValidationError(message);
  }

  return trimmed;
}

/* An address as it is stored: trimmed, with capital country and region codes. */
function cleanAddress(address: Address): Address {
  return {
    name: required(address.name, "An address has a name."),
    line1: required(address.line1, "An address has a street address."),
    line2: textOrNull(address.line2),
    city: required(address.city, "An address has a city."),
    region: regionCode(address.region),
    postalCode: required(address.postalCode, "An address has a postal code."),
    country: countryCode(address.country),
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
      placedAt,
      shippingRateName,
      shippingCents
    ) values (
      ${input.userId},
      ${email},
      ${storeOrdersOptions().currency},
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
      ${kind}::storeOrders.addressKind,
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
      ${kind}::storeOrders.orderEventKind,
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
  const email = required(input.email, "An order has an email address.");
  const shipping = cleanAddress(input.shipping);
  const billing = input.billing ? cleanAddress(input.billing) : null;

  if (!email.includes("@")) {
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
    const hooks = storeOrdersHooks();

    if (hooks.onPlaced) {
      settle(hooks.onPlaced(order, { cartToken: input.cartToken ?? null }));
    }

    return order;
  });
}

/* The payment columns of an order, read with a lock on its row, so two
   payments, two refunds or a payment and a cancel wait for each other. */
interface LockedOrder {
  id: string;
  number: number;
  paidAt: Date | null;
  canceledAt: Date | null;
  paymentReference: string | null;
}

function lockOrder(orderId: string): LockedOrder {
  return db.query<LockedOrder>`
    select
      id,
      number,
      paidAt,
      canceledAt,
      paymentReference
    from storeOrders.orders
    where id = ${orderId}
    for update
  `.firstOrThrow("No order has that id.");
}

/* Gives an email to the app's sendEmail hook and writes it on the timeline.
   An email that cannot be sent must not undo a payment or a shipment that
   happened, so its error becomes a note on the order. */
function sendOrderEmail(order: Order, message: OrderEmail, what: string, at: Date): void {
  const hooks = storeOrdersHooks();

  if (!hooks.sendEmail) {
    return;
  }

  try {
    settle(hooks.sendEmail(message));
    addEvent(order.id, OrderEventKind.EmailSent, at, null, `${what} sent to ${order.email}`);
  } catch (error) {
    const reason = (error as Error).message;

    addEvent(order.id, OrderEventKind.Note, at, null, `${what} could not be sent: ${reason}`);
  }
}

/**
 * Records that an order was paid. In one transaction it writes the payment
 * on the order, adds the paid event and calls the app's `onPaid` hook. It
 * then sends the confirmation email through the `sendEmail` hook, unless
 * `opts.notify` is false. A second call with the same reference changes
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

    if (locked.paidAt && locked.paymentReference === paid.reference) {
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
        paymentVendor = ${paid.vendor},
        paymentReference = ${paid.reference},
        canceledAt = null
      where id = ${orderId}
    `;

    addEvent(orderId, OrderEventKind.Paid, paidAt, null, `${paid.vendor} ${paid.reference}`);

    const order = findOrder(orderId);
    const hooks = storeOrdersHooks();

    if (hooks.onPaid) {
      settle(hooks.onPaid(order));
    }

    return { order, recorded: true };
  });

  if (result.recorded && opts.notify !== false) {
    const message = confirmationEmail(result.order, storeOrdersOptions());

    sendOrderEmail(result.order, message, "Order confirmation", paidAt);
  }

  return result.order;
}

/** Where the payment vendor sends the shopper back after an order's payment. */
export function paymentUrls(order: Order): PaymentUrls {
  const options = storeOrdersOptions();
  const checkout = `${options.appUrl}${options.checkoutPath}`;

  return {
    successUrl: `${checkout}/return?order=${order.token}`,
    cancelUrl: `${checkout}?canceled=${order.token}`,
  };
}

/**
 * Starts the payment of an order through the app's `startPayment` hook and
 * returns the address to send the shopper to.
 *
 * @server
 */
export function beginPayment(orderId: string): { url: string } {
  const order = findOrder(orderId);
  const hooks = storeOrdersHooks();

  if (order.paidAt) {
    throw new ValidationError(`Order #${order.number} is already paid.`);
  }

  if (order.canceledAt) {
    throw new ValidationError(`Order #${order.number} was canceled.`);
  }

  if (!hooks.startPayment) {
    throw new Error("@elements/store-orders: pass a startPayment function to storeOrders.configure().");
  }

  return settle(hooks.startPayment(order, paymentUrls(order)));
}

/**
 * Called when the payment vendor sends the shopper back. It asks the app's
 * `confirmPayment` hook about the payment with the reference, and records
 * the payment when the hook says it was made. It returns the order, paid
 * or not. The hook is given the order, so it can refuse a payment that was
 * made for another one.
 *
 * @server
 */
export function confirmReturn(token: string, reference: string): Order {
  const order = findOrderByToken(token);
  const hooks = storeOrdersHooks();

  if (order.paidAt || reference === "") {
    return order;
  }

  if (!hooks.confirmPayment) {
    throw new Error("@elements/store-orders: pass a confirmPayment function to storeOrders.configure().");
  }

  const paid = settle(hooks.confirmPayment(reference, order));

  if (!paid.paid) {
    return order;
  }

  return recordPayment(order.id, paid);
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
    const hooks = storeOrdersHooks();

    if (hooks.onCanceled) {
      settle(hooks.onCanceled(order));
    }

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
 * It then sends the shipping email with the tracking number, and a tracking
 * link for a carrier whose tracking page is known, unless `input.notify`
 * is false. With no lines it ships every unit left to ship.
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
        ${input.carrier}::storeOrders.carrier,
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
    const hooks = storeOrdersHooks();

    if (hooks.onFulfilled) {
      settle(hooks.onFulfilled(fulfillment, after));
    }

    return { order: after, fulfillment };
  });

  if (input.notify !== false) {
    const message = shippingEmail(result.order, result.fulfillment, storeOrdersOptions());

    sendOrderEmail(result.order, message, "Shipping confirmation", shippedAt);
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

/**
 * What refunding units of an order's lines comes to: their amounts plus
 * the tax that was charged on them.
 */
export function refundAmountOf(order: Order, lines: LineQuantity[]): number {
  let amountCents = 0;

  for (const each of lines) {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    if (line) {
      amountCents += line.unitPriceCents * each.quantity;
    }
  }

  const taxCents = order.taxLines.reduce(
    (sum, tax) => sum + taxOf(amountCents, tax.rateBasisPoints),
    0,
  );

  return amountCents + taxCents;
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
    lockOrder(orderId);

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

    const hooks = storeOrdersHooks();
    let result: RefundResult | null = null;

    if (hooks.refundPayment) {
      result = settle(hooks.refundPayment(order, amountCents));
    }

    const refundId = insertRefund(order, amountCents, input, result);

    insertRefundLines(refundId, lines);

    const refundedAt = input.at ?? new Date();
    const note = [formatMoney(amountCents, order.currency), textOrNull(input.reason) ?? ""];

    addEvent(orderId, OrderEventKind.Refunded, refundedAt, currentUserId(), note.join(" ").trim());

    const after = findOrder(orderId);
    const refunded = after.refunds.find((each) => each.id === refundId) as Refund;

    if (hooks.onRefunded) {
      settle(hooks.onRefunded(refunded, after));
    }

    return refunded;
  });
}

/**
 * Gives the guest orders of an email address to a user, so a guest who
 * makes an account sees past orders. Returns how many orders changed.
 *
 * @server
 */
export function linkOrdersToUser(email: string, userId: string): number {
  return db.query`
    update storeOrders.orders
    set userId = ${userId}
    where lower(email) = lower(${email.trim()})
      and userId is null
    returning id
  `.length;
}
