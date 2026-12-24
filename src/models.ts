import { countryName } from "./countries";

/** What a person can do with the store's orders. The app's authorize hook is given one. */
export enum StoreOrdersAction {
  /** Check out: read a quote, place an order, start its payment, and read an order by its token. */
  Shop,

  /** Read the orders of the signed-in customer. */
  ReadOwn,

  /** Open the merchant pages and read every order and customer. */
  Read,

  /** Record a shipment of an order. */
  Fulfill,

  /** Refund an order. */
  Refund,

  /** Add, change and remove shipping rates and tax rates. */
  ManageSettings,
}

/**
 * Which address of an order a row is. The values are the ones the check
 * constraint addressesKindCheck allows in storeOrders.addresses.kind, and a
 * test compares the two lists.
 */
export enum AddressKind {
  Shipping = "shipping",
  Billing = "billing",
}

/**
 * Who carries a shipment. The values are the ones the check constraint
 * fulfillmentsCarrierCheck allows in storeOrders.fulfillments.carrier, and a
 * test compares the two lists. Other is a carrier with no tracking page the
 * package knows.
 */
export enum Carrier {
  Ups = "ups",
  Usps = "usps",
  Fedex = "fedex",
  Dhl = "dhl",
  Other = "other",
}

/** Every carrier, in the order a form lists them. */
export const CARRIERS: Carrier[] = [
  Carrier.Ups,
  Carrier.Usps,
  Carrier.Fedex,
  Carrier.Dhl,
  Carrier.Other,
];

/**
 * A step of an order's timeline. The values are the ones the check
 * constraint eventsKindCheck allows in storeOrders.events.kind, and a test
 * compares the two lists. EmailSent is a message to the customer, and Note
 * is a line a person or the package wrote.
 */
export enum OrderEventKind {
  Placed = "placed",
  Paid = "paid",
  Fulfilled = "fulfilled",
  Refunded = "refunded",
  Canceled = "canceled",
  EmailSent = "emailSent",
  Note = "note",
}

/**
 * Where the money of an order stands, computed from its payment and its
 * refunds and never stored. The values are the ones the view
 * storeOrders.orderTotals computes as paymentStatus, and a test compares
 * the two lists.
 */
export enum PaymentStatus {
  Pending = "pending",
  Paid = "paid",
  PartiallyRefunded = "partiallyRefunded",
  Refunded = "refunded",
}

/** Every payment status, in the order a filter lists them. */
export const PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.Pending,
  PaymentStatus.Paid,
  PaymentStatus.PartiallyRefunded,
  PaymentStatus.Refunded,
];

/**
 * How much of an order has shipped, computed from its fulfillments and never
 * stored. The values are the ones the view storeOrders.orderTotals computes
 * as fulfillmentStatus, and a test compares the two lists. An order is
 * fulfilled when something shipped and no unit is left to ship.
 */
export enum FulfillmentStatus {
  Unfulfilled = "unfulfilled",
  Partial = "partial",
  Fulfilled = "fulfilled",
}

/** Every fulfillment status, in the order a filter lists them. */
export const FULFILLMENT_STATUSES: FulfillmentStatus[] = [
  FulfillmentStatus.Unfulfilled,
  FulfillmentStatus.Partial,
  FulfillmentStatus.Fulfilled,
];

/** A postal address. country is two letters, "US". region is a state or province code, or null. */
export interface Address {
  name: string;
  line1: string;
  line2?: string | null;
  city: string;
  region: string | null;
  postalCode: string;
  country: string;
}

/** One line of a cart or an order to price. */
export interface QuoteLine {
  unitPriceCents: number;
  quantity: number;
}

/** What to price: the lines, where they ship, and the shipping rate the shopper chose. */
export interface QuoteInput {
  lines: QuoteLine[];
  country: string;
  region: string | null;
  shippingRateId?: string | null;
}

/** A shipping rate an order can use, with its price for that order. */
export interface ShippingOption {
  id: string;
  name: string;
  priceCents: number;
}

