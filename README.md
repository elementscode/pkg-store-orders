# @elements/store-orders

Orders for a store: the checkout, the order a customer places, its payment,
its shipments, its refunds, and the merchant pages that manage them. An order
is a document. Its lines, addresses, shipping line and tax lines are copied
when it is placed, so it reads the same after the catalog, the rates or the
customer's address change.

The package does not take payments. The app supplies three hooks,
`startPayment`, `confirmPayment` and `refundPayment`, which call the payment
vendor. The package imports only `@elements/app` and `@elements/ui`.

## Integration

Each example below is copied from the store scaffold, which builds with
this package. Names that start with `#app/` are that scaffold's own files.

### Install

```bash Terminal
elements install @elements/store-orders
```

The build applies the package's migration, which creates the `storeOrders`
schema.

### Config Keys

```jsoc config.jsoc
storeOrders: {
  currency: "USD",
  storeName: "Store",
  supportEmail: "hello@store.test",
},
```

No key is a secret, and no key holds a path or the app's address. The keys
are the currency, and the store's name and support address as the emails
print them. The app's `index.ts` routes each page, each wrapper page gives
the package's template its links, and the app builds each absolute URL (a
link in an email, an address a payment returns to) from `getAppUrl()` of
`@elements/app` and its own route.

### Setup

```ts setup/packages.ts
import { getAppUrl } from "@elements/app";
import config from "#config";
import * as email from "@elements/email";
import * as storeOrders from "@elements/store-orders";
import OrderConfirmationEmail from "#app/emails/order-confirmation";
import OrderShippedEmail from "#app/emails/order-shipped";
import { authorizeOrders } from "#app/shared/store-guard";
import {
  cartLines,
  cartLinesOfToken,
  cartToken,
  confirmPayment,
  currentUserEmail,
  currentUserId,
  holdStock,
  orderCanceled,
  orderPaid,
  orderRefunded,
  refundPayment,
  startPayment,
} from "#app/shared/wiring";

// An order is placed from the cart, holds its stock, is paid through the
// functions in app/shared/payment.ts, and reports each step: a paid order
// sells its stock and posts to the ledger, and a refund posts the sale's
// entry in reverse and puts the units back. The two emails are sent after
// the payment or the shipment is committed. onFulfilled is not passed: a
// shipment changes no stock and no books, because both moved when the
// order was paid. The app builds each absolute URL from getAppUrl() and
// the paths of its own routes in index.ts.
storeOrders.configure(config.storeOrders, {
  authorize: authorizeOrders,
  currentUserId,
  currentUserEmail,
  cartLines,
  cartToken,
  cartLinesOfToken,
  paymentUrls: (order) => {
    return {
      successUrl: `${getAppUrl()}/checkout/return?order=${order.token}`,
      cancelUrl: `${getAppUrl()}/checkout?canceled=${order.token}`,
    };
  },
  startPayment,
  confirmPayment,
  refundPayment,
  onPlaced: holdStock,
  onPaid: orderPaid,
  onRefunded: orderRefunded,
  onCanceled: orderCanceled,
  onConfirmationEmail: (data) => {
    email.send({
      to: data.to,
      subject: data.subject,
      body: new OrderConfirmationEmail({
        layout: email.layoutData(),
        data,
        orderUrl: `${getAppUrl()}/order/${data.token}`,
      }),
      kind: "transactional",
      userId: data.userId ?? undefined,
      idempotencyKey: `store-order-confirmation:${data.orderId}`,
    });
  },
  onShippedEmail: (data) => {
    email.send({
      to: data.to,
      subject: data.subject,
      body: new OrderShippedEmail({
        layout: email.layoutData(),
        data,
        orderUrl: `${getAppUrl()}/order/${data.token}`,
      }),
      kind: "transactional",
      userId: data.userId ?? undefined,
      idempotencyKey: `store-order-shipped:${data.fulfillmentId}`,
    });
  },
});
```

The checkout needs `cartLines`, `cartToken`, `cartLinesOfToken`,
`paymentUrls`, `startPayment` and `confirmPayment`. Each hook the app passes is shown under
"Hooks" below.

The `authorize` hook returns `true` to allow an action. The store scaffold keeps
one row for each action. A shopper checks out signed out, a customer reads
their own orders signed in, and the merchant's pages need a role:

```ts app/shared/store-guard.ts
import * as auth from "@elements/auth";
import { StoreOrdersAction } from "@elements/store-orders/models";
import { OWNER, STAFF } from "./access";

const ANYONE = "anyone";
const SIGNED_IN = "signed in";

type Rule = string[] | typeof ANYONE | typeof SIGNED_IN;

const ORDERS: Record<StoreOrdersAction, Rule> = {
  [StoreOrdersAction.Shop]: ANYONE,
  [StoreOrdersAction.ReadOwn]: SIGNED_IN,
  [StoreOrdersAction.Read]: STAFF,
  [StoreOrdersAction.Fulfill]: STAFF,
  [StoreOrdersAction.Refund]: STAFF,
  [StoreOrdersAction.ManageSettings]: OWNER,
};

/* True when the current session passes a rule. It throws when it does not. */
function passes(rule: Rule): boolean {
  if (rule === ANYONE) {
    return true;
  }

  if (rule === SIGNED_IN) {
    auth.requireUser();

    return true;
  }

  auth.requireRoles(rule);

  return true;
}

/** @server */
export function authorizeOrders(action: StoreOrdersAction): boolean {
  return passes(ORDERS[action]);
}
```

