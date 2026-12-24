import { NotFoundError, Sql, db, sql } from "@elements/app";
import {
  Address,
  AddressKind,
  Carrier,
  Customer,
  CustomerFilter,
  CustomerList,
  Fulfillment,
  FulfillmentStatus,
  LineFact,
  LineQuantity,
  Order,
  OrderEvent,
  OrderEventKind,
  OrderFact,
  OrderFilter,
  OrderLine,
  OrderList,
  OrderSummary,
  PaymentStatus,
  Refund,
  TaxLine,
  trackingUrl,
} from "./models";

/*
 * The time zone of the app server's clock, such as "America/Los_Angeles".
 * The day of an order is its calendar day there, which is the day the app
 * calls today, so an order paid at 4pm in Los Angeles on December 23 is an
 * order of December 23 and not of the UTC day, which is already the 24th.
 */
function serverZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/* The instant a day such as "2026-12-01" starts on the app server's clock. */
function startOf(day: string): Sql {
  return sql`(${day}::date::timestamp at time zone ${serverZone()})`;
}

/* The instant the day after a day starts on the app server's clock. */
function endOf(day: string): Sql {
  return sql`((${day}::date + 1)::timestamp at time zone ${serverZone()})`;
}

/* The columns of an order a list shows, from the orderTotals view. The
   order's token is not one of them: a list goes to a merchant's browser,
   and the token is the shopper's. */
const SUMMARY_COLUMNS = sql`
  o.id,
  o.number,
  o.userId,
  o.email,
  o.customerName,
  o.currency,
  o.placedAt,
  o.paidAt,
  o.canceledAt,
  o.units,
  o.subtotalCents,
  o.shippingCents,
  o.taxCents,
  o.totalCents,
  o.refundedCents,
  o.paymentStatus,
  o.fulfillmentStatus
`;

/* An address as the database gives it inside a JSON array. */
interface AddressRow extends Address {
  kind: AddressKind;
}

/* A fulfillment, a refund and an event as JSON gives them: an instant is text. */
interface FulfillmentRow {
  id: string;
  carrier: Carrier;
  trackingNumber: string | null;
  shippedAt: string;
  lines: LineQuantity[];
}

interface RefundRow {
  id: string;
  amountCents: number;
  reason: string | null;
  vendorId: string | null;
  feeRefundedCents: number;
  refundedAt: string;
  restocked: boolean;
  lines: LineQuantity[];
}

interface EventRow {
  id: string;
  kind: OrderEventKind;
  occurredAt: string;
  userId: string | null;
  note: string | null;
}

/* A whole order as one row: its child rows arrive as JSON arrays. */
interface OrderRow extends OrderSummary {
  token: string;
  shippingRateName: string;
  paidCents: number | null;
  processorFeeCents: number | null;
  vendor: string | null;
  vendorId: string | null;
  addresses: AddressRow[];
  lines: OrderLine[];
  taxLines: TaxLine[];
  fulfillments: FulfillmentRow[];
  refunds: RefundRow[];
  events: EventRow[];
}

function addressOf(row: OrderRow, kind: AddressKind): Address | null {
  const found = row.addresses.find((address) => address.kind === kind);

  if (!found) {
    return null;
  }

  return {
    name: found.name,
    line1: found.line1,
    line2: found.line2,
    city: found.city,
    region: found.region,
    postalCode: found.postalCode,
    country: found.country,
  };
}

function fulfillmentOf(orderId: string, row: FulfillmentRow): Fulfillment {
  return {
    id: row.id,
    orderId,
    carrier: row.carrier,
    trackingNumber: row.trackingNumber,
    trackingUrl: trackingUrl(row.carrier, row.trackingNumber),
    shippedAt: new Date(row.shippedAt),
    lines: row.lines,
  };
}

function refundOf(orderId: string, row: RefundRow): Refund {
  return {
    id: row.id,
    orderId,
    amountCents: row.amountCents,
    reason: row.reason,
    vendorId: row.vendorId,
    feeRefundedCents: row.feeRefundedCents,
    refundedAt: new Date(row.refundedAt),
    restocked: row.restocked,
    lines: row.lines,
  };
}

function eventOf(row: EventRow): OrderEvent {
  return {
    id: row.id,
    kind: row.kind,
    occurredAt: new Date(row.occurredAt),
    userId: row.userId,
    note: row.note,
  };
}