/** The tax of one rate on an order. rateBasisPoints is hundredths of a percent. */
export interface TaxLine {
  name: string;
  rateBasisPoints: number;
  amountCents: number;
}

/**
 * The price of an order before it is placed. shippingRateId is the rate the
 * shipping line uses: the one asked for when it applies, or the first that
 * does. It is null, and shippingCents is 0, when no rate ships to the
 * country.
 */
export interface Quote {
  subtotalCents: number;
  shippingOptions: ShippingOption[];
  shippingCents: number;
  shippingRateId: string | null;
  taxLines: TaxLine[];
  taxCents: number;
  totalCents: number;
}

/** One line of an order to place. Every field is copied into the order. */
export interface OrderLineInput {
  variantId: string;
  title: string;
  variantTitle: string;
  sku: string;
  unitPriceCents: number;
  quantity: number;
}

/**
 * An order to place. billing is left out when it is the shipping address.
 * at is when the order was placed, for a seed that writes history.
 * cartToken is the token of the cart the order is placed from. It is
 * stored on the order, so the checkout of that cart finds the order while
 * it waits for its payment, and each `on` hook is given it as
 * `order.cartToken`, so the app's onPaid hook can mark the shopper's cart as
 * ordered.
 */
export interface PlaceOrderInput {
  userId: string | null;
  email: string;
  shipping: Address;
  billing?: Address | null;
  shippingRateId: string;
  lines: OrderLineInput[];
  at?: Date;
  cartToken?: string | null;
}

/**
 * The fields of the checkout form. A field that is not filled in is empty.
 * region is a code, or empty for none. shippingRateId is the id of the
 * shipping rate that is chosen, or empty.
 */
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

/**
 * The checkout form of a cart as its shopper left it, saved before any order
 * is placed. Each field is as it was typed, complete or not. updatedAt is
 * when the shopper last changed a field.
 */
export interface CheckoutDraft extends CheckoutFields {
  /** The id of the signed-in user who typed the draft, or null for a guest. */
  userId: string | null;
  updatedAt: Date;
}

/** What the onPlaced hook is told besides the order. */
export interface PlacedContext {
  cartToken: string | null;
}

/** A line of an order, with how many of its units shipped, were refunded, and are left to ship. */
export interface OrderLine {
  id: string;
  variantId: string;
  title: string;
  variantTitle: string;
  sku: string;
  unitPriceCents: number;
  quantity: number;
  position: number;
  amountCents: number;
  fulfilledQuantity: number;
  refundedQuantity: number;
  openQuantity: number;
}

/** A number of units of one line of an order. */
export interface LineQuantity {
  lineId: string;
  quantity: number;
}

/** One shipment of an order. trackingUrl is the carrier's tracking page, or null. */
export interface Fulfillment {
  id: string;
  orderId: string;
  carrier: Carrier;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: Date;
  lines: LineQuantity[];
}

/** One refund of an order. vendorId is the id of the refund at the payment vendor. */
export interface Refund {
  id: string;
  orderId: string;
  amountCents: number;
  reason: string | null;
  vendorId: string | null;
  feeRefundedCents: number;
  refundedAt: Date;
  restocked: boolean;
  lines: LineQuantity[];
}

/** One step of an order's timeline. */
export interface OrderEvent {
  id: string;
  kind: OrderEventKind;
  occurredAt: Date;
  userId: string | null;
  note: string | null;
}

/** The fields of an order that lists show. customerName is the name of its shipping address. */
export interface OrderSummary {
  id: string;
  number: number;
  userId: string | null;
  email: string;
  customerName: string;
  currency: string;
  placedAt: Date;
  paidAt: Date | null;
  canceledAt: Date | null;
  units: number;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  refundedCents: number;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
}

/**
 * A whole order: what was sold, where it ships, what it cost, how it was
 * paid, and everything that happened to it. The totals and the two statuses
 * are computed when the order is read. token is the random value in the
 * link to the order's confirmation page: whoever holds it reads the order,
 * pays it and cancels it while it is unpaid, so no list and no merchant's
 * page carries it.
 */