`STAFF` is `["staff"]` and `OWNER` is `["staff", "owner"]`, exported from the
app's `app/shared/access.ts`. `auth.requireUser` and `auth.requireRoles` are
functions of `@elements/auth`. They throw `AuthError` when nobody is signed
in and `ForbiddenError` when a role is missing.

### Routes

The app's `index.ts` decides every path. In the store scaffold the
checkout, the confirmation page and a customer's orders are on the customer
site, and the merchant's pages are under `/b`.

```ts index.ts
import checkout from "#app/pages/checkout/form";
import checkoutReturn from "#app/pages/checkout/return";
import orderConfirmation from "#app/pages/order";
import accountOrders from "#app/pages/account/orders";
import accountOrder from "#app/pages/account/order";
import orders from "#app/pages/b/orders";
import order from "#app/pages/b/order";
import customers from "#app/pages/b/customers";
import shippingRates from "#app/pages/b/shipping-rates";
import taxRates from "#app/pages/b/tax-rates";

app.route("/checkout", checkout);
app.route("/checkout/return", checkoutReturn);
app.route("/order/:token", orderConfirmation);
app.route("/account/orders", accountOrders);
app.route("/account/orders/:number", accountOrder);
app.route("/b/orders", orders);
app.route("/b/orders/:number", order);
app.route("/b/customers", customers);
app.route("/b/settings/shipping", shippingRates);
app.route("/b/settings/tax", taxRates);
```

Each route is a wrapper page of two files. The wrapper calls the package's
`load`, puts the package's template in the app's layout and gives the
template its `links`, which is required, so a wrapper that leaves a link out
does not compile:

```ts app/pages/checkout/form/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/checkout";
import { frameFor } from "#app/shared/frame-for";
import html from "./template";

/* Checkout: contact, address, shipping and the order's total. */
export default function route(req: Request, res: Response) {
  return new html({
    data: load(req, res),
    frame: frameFor(req),
  });
}
```

```ehtml app/pages/checkout/form/template.ehtml
import "./style.css";
import favicon from "#app/shared/assets/favicons/favicon.svg";
import type { CheckoutData } from "@elements/store-orders/pages/checkout";
import { Checkout } from "@elements/store-orders/pages/checkout/template";
import { EMPTY_FRAME, StoreFrame } from "#app/shared/frame";
import { PublicLayout } from "#app/shared/templates/public-layout";

<html lang="en" class="page-checkout-form" (
  frame: StoreFrame = EMPTY_FRAME,
  data: CheckoutData,
)>
  <head>
    <title>{data.title} | Store</title>
    <link rel="icon" type="image/svg+xml" href={favicon} />
  </head>
  <body>
    <PublicLayout {frame}>
      <div class="page-shell shop-page">
        <Checkout {data} links={{ cart: "/cart" }} />
      </div>
    </PublicLayout>
  </body>
</html>
```

`frameFor`, `StoreFrame` and `PublicLayout` are the store scaffold's header with
the cart drawer, shown in the README of `@elements/store-cart`. A wrapper of
a merchant's page uses the app's sidebar layout:

```ts app/pages/b/customers/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/customers";
import { shellFor } from "#app/shared/shell";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({
    shell: shellFor(req),
    // The heading is the page's name in the sidebar.
    data: { ...load(req, res), title: "Customers" },
  });
}
```

The other wrappers have the same two files with the folder, tag, data type
and links type of their row in the Pages table. The store scaffold writes:

```ehtml The links of each wrapper
<Orders {data} links={{ order: (number) => `/b/orders/${number}` }} />

<Order
  {data}
  links={{
    orders: "/b/orders",
    ordersOf: (email) => `/b/orders?q=${encodeURIComponent(email)}`,
  }}
/>

<Customers {data} links={{ ordersOf: (email) => `/b/orders?q=${encodeURIComponent(email)}` }} />

<Confirmation {data} links={{ shop: "/collections/all" }} />

<AccountOrders
  {data}
  links={{
    order: (number) => `/account/orders/${number}`,
    shop: "/collections/all",
  }}
/>

<AccountOrder {data} links={{ orders: "/account/orders" }} />

<CheckoutReturn {data} links={{ order: (token) => `/order/${token}` }} />
```

`<ShippingRates>` and `<TaxRates>` link to no other page and take `data`
alone.

The page a payment returns to redirects in the app's route, because the
app knows where its confirmation page is. The package's `load` records the
payment and returns `confirmed` and the order's `token`:

```ts app/pages/checkout/return/index.ts
import { Request, Response, redirect } from "@elements/app";
import load from "@elements/store-orders/pages/checkout-return";
import { frameFor } from "#app/shared/frame-for";
import html from "./template";

/* Where the payment vendor sends the shopper back to. */
export default function route(req: Request, res: Response) {
  const data = load(req, res);

  if (data.confirmed) {
    redirect(`/order/${data.token}`);

    return;
  }

  return new html({
    data,
    frame: frameFor(req),
  });
}
```