function orderOf(row: OrderRow): Order {
  const { addresses, fulfillments, refunds, events, lines, ...rest } = row;

  const orderLines = lines.map((line) => {
    const open = line.quantity - line.fulfilledQuantity - line.refundedQuantity;

    return { ...line, openQuantity: Math.max(open, 0) };
  });

  return {
    ...rest,
    shipping: addressOf(row, AddressKind.Shipping) as Address,
    billing: addressOf(row, AddressKind.Billing),
    lines: orderLines,
    fulfillments: fulfillments.map((each) => fulfillmentOf(row.id, each)),
    refunds: refunds.map((each) => refundOf(row.id, each)),
    events: events.map(eventOf),
  };
}

/* Reads whole orders in one query. The rows of an order's child tables are
   gathered into JSON arrays, so placing, paying, shipping and refunding an
   order each read it once. The keys of each JSON object are written as the
   TypeScript names. */
function readOrders(where: Sql): Order[] {
  const rows = db.query<OrderRow>`
    select
      ${SUMMARY_COLUMNS},
      o.token,
      o.shippingRateName,
      o.paidCents,
      o.processorFeeCents,
      o.vendor,
      o.vendorId,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'kind', a.kind,
          'name', a.name,
          'line1', a.line1,
          'line2', a.line2,
          'city', a.city,
          'region', a.region,
          'postalCode', a.postalCode,
          'country', a.country
        )), '[]'::jsonb)
        from storeOrders.addresses a
        where a.orderId = o.id
      ) as addresses,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', l.id,
          'variantId', l.variantId,
          'title', l.title,
          'variantTitle', l.variantTitle,
          'sku', l.sku,
          'unitPriceCents', l.unitPriceCents,
          'quantity', l.quantity,
          'position', l.position,
          'amountCents', l.amountCents,
          'fulfilledQuantity', (
            select coalesce(sum(fl.quantity), 0)
            from storeOrders.fulfillmentLines fl
            where fl.lineId = l.id
          ),
          'refundedQuantity', (
            select coalesce(sum(rl.quantity), 0)
            from storeOrders.refundLines rl
            where rl.lineId = l.id
          )
        ) order by l.position), '[]'::jsonb)
        from storeOrders.lines l
        where l.orderId = o.id
      ) as lines,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', t.name,
          'rateBasisPoints', t.rateBasisPoints,
          'amountCents', t.amountCents
        ) order by t.createdAt, t.id), '[]'::jsonb)
        from storeOrders.taxLines t
        where t.orderId = o.id
      ) as taxLines,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', f.id,
          'carrier', f.carrier,
          'trackingNumber', f.trackingNumber,
          'shippedAt', f.shippedAt,
          'lines', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'lineId', fl.lineId,
              'quantity', fl.quantity
            )), '[]'::jsonb)
            from storeOrders.fulfillmentLines fl
            where fl.fulfillmentId = f.id
          )
        ) order by f.shippedAt, f.id), '[]'::jsonb)
        from storeOrders.fulfillments f
        where f.orderId = o.id
      ) as fulfillments,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id,
          'amountCents', r.amountCents,
          'reason', r.reason,
          'vendorId', r.vendorId,
          'feeRefundedCents', r.feeRefundedCents,
          'refundedAt', r.refundedAt,
          'restocked', r.restocked,
          'lines', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'lineId', rl.lineId,
              'quantity', rl.quantity
            )), '[]'::jsonb)
            from storeOrders.refundLines rl
            where rl.refundId = r.id
          )
        ) order by r.refundedAt, r.id), '[]'::jsonb)
        from storeOrders.refunds r
        where r.orderId = o.id
      ) as refunds,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id,
          'kind', e.kind,
          'occurredAt', e.occurredAt,
          'userId', e.userId,
          'note', e.note
        ) order by e.occurredAt, e.id), '[]'::jsonb)
        from storeOrders.events e
        where e.orderId = o.id
      ) as events
    from storeOrders.orderTotals o
    where ${where}
  `.all();

  return rows.map(orderOf);
}

function oneOrder(where: Sql, missing: string): Order {
  const found = readOrders(where);

  if (found.length === 0) {
    throw new NotFoundError(missing);
  }

  return found[0];
}

/**
 * The order with an id. Throws a not-found error when there is none.
 *
 * @server
 */
export function findOrder(id: string): Order {
  return oneOrder(sql`o.id = ${id}`, "No order has that id.");
}