export interface Order extends OrderSummary {
  token: string;
  shippingRateName: string;
  paidCents: number | null;
  processorFeeCents: number | null;
  vendor: string | null;
  vendorId: string | null;
  shipping: Address;
  billing: Address | null;
  lines: OrderLine[];
  taxLines: TaxLine[];
  fulfillments: Fulfillment[];
  refunds: Refund[];
  events: OrderEvent[];
}

/** An order as the merchant's pages and `@rpc` functions send it to a browser: without its token. */
export type MerchantOrder = Omit<Order, "token">;

/** The part of an order a merchant's browser is sent. */
export function merchantOrderOf(order: Order): MerchantOrder {
  const { token, ...rest } = order;

  return rest;
}

/**
 * An order as the `on` hooks are given it: with cartToken, the token of the
 * cart it was placed from, or null for an order placed from no cart. The
 * app's onPaid hook finds the shopper's cart with it and marks it ordered.
 * Only a hook is given it: no function returns it and no page carries it.
 */
export interface HookOrder extends Order {
  cartToken: string | null;
}

/** A line of an order as its customer sees it. */
export interface CustomerOrderLine {
  id: string;
  title: string;
  variantTitle: string;
  unitPriceCents: number;
  quantity: number;
  amountCents: number;
}

/** A shipment as the customer sees it. */
export interface CustomerShipment {
  id: string;
  carrier: Carrier;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: Date;
  lines: LineQuantity[];
}

/**
 * An order as its customer sees it on the confirmation page and in the
 * account: what was ordered, where it ships, what it cost, and each
 * shipment. It leaves out what only the merchant reads: the payment
 * vendor's ids, the processing fee and the timeline.
 */
export interface CustomerOrder {
  number: number;
  token: string;
  email: string;
  currency: string;
  placedAt: Date;
  canceledAt: Date | null;
  shippingRateName: string;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  refundedCents: number;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  shipping: Address;
  lines: CustomerOrderLine[];
  taxLines: TaxLine[];
  shipments: CustomerShipment[];
}

/** The part of an order its customer sees. */
export function customerOrderOf(order: Order): CustomerOrder {
  return {
    number: order.number,
    token: order.token,
    email: order.email,
    currency: order.currency,
    placedAt: order.placedAt,
    canceledAt: order.canceledAt,
    shippingRateName: order.shippingRateName,
    subtotalCents: order.subtotalCents,
    shippingCents: order.shippingCents,
    taxCents: order.taxCents,
    totalCents: order.totalCents,
    refundedCents: order.refundedCents,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    shipping: order.shipping,
    lines: order.lines.map((line) => {
      return {
        id: line.id,
        title: line.title,
        variantTitle: line.variantTitle,
        unitPriceCents: line.unitPriceCents,
        quantity: line.quantity,
        amountCents: line.amountCents,
      };
    }),
    taxLines: order.taxLines,
    shipments: order.fulfillments.map((fulfillment) => {
      return {
        id: fulfillment.id,
        carrier: fulfillment.carrier,
        trackingNumber: fulfillment.trackingNumber,
        trackingUrl: fulfillment.trackingUrl,
        shippedAt: fulfillment.shippedAt,
        lines: fulfillment.lines,
      };
    }),
  };
}

/** A shipment to record. With no lines it ships every unit left to ship. */
export interface FulfillInput {
  lines?: LineQuantity[];
  carrier: Carrier;
  trackingNumber?: string | null;
  shippedAt?: Date;

  /** False sends no shipping email, for a seed that writes history. */
  notify?: boolean;
}

/**
 * A refund to make. With lines and no amount, the amount is the lines'
 * amounts plus their tax. With neither, it is everything that is left of
 * the payment. restock says whether the units go back into stock, which the
 * app does in its onRefunded hook.
 */
export interface RefundInput {
  lines?: LineQuantity[];
  amountCents?: number;
  reason: string;
  restock: boolean;
  at?: Date;
}

/** What recordPayment takes besides the payment. */
export interface PaymentOptions {
  /** False sends no confirmation email, for a seed that writes history. */
  notify?: boolean;
}