### Menu

The menu is the `AREAS` list of the app's
`app/shared/templates/site-layout/index.ehtml`. The entries of the
merchant's four pages:

```ts app/shared/templates/site-layout/index.ehtml
{ page: "orders", label: "Orders", href: "/b/orders", icon: "inbox" },
{ page: "customers", label: "Customers", href: "/b/customers", icon: "user" },
{ page: "shipping", label: "Shipping Rates", href: "/b/settings/shipping", icon: "globe" },
{ page: "tax", label: "Tax Rates", href: "/b/settings/tax", icon: "hash" },
```

The page of one order has no entry: the orders page links to it. On the
customer site, the footer of the store scaffold's public layout links to
`/account/orders` as "Order history", and the cart's Checkout buttons link
to `/checkout`.

### Hooks

The functions below are in the store scaffold's `app/shared/wiring.ts`, which
imports each package under its name:

```ts app/shared/wiring.ts
import * as auth from "@elements/auth";
import * as accountingLedger from "@elements/accounting-ledger";
import * as storeInventory from "@elements/store-inventory";
import type { Order, PaidResult, PaymentUrls, Refund, RefundResult } from "@elements/store-orders/models";
import { orderPaidPosting, orderRefundPosting } from "./books/postings";
import * as payment from "./payment";
import type { PaymentOrder } from "./payment";
```

**Payment, through `paymentUrls`, `startPayment`, `confirmPayment` and
`refundPayment`.** The package takes no payment and has no payment page. The
app supplies the four hooks. `paymentUrls`, in the `configure` call above,
returns the two absolute URLs the payment vendor sends the shopper back
to, and `startPayment` is given them as `urls`. The other three are below. In the store scaffold they call `app/shared/payment.ts`, which pays
through Stripe Checkout when `STRIPE_SECRET_KEY` is set and through the
app's own test payment page at `/checkout/test-payment` when it is not, so
the app takes an order in development with no key:

```ts app/shared/wiring.ts
/** An order as the payment sees it. */
export function paymentOrderOf(order: Order): PaymentOrder {
  return {
    id: order.id,
    number: order.number,
    token: order.token,
    email: order.email,
    currency: order.currency,
    lines: order.lines.map((line) => {
      return {
        name: line.title,
        description: line.variantTitle,
        unitCents: line.unitPriceCents,
        quantity: line.quantity,
      };
    }),
    shippingName: order.shippingRateName,
    shippingCents: order.shippingCents,
    taxCents: order.taxCents,
    totalCents: order.totalCents,
  };
}

export async function startPayment(order: Order, urls: PaymentUrls): Promise<{ url: string }> {
  return await payment.startPayment(paymentOrderOf(order), urls);
}

export async function confirmPayment(reference: string, order: Order): Promise<PaidResult> {
  return await payment.confirmPayment(reference, paymentOrderOf(order));
}

export async function refundPayment(order: Order, amountCents: number): Promise<RefundResult> {
  if (!order.vendorId) {
    throw new payment.PaymentError(`Order #${order.number} has no payment to refund.`);
  }

  return await payment.refundPayment(order.vendorId, amountCents);
}
```

A payment vendor's webhook records a payment with
`storeOrders.recordPayment(order.id, paid)`, where `paid` is the
`PaidResult` the app's `confirmPayment` returned. Recording the same
`vendorId` twice changes nothing, so the webhook and the return page can
both record a payment.

**`@elements/store-cart`, through `cartLines`, `cartToken` and
`cartLinesOfToken`.** The checkout asks what the shopper is buying. The
README of `@elements/store-cart` shows the three functions, and the wrapper
of the confirmation page that marks a paid order's cart ordered.

**`@elements/store-inventory` and `@elements/accounting-ledger`, through
`onPlaced`, `onPaid`, `onRefunded` and `onCanceled`.** Each hook runs
inside the package's transaction, so a paid order always has its stock
movement and its journal entry. `holdStock`, `sellStock` and `orderCanceled`
are shown in the README of `@elements/store-inventory`:

```ts app/shared/wiring.ts
export function orderPaid(order: Order): void {
  const paidAt = order.paidAt ?? new Date();

  sellStock(order, paidAt);

  accountingLedger.post(
    orderPaidPosting({
      id: order.id,
      number: order.number,
      paidOn: dayOf(paidAt),
      subtotalCents: order.subtotalCents,
      shippingCents: order.shippingCents,
      taxCents: order.taxCents,
      feeCents: order.processorFeeCents ?? 0,
    }),
  );
}

/* The units a refund puts back on the shelf: its lines, or every line of the order when it names none. */
function restockLines(refund: Refund, order: Order): { variantId: string; quantity: number }[] {
  const lines = refund.lines.length > 0
    ? refund.lines
    : order.lines.map((line) => ({ lineId: line.id, quantity: line.quantity }));

  return lines.flatMap((each) => {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    return line && each.quantity > 0 ? [{ variantId: line.variantId, quantity: each.quantity }] : [];
  });
}