/**
 * The order with a number, such as 1001.
 *
 * @server
 */
export function findOrderByNumber(number: number): Order {
  if (!Number.isSafeInteger(number)) {
    return oneOrder(sql`false`, "No order has that number.");
  }

  return oneOrder(sql`o.number = ${number}`, "No order has that number.");
}

/**
 * The order with a token, the random value in the link to its confirmation
 * page.
 *
 * @server
 */
export function findOrderByToken(token: string): Order {
  return oneOrder(sql`o.token = ${token}`, "No order has that link.");
}

/**
 * The order of a cart that waits for its payment: the newest order placed
 * from the cart with this token that is neither paid nor canceled, or null.
 * It holds what the shopper entered at checkout.
 *
 * @server
 */
export function pendingOrderOfCart(cartToken: string): Order | null {
  const found = readOrders(sql`o.id = (
    select waiting.id
    from storeOrders.orders waiting
    where
      waiting.cartToken = ${cartToken}
      and waiting.paidAt is null
      and waiting.canceledAt is null
    order by
      waiting.placedAt desc,
      waiting.id desc
    limit 1
  )`);

  return found.at(0) ?? null;
}

/* The most characters of a search of orders or customers. A longer search is cut. */
const MOST_QUERY = 200;

/* The most digits of an order number a search names. A longer run of
   digits is no order's number, and is looked for as text. */
const MOST_DIGITS = 15;

/* A search as it is read: a text, cut to MOST_QUERY characters before it is
   read, with no space at its ends. */
function searchOf(query: unknown): string {
  return typeof query === "string" ? query.slice(0, MOST_QUERY).trim() : "";
}

/* The conditions of a filter, joined with "and". */
function conditionsOf(filter: OrderFilter): Sql {
  const conditions: Sql[] = [sql`true`];
  const query = searchOf(filter.query);

  if (filter.payment) {
    conditions.push(sql`o.paymentStatus = ${filter.payment}`);
  }

  if (filter.fulfillment) {
    conditions.push(sql`o.fulfillmentStatus = ${filter.fulfillment}`);
  }

  if (filter.userId) {
    conditions.push(sql`o.userId = ${filter.userId}`);
  }

  if (filter.email) {
    conditions.push(sql`lower(o.email) = lower(${filter.email})`);
  }

  if (filter.fromDay) {
    conditions.push(sql`o.placedAt >= ${startOf(filter.fromDay)}`);
  }

  if (filter.toDay) {
    conditions.push(sql`o.placedAt < ${endOf(filter.toDay)}`);
  }

  if (query.length <= MOST_DIGITS && /^#?\d+$/.test(query)) {
    conditions.push(sql`o.number = ${Number(query.replace("#", ""))}`);
  } else if (query !== "") {
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;

    conditions.push(sql`(o.email ilike ${pattern} or o.customerName ilike ${pattern})`);
  }

  return sql.join(conditions, sql` and `);
}

/**
 * One page of the orders a filter matches, newest first, with the number of
 * orders it matches in all. A query of digits is an order number. Any other
 * query is looked for in the email address and the customer's name. limit
 * is 50 when left out and 500 at most.
 *
 * @server
 */
export function listOrders(filter: OrderFilter = {}): OrderList {
  const conditions = conditionsOf(filter);
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 50), 1), 500);
  const offset = Math.max(Math.trunc(filter.offset ?? 0), 0);

  const orders = db.query<OrderSummary>`
    select
      ${SUMMARY_COLUMNS}
    from storeOrders.orderTotals o
    where ${conditions}
    order by
      o.placedAt desc,
      o.id desc
    limit ${limit}
    offset ${offset}
  `.all();

  const counted = db.query<{ total: number }>`
    select count(*) as total
    from storeOrders.orderTotals o
    where ${conditions}
  `.firstOrThrow();

  return { orders, total: counted.total };
}

/**
 * Every order of a user, newest first.
 *
 * @server
 */
export function ordersOfUser(userId: string): OrderSummary[] {
  return db.query<OrderSummary>`
    select
      ${SUMMARY_COLUMNS}
    from storeOrders.orderTotals o
    where o.userId = ${userId}
    order by
      o.placedAt desc,
      o.id desc
  `.all();
}