/** A payment as the app's payment hooks report it. vendorId is the vendor's id of the payment. */
export interface PaidResult {
  paid: boolean;
  vendor: string;
  vendorId: string;
  amountCents: number;
  feeCents: number;
  paidAt: Date;
}

/**
 * What the app's confirmPayment hook answers: the payment as the vendor
 * records it. orderId is the id of the order the vendor says the payment
 * was made for, and currency the currency it was made in. The package
 * marks an order paid only when the answer names that order, its currency
 * and its total, whatever `paid` says.
 */
export interface ConfirmedPayment extends PaidResult {
  orderId: string;
  currency: string;
}

/** The most characters of a name, a street line, a city, a region and a postal code of an address. */
export const MOST_ADDRESS_FIELD = 200;

/** The most characters of an email address. */
export const MOST_EMAIL = 254;

/** The most characters of the token of a cart, which the app's cart makes. */
export const MOST_CART_TOKEN = 200;

/** The vendor of a payment the package's test payment recorded. */
export const TEST_VENDOR = "test";

/**
 * How an app's orders are paid. Vendor: the app passed payment hooks, and
 * they start and confirm each payment. Test: the app passed none and runs
 * on a development machine, so the package's test payment page takes the
 * payment, with no card. None: the app passed none and runs on a deploy
 * machine, where no order can be paid.
 */
export enum PaymentMode {
  Vendor = "vendor",
  Test = "test",
  None = "none",
}

/**
 * A payment that was started. url is the address of the vendor's payment
 * page, or null when the package's test payment takes the payment: the
 * checkout then opens the app's route of the test payment page for token,
 * the order's token.
 */
export interface PaymentStart {
  url: string | null;
  token: string;
}

/** A refund as the app's refundPayment hook reports it. vendorId is the vendor's id of the refund. */
export interface RefundResult {
  vendorId: string;
  amountCents: number;
  feeRefundedCents: number;
}

/**
 * Where the payment vendor sends the shopper back: two absolute URLs the
 * app's paymentUrls hook builds from getAppUrl() and its own routes.
 * successUrl is the checkout-return page with `?order=<the order's token>`,
 * and cancelUrl is the checkout page with `?canceled=<the order's token>`.
 * The startPayment hook adds the vendor's own id of the payment to
 * successUrl as `reference`.
 */
export interface PaymentUrls {
  successUrl: string;
  cancelUrl: string;
}

/** What an email names as shipped, and how many. */
export interface OrderEmailItem {
  name: string;
  quantity: number;
}

/** A line of the confirmation email: what was bought, how many, and its amount. */
export interface OrderEmailLine extends OrderEmailItem {
  amountCents: number;
}

/** A row of an email's totals. isTotal marks the order's total. */
export interface OrderEmailAmount {
  label: string;
  amountCents: number;
  isTotal: boolean;
}

/**
 * What the order confirmation email says, from `orderConfirmationData`. The
 * app sends its own email template, which holds `OrderConfirmationBody`, to
 * `to` with `subject`. url is the address of the confirmation page.
 * supportEmail is empty when the store names none.
 */
export interface OrderConfirmationData {
  to: string;
  subject: string;
  orderId: string;
  userId: string | null;
  storeName: string;
  number: number;
  currency: string;
  lines: OrderEmailLine[];
  totals: OrderEmailAmount[];
  shipTo: string[];

  /** The order's token. The app joins it to its route of the confirmation page. */
  token: string;
  supportEmail: string;
}

/**
 * What the shipping email says, from `orderShippedData`. The app sends its
 * own email template, which holds `OrderShippedBody`, to `to` with
 * `subject`. carrier is empty for a carrier the package does not know by
 * name.
 */
export interface OrderShippedData {
  to: string;
  subject: string;
  orderId: string;
  fulfillmentId: string;
  userId: string | null;
  storeName: string;
  number: number;
  carrier: string;
  lines: OrderEmailItem[];
  trackingNumber: string | null;
  trackingUrl: string | null;

  /** The order's token. The app joins it to its route of the confirmation page. */
  token: string;
  supportEmail: string;
}