export function orderRefunded(refund: Refund, order: Order): void {
  const split = splitRefund(order, { amountCents: refund.amountCents, goodsCents: goodsOf(refund, order) });

  accountingLedger.post(
    orderRefundPosting({
      id: refund.id,
      orderNumber: order.number,
      refundedOn: dayOf(refund.refundedAt),
      amountCents: refund.amountCents,
      taxCents: split.taxCents,
      shippingCents: split.shippingCents,
      feeRefundedCents: refund.feeRefundedCents,
    }),
  );

  if (refund.restocked) {
    storeInventory.restock(order.id, restockLines(refund, order), {
      note: `Refund, order #${order.number}`,
      at: refund.refundedAt,
    });
  }
}
```

`orderPaidPosting` and `orderRefundPosting` are the store scaffold's functions
that return the journal entry of a sale and of a refund, in
`app/shared/books/postings.ts`. `dayOf`, `splitRefund` and `goodsOf` are
functions of the same `wiring.ts`: the calendar day of a time, and the
parts of a refund that are goods, tax and shipping.

**`@elements/email`, through `onConfirmationEmail` and `onShippedEmail`.**
The package writes the body of each email and the app wraps the body in an
`@email` template of its own. The `configure` call above sends both. The
confirmation template:

```ehtml app/emails/order-confirmation/index.ehtml
import "./style.css";
import type { LayoutData } from "@elements/email/models";
import { Layout } from "@elements/email/emails/layout/template";
import type { OrderConfirmationData } from "@elements/store-orders/models";
import { OrderConfirmationBody } from "@elements/store-orders/emails/order-confirmation/template";

/**
 * The email a customer gets when their order is paid: its lines, its
 * totals and where it ships. orderUrl is the absolute URL of the order's
 * confirmation page.
 *
 * @email
 */
<html lang="en" (
  layout: LayoutData,
  data: OrderConfirmationData,
  orderUrl: string,
)>
  <head>
    <title>{data.subject}</title>
  </head>
  <body class="email order-confirmation">
    <Layout data={layout}>
      <OrderConfirmationBody {data} {orderUrl} />
    </Layout>
  </body>
</html>
```

The shipped template is the same with `OrderShippedData` and
`<OrderShippedBody>` from
`@elements/store-orders/emails/order-shipped/template`.

**`@elements/auth`, through `currentUserId` and `currentUserEmail`.**

```ts app/shared/wiring.ts
export function currentUserId(): string | null {
  return auth.currentUser()?.id ?? null;
}