/**
 * One page of customers. A customer is the orders of one email address:
 * the name on the latest of them, how many there are that were not
 * canceled, and what the paid ones came to less refunds. The one who spent
 * most is first. limit is 50 when left out and 500 at most.
 *
 * @server
 */
export function customers(filter: CustomerFilter = {}): CustomerList {
  const query = searchOf(filter.query);
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 50), 1), 500);
  const offset = Math.max(Math.trunc(filter.offset ?? 0), 0);

  const matching = sql`
    select
      lower(o.email) as email,
      (array_agg(o.customerName order by o.placedAt desc))[1] as name,
      (array_agg(o.userId order by o.placedAt desc) filter (where o.userId is not null))[1] as userId,
      count(*) filter (where o.canceledAt is null) as orders,
      coalesce(
        sum(o.totalCents - o.refundedCents) filter (where o.paidAt is not null),
        0
      )::bigint as spentCents,
      min(o.placedAt) as firstOrderAt,
      max(o.placedAt) as lastOrderAt
    from storeOrders.orderTotals o
    group by lower(o.email)
    having ${query} = ''
      or lower(o.email) like lower(${pattern})
      or (array_agg(o.customerName order by o.placedAt desc))[1] ilike ${pattern}
  `;

  const rows = db.query<Customer>`
    select *
    from (${matching}) c
    order by
      c.spentCents desc,
      c.email
    limit ${limit}
    offset ${offset}
  `.all();

  const counted = db.query<{ total: number }>`
    select count(*) as total
    from (${matching}) c
  `.firstOrThrow();

  return { customers: rows, total: counted.total };
}

/**
 * A plain row for every order that was placed or paid from one day to
 * another, both included, for metrics. Days are "2026-12-01", and each is
 * a calendar day on the app server's clock. firstPaidOn is the day of the
 * first paid order of the same email, which can be before fromDay.
 *
 * @server
 */
export function orderFacts(fromDay: string, toDay: string): OrderFact[] {
  const zone = serverZone();

  return db.query<OrderFact>`
    select
      o.id,
      o.number,
      (o.placedAt at time zone ${zone})::date::text as placedOn,
      (o.paidAt at time zone ${zone})::date::text as paidOn,
      (f.firstPaidAt at time zone ${zone})::date::text as firstPaidOn,
      o.canceledAt is not null as canceled,
      o.email,
      o.userId,
      o.subtotalCents,
      o.shippingCents,
      o.taxCents,
      o.totalCents,
      o.refundedCents,
      o.fulfillmentStatus = ${FulfillmentStatus.Fulfilled} as fulfilled
    from storeOrders.orderTotals o
    left join (
      select
        lower(p.email) as email,
        min(p.paidAt) as firstPaidAt
      from storeOrders.orders p
      where p.paidAt is not null
      group by lower(p.email)
    ) f on f.email = lower(o.email)
    where (o.placedAt >= ${startOf(fromDay)} and o.placedAt < ${endOf(toDay)})
      or (o.paidAt >= ${startOf(fromDay)} and o.paidAt < ${endOf(toDay)})
    order by
      o.placedAt,
      o.id
  `.all();
}

/**
 * A plain row for every line of an order that was paid from one day to
 * another, both included, for metrics. day is the day the order was paid,
 * on the app server's clock.
 *
 * @server
 */
export function lineFacts(fromDay: string, toDay: string): LineFact[] {
  return db.query<LineFact>`
    select
      l.orderId,
      (o.paidAt at time zone ${serverZone()})::date::text as day,
      l.variantId,
      l.title,
      l.variantTitle,
      l.quantity,
      (
        select coalesce(sum(rl.quantity), 0)::integer
        from storeOrders.refundLines rl
        where rl.lineId = l.id
      ) as refundedQuantity,
      l.amountCents
    from storeOrders.lines l
    join storeOrders.orders o on o.id = l.orderId
    where o.paidAt >= ${startOf(fromDay)}
      and o.paidAt < ${endOf(toDay)}
    order by
      o.paidAt,
      l.orderId,
      l.position
  `.all();
}

/** Whether a status is one of the payment statuses, for a value read from a query string. */
export function isPaymentStatus(value: string): value is PaymentStatus {
  return Object.values(PaymentStatus).includes(value as PaymentStatus);
}

/** Whether a status is one of the fulfillment statuses. */
export function isFulfillmentStatus(value: string): value is FulfillmentStatus {
  return Object.values(FulfillmentStatus).includes(value as FulfillmentStatus);
}