/** Which orders a list shows. Days are "2026-12-01", and both ends are included. */
export interface OrderFilter {
  payment?: PaymentStatus;
  fulfillment?: FulfillmentStatus;
  query?: string;
  userId?: string;
  email?: string;
  fromDay?: string;
  toDay?: string;
  limit?: number;
  offset?: number;
}

/** One page of orders, newest first, and how many orders the filter matches in all. */
export interface OrderList {
  orders: OrderSummary[];
  total: number;
}

/** A customer, worked out from the orders of one email address. */
export interface Customer {
  email: string;
  name: string;
  userId: string | null;
  orders: number;
  spentCents: number;
  firstOrderAt: Date;
  lastOrderAt: Date;
}

export interface CustomerFilter {
  query?: string;
  limit?: number;
  offset?: number;
}

/** One page of customers, the one who spent most first, and how many match in all. */
export interface CustomerList {
  customers: Customer[];
  total: number;
}

/**
 * A plain row per order, for metrics. Days are "2026-12-01", each a
 * calendar day on the app server's clock. paidOn is null for an unpaid
 * order.
 */
export interface OrderFact {
  id: string;
  number: number;
  placedOn: string;
  paidOn: string | null;

  /**
   * The day of the first paid order of this order's email, which can be
   * before the days asked for, or null when the email has none. A
   * customer whose firstPaidOn is before a range had ordered before it.
   */
  firstPaidOn: string | null;
  canceled: boolean;
  email: string;
  userId: string | null;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  refundedCents: number;
  fulfilled: boolean;
}

/** A plain row per line of a paid order, for metrics. day is the day the order was paid. */
export interface LineFact {
  orderId: string;
  day: string;
  variantId: string;
  title: string;
  variantTitle: string;
  quantity: number;
  refundedQuantity: number;
  amountCents: number;
}

export interface ShippingRate {
  id: string;
  name: string;
  countries: string[];
  minOrderCents: number;
  maxOrderCents: number | null;
  priceCents: number;
  position: number;
  active: boolean;
}

/** A shipping rate to add, or with an id, to change. */
export interface ShippingRateInput {
  id?: string;
  name: string;
  countries?: string[];
  minOrderCents?: number;
  maxOrderCents?: number | null;
  priceCents: number;
  position?: number;
  active?: boolean;
}

export interface TaxRate {
  id: string;
  country: string;
  region: string | null;
  name: string;
  rateBasisPoints: number;
  appliesToShipping: boolean;
}

/** A tax rate to add, or with an id, to change. A country and region has one rate. */
export interface TaxRateInput {
  id?: string;
  country: string;
  region?: string | null;
  name: string;
  rateBasisPoints: number;
  appliesToShipping?: boolean;
}

/** A country a checkout ships to, with the regions its address form lists. */
export interface Country {
  code: string;
  name: string;
  regions: Region[];
}

export interface Region {
  code: string;
  name: string;
}

/** A price in a currency, "$1,234.50". */
export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