export function currentUserEmail(): string | null {
  return auth.currentUser()?.email ?? null;
}
```

An order placed signed out joins an account when the app calls
`linkOrdersToUser`. The store scaffold calls it in the route of the customer's
account page, with the user `auth.requireUser()` returns:

```ts app/pages/account/home/index.ts
storeOrders.linkOrdersToUser(user.email, user.id);
```

**`@elements/metrics-store`.** Its `orders` and `lines` hooks call
`storeOrders.orderFacts` and `storeOrders.lineFacts`. The README of
`@elements/metrics-store` shows both.

## Tables

All tables are in the Postgres schema `storeOrders`. One migration creates
them, and every statement in it can run twice. Money is an integer number of cents
in `bigint`. Every table has `id`, `createdAt`, `updatedAt` and a
`<table>TouchUpdatedAt` trigger, which the lists below leave out.

| Table | Columns |
|---|---|
| `orders` | `number` (from the sequence `orderNumbers`, starting at 1001, unique), `userId` (bare uuid of the app's user, or null for a guest), `email`, `currency`, `cartToken` (the token of the cart the order was placed from, or null), `placedAt`, `shippingRateName` and `shippingCents` (copied), `paidAt`, `paidCents`, `processorFeeCents`, `vendor`, `vendorId` (the payment vendor and its id of the payment; all five null until paid; vendor and id unique together), `canceledAt` (never set on a paid order), `token` (random, unique) |
| `addresses` | `orderId`, `kind`, `name`, `line1`, `line2`, `city`, `region`, `postalCode`, `country` (two capital letters); unique `(orderId, kind)`; copied |
| `lines` | `orderId`, `variantId` (bare uuid of the catalog's variant), `title`, `variantTitle`, `sku`, `unitPriceCents`, `quantity`, `position`, `amountCents` (generated); copied |
| `taxLines` | `orderId`, `name`, `rateBasisPoints`, `amountCents`; copied |
| `fulfillments` | `orderId`, `carrier`, `trackingNumber`, `shippedAt` |
| `fulfillmentLines` | `fulfillmentId`, `lineId`, `quantity`. A trigger refuses a line of another order, and shipping more of a line than was ordered less refunded. |
| `refunds` | `orderId`, `amountCents`, `reason`, `vendorId` (the refund's id at the payment vendor, unique), `feeRefundedCents`, `refundedAt`, `restocked`. A trigger refuses a refund of an unpaid order, and refunds that add up to more than was paid. |
| `refundLines` | `refundId`, `lineId`, `quantity`. A trigger refuses a line of another order, and refunding more units than were ordered. |
| `events` | `orderId`, `kind`, `occurredAt`, `userId`, `note`: the timeline |
| `shippingRates` | `name`, `countries` (`text[]`, empty for every country), `minOrderCents`, `maxOrderCents` (null for no limit), `priceCents`, `position`, `active` |
| `taxRates` | `country`, `region` (null for a rate charged in every region of the country), `name`, `rateBasisPoints`, `appliesToShipping`; unique `(country, region)` |
| `checkoutDrafts` | `cartToken` (the token of the app's cart, unique), `email`, `name`, `line1`, `line2`, `city`, `region`, `postalCode`, `country` (each as the shopper typed it, complete or not, or null while empty), `shippingRateId` (bare uuid of the chosen shipping rate, or null). One row for a cart: its checkout form before an order is placed. `updatedAt` is when the shopper last changed a field. |

The view `orderTotals` has one row for each order with `customerName`,
`units`, `subtotalCents`, `taxCents`, `totalCents`, `refundedCents`,
`paymentStatus` and `fulfillmentStatus`. Those values are computed from the
order's rows and are stored nowhere. Every list, filter and page reads them
from the view.

## Enums

Each is a Postgres enum type in `storeOrders` and a string TypeScript enum
exported from `@elements/store-orders/models`.

| TypeScript | Postgres | Labels |
|---|---|---|
| `AddressKind` | `addressKind` | `shipping`, `billing` |
| `Carrier` | `carrier` | `ups`, `usps`, `fedex`, `dhl`, `other` |
| `OrderEventKind` | `orderEventKind` | `placed`, `paid`, `fulfilled`, `refunded`, `canceled`, `emailSent`, `note` |
| `PaymentStatus` | `paymentStatus` | `pending`, `paid`, `partiallyRefunded`, `refunded` (computed) |
| `FulfillmentStatus` | `fulfillmentStatus` | `unfulfilled`, `partial`, `fulfilled` (computed) |

An order is `fulfilled` when at least one unit shipped and every unit of
every line was shipped or refunded.

## Configuration

`configure(opts?: StoreOrdersOptions, hooks?: StoreOrdersHooks): void` is
called in the app's `setup/packages.ts`. "Integration" above shows the call.

| Option | Default | Meaning |
|---|---|---|
| `currency` | `"USD"` | The currency of every order. |
| `storeName` | `"Store"` | The store's name in emails. |
| `supportEmail` | `""` | The address a customer writes to. Empty names none. |

No option is a path or an address. An order has two pages: the merchant's
page, which reads `params.number`, and the confirmation page, which reads
`params.token`, so an app routes them at two different paths.

## Hooks

Every hook may return a promise, and the package waits for each one. Each
hook is called by one function of `src/configure.ts` with an async twin, such
as `authorize` and `authorizeAsync`, or `reportPaid` and `reportPaidAsync`.
The first carries the `@redirect` build tag that names the second, so the
build awaits every call up to the route, and the package's code is written
without `await`. Each `on` hook is called inside the transaction of the
function that reports it, so a throw from the hook undoes the package's
write too.

| Hook | Type | Called |
|---|---|---|
| `authorize` | `(action: StoreOrdersAction) => boolean \| Promise<boolean>` | First, by every page's `load` and every `@rpc` function. It must return `true` to allow the action. `false`, no return value, any other value and no hook all refuse with `ForbiddenError`. An error the hook throws passes through unchanged. |
| `currentUserId` | `() => string \| null \| Promise<string \| null>` | For the user of a new order, and for who recorded a shipment, a refund or a cancel. |
| `currentUserEmail` | `() => string \| null \| Promise<string \| null>` | By the checkout, which places a signed-in shopper's order under this address and shows it read-only. |
| `cartLines` | `(req: Request) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `load`. |
| `cartLinesOfToken` | `(token: string \| null) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `@rpc` functions, which have no request to read a cookie from. |
| `cartToken` | `(req: Request) => string \| null \| Promise<string \| null>` | By the checkout page's `load`, for `data.cartToken`. An app with no such hook sets `data.cartToken` after `load` returns. |
| `paymentUrls` | `(order: Order) => PaymentUrls \| Promise<PaymentUrls>` | By `beginPayment`, before `startPayment`. It returns the two absolute URLs the payment vendor sends the shopper back to, which the app builds from `getAppUrl()` and its own routes. With no hook a payment cannot start. |
| `startPayment` | `(order: Order, urls: PaymentUrls) => { url: string } \| Promise<{ url: string }>` | By `beginPayment`, with what `paymentUrls` returned. It returns the payment page's address, and has the vendor add its id of the payment to `urls.successUrl` as `&reference=`. |
| `confirmPayment` | `(vendorId: string, order: Order) => PaidResult \| Promise<PaidResult>` | By `confirmReturn`, with the order the shopper returned for, so the hook can refuse a payment made for another order. |
| `refundPayment` | `(order: Order, amountCents: number) => RefundResult \| Promise<RefundResult>` | By `refund`, before the refund is written. With no hook the refund is only recorded. |
| `onPlaced` | `(order: Order, context: { cartToken: string \| null }) => unknown` | Inside `placeOrder`'s transaction. A throw refuses the order and nothing is written. |
| `onPaid` | `(order: Order) => unknown` | Inside `recordPayment`'s transaction. |
| `onFulfilled` | `(fulfillment: Fulfillment, order: Order) => unknown` | Inside `fulfill`'s transaction. |
| `onRefunded` | `(refund: Refund, order: Order) => unknown` | Inside `refund`'s transaction. `refund.restocked` says whether `refund.lines` go back into stock. |
| `onCanceled` | `(order: Order) => unknown` | Inside `cancelOrder`'s transaction. |
| `onConfirmationEmail` | `(data: OrderConfirmationData) => unknown` | After `recordPayment` commits a payment, unless `notify` is false. The app sends its email template that holds `<OrderConfirmationBody>`, with the address of its confirmation page for `data.token`. With no hook no confirmation is sent. A throw leaves the order paid and becomes a note on the order's timeline. |
| `onShippedEmail` | `(data: OrderShippedData) => unknown` | After `fulfill` commits a shipment, unless `notify` is false. The app sends its email template that holds `<OrderShippedBody>`, with the address of its confirmation page for `data.token`. With no hook no shipping email is sent. A throw leaves the shipment recorded and becomes a note on the order's timeline. |

```ts
interface PaidResult { paid: boolean; vendor: string; vendorId: string; amountCents: number; feeCents: number; paidAt: Date }
interface RefundResult { vendorId: string; amountCents: number; feeRefundedCents: number }
interface PaymentUrls { successUrl: string; cancelUrl: string }
```

The app's `paymentUrls` hook writes both addresses. `successUrl` is the
app's route of the `checkout-return` page with the order's token as the
`order` query parameter, and `cancelUrl` is its route of the `checkout` page
with the token as `canceled`: the two pages' `load` functions read those
two parameters. With the store scaffold's routes they are
`${getAppUrl()}/checkout/return?order=<token>` and
`${getAppUrl()}/checkout?canceled=<token>`.

## Permissions

| `StoreOrdersAction` | Guards |
|---|---|
| `Shop` | The `checkout`, `checkout-return` and `confirmation` pages, `checkoutQuote`, `checkoutSaveDraft`, `checkoutPlace`. A signed-out shopper checks out when the app's hook returns `true` for it. |
| `ReadOwn` | The `account-orders` and `account-order` pages. |
| `Read` | The `orders`, `order` and `customers` pages. |
| `Fulfill` | `fulfillOrder`, and the Fulfill button of the `order` page. |
| `Refund` | `refundOrder`, and the Refund button of the `order` page. |
| `ManageSettings` | The `shipping-rates` and `tax-rates` pages, `updateShippingRate`, `deleteShippingRate`, `updateTaxRate`, `deleteTaxRate`. |

## Exports

All carry the `@server` build tag and are exported from
`@elements/store-orders`. None calls `authorize`: the `@rpc` functions of the
pages do.

| Function | What it does |
|---|---|
| `quote(input: QuoteInput): Quote` | Prices lines for a country and region: the shipping rates that apply, the shipping line, each tax line and the total. |
| `placeOrder(input: PlaceOrderInput): Order` | Writes the order and the `placed` event and calls `onPlaced`, in one transaction. `at` dates a historical order. `cartToken` is stored on the order. |
| `placeCartOrder(input: PlaceOrderInput): Order` | The order a checkout continues to payment with. When the cart of `cartToken` has an order waiting for payment that is the same buyer, address, lines, shipping rate and total, it returns that order and writes nothing. When one of those five differs, it cancels the waiting order and places a new one in one transaction. A cart has one waiting order at most, so its stock is held once. |
| `pendingOrderOfCart(cartToken: string): Order \| null` | The newest order of a cart that is neither paid nor canceled. |
| `beginPayment(orderId: string): { url: string }` | Calls `startPayment` and returns the payment page's address. |
| `confirmReturn(token: string, vendorId: string): Order` | Calls `confirmPayment`, and `recordPayment` when the hook says the payment was made. |
| `saveCheckoutDraft(cartToken: string, fields: CheckoutFields): void` | Writes the checkout draft of a cart, or changes the one it has. Each field is stored as typed, so half an email address is saved. An empty `cartToken` saves nothing. |
| `findCheckoutDraft(cartToken: string): CheckoutDraft \| null` | The checkout draft of a cart: the nine fields of the form, empty where nothing was typed, and `updatedAt`. |
| `removeCheckoutDraft(cartToken: string): void` | Deletes the checkout draft of a cart. |
| `recordPayment(orderId: string, paid: PaidResult, at?: Date, opts?: { notify?: boolean }): Order` | Marks the order paid, adds the event, deletes the checkout draft of the order's cart and calls `onPaid` in one transaction, then calls `onConfirmationEmail`. The same `vendorId` a second time changes nothing. An amount that is not the order's total is refused. `notify: false` sends no email. |
| `cancelOrder(orderId: string, at?: Date): Order` | Cancels an unpaid order and calls `onCanceled`. |
| `fulfill(orderId: string, input: FulfillInput): Fulfillment` | Records a shipment and calls `onFulfilled`, then calls `onShippedEmail`. With no `lines` it ships every unit left. `shippedAt` dates it, and `notify: false` sends no email. |
| `refund(orderId: string, input: RefundInput): Refund` | Refunds lines or an amount: checks what is left of the payment, calls `refundPayment`, writes the refund and calls `onRefunded`. `at` dates it. |
| `findOrder(id: string): Order` | The order with an id. |
| `findOrderByNumber(number: number): Order` | The order with a number. |
| `findOrderByToken(token: string): Order` | The order with a confirmation token. |
| `listOrders(filter?: OrderFilter): OrderList` | One page of orders, newest first, as `{ orders, total }`. |
| `ordersOfUser(userId: string): OrderSummary[]` | Every order of a user, newest first, with no limit. A page that lists them calls `listOrders({ userId, limit, offset })`, as `account-orders` does. |
| `customers(filter?: CustomerFilter): CustomerList` | One row for each email address, as `{ customers, total }`. |
| `orderFacts(fromDay: string, toDay: string): OrderFact[]` | A plain row for each order placed or paid in the days given. |
| `lineFacts(fromDay: string, toDay: string): LineFact[]` | A plain row for each line of an order paid in the days given. |
| `linkOrdersToUser(email: string, userId: string): number` | Gives the guest orders of an email address to a user. |
| `saveShippingRate(input: ShippingRateInput): ShippingRate` | Adds a shipping rate, or changes the one with the id. |
| `listShippingRates(): ShippingRate[]` | Every shipping rate. |
| `removeShippingRate(id: string): void` | Removes a shipping rate. |
| `saveTaxRate(input: TaxRateInput): TaxRate` | Adds a tax rate, or changes the one with the id or the same country and region. |
| `listTaxRates(): TaxRate[]` | Every tax rate. |
| `removeTaxRate(id: string): void` | Removes a tax rate. |
| `orderConfirmationData(order: Order): OrderConfirmationData` | What the confirmation email of an order says, for `<OrderConfirmationBody>`. It has the order's `token` and no address. |
| `orderShippedData(order: Order, fulfillment: Fulfillment): OrderShippedData` | What the shipping email of a shipment says, for `<OrderShippedBody>`. |
| `customerOrderOf(order: Order): CustomerOrder` | The fields of an order its customer sees. |
| `refundAmountOf(order: Order, lines: LineQuantity[]): number` | The amounts of the lines plus their tax. |
| `addressLines(address: Address): string[]` | An address on the lines a label has. The last line is the country's name, "United States"; the data keeps the code. |
| `chosenRateId(quote: Quote): string` | The shipping rate a checkout shows as chosen after a quote: the one the quote priced, or empty when no rate ships there. |
| `listQuery(filters: Record<string, string>, page?: number): string` | The link to one page of a list: a query string with each filter that is set, such as `?payment=paid&page=3`, which the browser resolves against the address the page is at. With no filter and page 1 it is `?`. |
| `counted(count: number, one: string, many: string): string` | A count with its noun, "1 order" or "8,928 orders". |
| `pageNumber(value: unknown): number` | The page a query string asks for, 1 or more. |
| `lastPage(total: number, pageSize: number): number` | The number of a list's last page, at least 1. |

An order's tax is the rate of its country plus the rate of its region, each
as its own tax line. A rate is charged on the lines and, when
`appliesToShipping` is set, on shipping. Each tax line is rounded once for the
order.

## Pages

Each page is a folder under `src/pages`. `load(req, res)` is imported from
`@elements/store-orders/pages/<folder>` and the template from
`@elements/store-orders/pages/<folder>/template`. The template takes
`data`, which is what `load` returns, and `links`, which the app's wrapper
page writes. Both are required. A page with no links type takes `data`
alone. The Route column is where the store scaffold routes the page. An app
routes each page where it wants, with the same params.

| Folder | Tag | Data type | Links type | Route | `load` reads |
|---|---|---|---|---|---|
| `orders` | `<Orders>` | `OrdersData` | `OrdersLinks` | `/b/orders` | query `q`, `payment`, `fulfillment`, `from`, `to`, `page` |
| `order` | `<Order>` | `OrderData` | `OrderLinks` | `/b/orders/:number` | `params.number` |
| `customers` | `<Customers>` | `CustomersData` | `CustomersLinks` | `/b/customers` | query `q`, `page` |
| `shipping-rates` | `<ShippingRates>` | `ShippingRatesData` | none | `/b/settings/shipping` | |
| `tax-rates` | `<TaxRates>` | `TaxRatesData` | none | `/b/settings/tax` | |
| `checkout` | `<Checkout>` | `CheckoutData` | `CheckoutLinks` | `/checkout` | query `canceled`, the `cartLines`, `cartToken`, `currentUserId` and `currentUserEmail` hooks |
| `checkout-return` | `<CheckoutReturn>` | `CheckoutReturnData` | `CheckoutReturnLinks` | `/checkout/return` | query `order` and `reference` (or `session_id`, `payment_intent`, `payment`, `ref`, `id`) |
| `confirmation` | `<Confirmation>` | `ConfirmationData` | `ConfirmationLinks` | `/order/:token` | `params.token` |
| `account-orders` | `<AccountOrders>` | `AccountOrdersData` | `AccountOrdersLinks` | `/account/orders` | query `page`, the `currentUserId` hook |
| `account-order` | `<AccountOrder>` | `AccountOrderData` | `AccountOrderLinks` | `/account/orders/:number` | `params.number`, the `currentUserId` hook |

The page's `index.ts` exports its links type and its data type:

| Links type | Members |
|---|---|
| `OrdersLinks` | `order: (number: number) => string` |
| `OrderLinks` | `orders: string`, `ordersOf: (email: string) => string` (the orders page with the email address as its `q` query parameter) |
| `CustomersLinks` | `ordersOf: (email: string) => string` |
| `CheckoutLinks` | `cart: string` |
| `CheckoutReturnLinks` | `order: (token: string) => string` (the confirmation page of the order with the token) |
| `ConfirmationLinks` | `shop: string` |
| `AccountOrdersLinks` | `order: (number: number) => string`, `shop: string` |
| `AccountOrderLinks` | `orders: string` |

A page writes no other address inside the app. A filter, a search and the
number of a page are a query string on the address the page is at
(`?payment=paid&page=2`), which the browser resolves, and a filter form has
no `action`. A shipment's tracking link is the carrier's own site. The
routes, the menu entries and the wrapper pages are under "Integration".

The three lists that grow with the store, `orders`, `customers` and
`account-orders`, read one page of rows and a count from the database. The
page number and every filter are in the address (`?q=`, `?payment=`,
`?fulfillment=`, `?from=`, `?to=`, `?page=`), so a filtered page can be
reloaded, linked and reached with the back button. `orders` shows 50 rows a
page, `customers` 50 and `account-orders` 20. A page number past the last
page shows the last page.

What a shopper enters at checkout is kept by a draft as they move between
fields, and by the order after "Continue to payment". Neither is kept by the
browser. Each time a field changes (the `change` event of an input or a
select, or a shipping rate chosen), the page calls `checkoutSaveDraft` with
every field of the form, and the cart's row in `checkoutDrafts` is written. Nothing on
the page waits for a save, and a save that fails is sent again with the next
change. A reload, or leaving and coming back before any order is placed,
starts the form with the draft, complete or not. "Continue to payment" places
the order with the cart's token. While that order waits for its payment,
`checkout` starts its form with the order's email, address and shipping
rate, whether the shopper came back by the payment page's cancel link
(`?canceled=<token>`, which also shows one line that the payment was not
completed), by the Back button, or by opening the page again. Continuing
again goes on with the same order. A draft whose `updatedAt` is later than
the waiting order's `placedAt` comes before the order, so a field changed
after coming back is kept too. The draft's shipping rate is chosen when it
still ships to the draft's country. A signed-in shopper's email is the
account's, whatever the draft holds. An app must pass the `cartToken` and
`cartLinesOfToken` hooks for this. With no draft and no waiting order, a
signed-in shopper's form starts with the address of their latest order. The
draft is deleted when the cart's order is paid. A waiting order is canceled when the shopper continues with a
changed address, rate or cart, when its payment cannot be started, and by
`cancelOrder`.

`checkout-return` redirects nowhere. Its `load` records the payment and
returns `confirmed`, `message` and the order's `token`, and the app's route
redirects to its own confirmation page when `confirmed` is true, as
"Integration" shows. When the payment cannot be confirmed, the template
says so and links to `links.order(data.token)`. `account-order` answers not found for an order of another user.
The customer pages receive a `CustomerOrder`, which has no payment vendor id,
no processing fee and no timeline.

## Templates

| Import | Tag | Attributes |
|---|---|---|
| `@elements/store-orders/templates/order-status` | `<PaymentBadge>` | `status: PaymentStatus`, `canceled?: boolean` |
| `@elements/store-orders/templates/order-status` | `<FulfillmentBadge>` | `status: FulfillmentStatus` |
| `@elements/store-orders/templates/order-totals` | `<OrderTotals>` | `subtotalCents`, `shippingCents`, `shippingName`, `taxLines`, `totalCents`, `currency`, `refundedCents?` |
| `@elements/store-orders/templates/order-receipt` | `<OrderReceipt>` | `order: CustomerOrder` |

## Emails

The package writes the body of each email and the app sends it. A body is a
template with no `<html>`, imported from
`@elements/store-orders/emails/<folder>/template`. It takes two required
attributes: `data`, which the hook is given and which the data function
returns, and `orderUrl`, the absolute URL of the order's confirmation page.
The app builds `orderUrl` from `getAppUrl()`, its route of the confirmation
page and `data.token`, as the `configure` call under "Integration" shows.

| Folder | Tag | Data | Data function | Hook |
|---|---|---|---|---|
| `order-confirmation` | `<OrderConfirmationBody>` | `OrderConfirmationData` | `orderConfirmationData(order)` | `onConfirmationEmail` |
| `order-shipped` | `<OrderShippedBody>` | `OrderShippedData` | `orderShippedData(order, fulfillment)` | `onShippedEmail` |

Both data types have `to`, `subject`, `orderId`, `userId`, `storeName`,
`number`, `token` (the order's token, which the confirmation page's `load`
reads from `params.token`) and `supportEmail`.
`OrderConfirmationData` adds `currency`, `lines`, `totals` and `shipTo`.
`OrderShippedData` adds `fulfillmentId`, `carrier`, `lines`,
`trackingNumber` and `trackingUrl`. The two buttons have the class `button`,
which the app's email stylesheet styles. "Integration" shows the app's
`@email` template around a body and the two hooks that send it.

The hook runs in the request that recorded the payment or the shipment. An
app that wants the email retried schedules a job in the hook and sends from
the job.