/** A day as a person reads it, "Dec 23, 2026". */
export function formatDay(at: Date): string {
  return new Date(at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** A day and a time, "Dec 23, 2026, 9:41 AM". */
export function formatInstant(at: Date): string {
  return new Date(at).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A rate in basis points as a percent, "7.25%". */
export function formatRate(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

const CARRIER_NAMES: Record<Carrier, string> = {
  [Carrier.Ups]: "UPS",
  [Carrier.Usps]: "USPS",
  [Carrier.Fedex]: "FedEx",
  [Carrier.Dhl]: "DHL",
  [Carrier.Other]: "Other carrier",
};

export function carrierName(carrier: Carrier): string {
  return CARRIER_NAMES[carrier];
}

/** The carrier's tracking page for a tracking number, or null for a carrier with none known. */
export function trackingUrl(carrier: Carrier, trackingNumber: string | null): string | null {
  if (!trackingNumber) {
    return null;
  }

  const number = encodeURIComponent(trackingNumber);

  switch (carrier) {
    case Carrier.Ups:
      return `https://www.ups.com/track?tracknum=${number}`;

    case Carrier.Usps:
      return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${number}`;

    case Carrier.Fedex:
      return `https://www.fedex.com/fedextrack/?trknbr=${number}`;

    case Carrier.Dhl:
      return `https://www.dhl.com/en/express/tracking.html?AWB=${number}`;

    default:
      return null;
  }
}

const PAYMENT_NAMES: Record<PaymentStatus, string> = {
  [PaymentStatus.Pending]: "Payment pending",
  [PaymentStatus.Paid]: "Paid",
  [PaymentStatus.PartiallyRefunded]: "Partially refunded",
  [PaymentStatus.Refunded]: "Refunded",
};

export function paymentName(status: PaymentStatus): string {
  return PAYMENT_NAMES[status];
}

const FULFILLMENT_NAMES: Record<FulfillmentStatus, string> = {
  [FulfillmentStatus.Unfulfilled]: "Unfulfilled",
  [FulfillmentStatus.Partial]: "Partially fulfilled",
  [FulfillmentStatus.Fulfilled]: "Fulfilled",
};

export function fulfillmentName(status: FulfillmentStatus): string {
  return FULFILLMENT_NAMES[status];
}

/** The tax of one rate on an amount, rounded to the cent. */
export function taxOf(amountCents: number, rateBasisPoints: number): number {
  return Math.round((amountCents * rateBasisPoints) / 10000);
}

/**
 * An address on the lines a label has, with no empty line. The last line is
 * the country's name, "United States", or its code for a country the
 * package's list does not have.
 */
export function addressLines(address: Address): string[] {
  const place = [address.city, address.region].filter((part) => part).join(", ");

  const lines = [
    address.name,
    address.line1,
    address.line2 ?? "",
    `${place} ${address.postalCode}`.trim(),
    countryName(address.country),
  ];

  return lines.filter((line) => line !== "");
}

/**
 * The shipping rate a checkout shows as chosen after a quote: the rate the
 * quote priced, which is one of its options. When the rate asked for no
 * longer ships the order, the quote priced another, and that one is chosen.
 * Empty when no rate ships to the address.
 */
export function chosenRateId(quote: Quote): string {
  const priced = quote.shippingOptions.find((option) => option.id === quote.shippingRateId);

  return priced ? priced.id : quote.shippingOptions[0]?.id ?? "";
}

/**
 * The link that writes to an email address: `mailto:` and the address with
 * every character but its "@" encoded. A stored address may hold "?", "&",
 * "=" and "%", which a mail program reads as the start of a subject, a
 * copy to someone else or a body, so they are written as %3F, %26, %3D and
 * %25 and stay part of the address.
 */
export function mailtoOf(email: string): string {
  return `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}`;
}

/**
 * The link to one page of a list: a query string with each filter that is
 * set and the page number when it is not the first, which the browser
 * resolves against the address the page is at. A filter with an empty
 * value is left out, so the first page of an unfiltered list is "?", the
 * page's own address with no query.
 */
export function listQuery(filters: Record<string, string>, page: number = 1): string {
  const params = new URLSearchParams();

  for (const [name, value] of Object.entries(filters)) {
    if (value !== "") {
      params.set(name, value);
    }
  }

  if (page > 1) {
    params.set("page", String(page));
  }

  return `?${params.toString()}`;
}

/** The page a query string asks for: a whole number, 1 or more. Anything else is 1. */
export function pageNumber(value: unknown): number {
  const given = typeof value === "string" ? Math.trunc(Number(value)) : 1;

  return Number.isSafeInteger(given) && given >= 1 ? given : 1;
}

/** The number of the last page of a list of total rows, at least 1. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(Math.ceil(total / pageSize), 1);
}

/** A count with its noun, "1 order" or "8,928 orders". */
export function counted(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count.toLocaleString("en-US")} ${many}`;
}

/**
 * What refunding units of an order's lines comes to: their amounts plus
 * the tax that was charged on them.
 */
export function refundAmountOf(
  order: Pick<Order, "lines" | "taxLines">,
  lines: LineQuantity[],
): number {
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

export * from "./countries";
