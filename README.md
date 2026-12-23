# @elements/store-orders

Orders for a store: the checkout, the order a customer places, its payment,
its shipments, its refunds, and the merchant pages that manage them. An order
is a document. Its lines, addresses, shipping line and tax lines are copied
when it is placed, so it reads the same after the catalog, the rates or the
customer's address change.

The package does not take payments. The app supplies three hooks,
`startPayment`, `confirmPayment` and `refundPayment`, which call the payment
vendor. The package imports only `@elements/app` and `@elements/ui`.

## Install

```bash Terminal
elements install @elements/store-orders
```

```ts setup/packages.ts
import config from "#config";
import * as storeOrders from "@elements/store-orders";
import { StoreOrdersAction } from "@elements/store-orders";

storeOrders.configure(config.storeOrders, {
  authorize: (action) => {
    switch (action) {
      case StoreOrdersAction.Shop:
        return true;

      case StoreOrdersAction.ReadOwn:
        return session.isLoggedIn();

      default:
        return hasRole("staff");
    }
  },
  currentUserId: () => (session.isLoggedIn() ? session.userId() : null),
  currentUserEmail: () => currentUser()?.email ?? null,
  cartLines: (req) => linesOfCart(cart.tokenOf(req)),
  cartLinesOfToken: (token) => linesOfCart(token),
  cartToken: (req) => cart.tokenOf(req),
  startPayment: (order, urls) => payments.start(order, urls),
  confirmPayment: (vendorId, order) => payments.confirm(vendorId, order),
  refundPayment: (order, amountCents) => payments.refund(order, amountCents),
  onPlaced: (order) => inventory.reserve(order.id, order.lines),
  onPaid: (order) => inventory.commit(order.id),
  onCanceled: (order) => inventory.release(order.id),
  onRefunded: (refund) => restock(refund),
  onConfirmationEmail: (data) => {
    email({
      to: data.to,
      subject: data.subject,
      body: new OrderConfirmationEmail({ data }),
    });
  },
  onShippedEmail: (data) => {
    email({ to: data.to, subject: data.subject, body: new OrderShippedEmail({ data }) });
  },
});
```

`hasRole`, `currentUser`, `linesOfCart`, `payments` and `restock` are the
app's own functions. `OrderConfirmationEmail` and `OrderShippedEmail` are the
app's own email templates, shown under Emails below.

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

## Options

`configure(opts?: StoreOrdersOptions, hooks?: StoreOrdersHooks): void`

| Option | Default | Meaning |
|---|---|---|
| `path` | `"/orders"` | Where the app routes the merchant pages. An order is at `${path}/:number`. |
| `checkoutPath` | `"/checkout"` | The checkout page. A payment returns to `${checkoutPath}/return`. |
| `accountPath` | `"/account/orders"` | The signed-in customer's orders. One order is at `${accountPath}/:number`. |
| `confirmationPath` | `"/order"` | The confirmation page of an order is `${confirmationPath}/:token`. |
| `cartPath` | `"/cart"` | The link an empty checkout shows. |
| `shopPath` | `""` | The link "Continue shopping" follows. Empty is `/`. |
| `appUrl` | `""` | The app's address with no slash at its end. Links in emails and the payment return addresses start with it. |
| `currency` | `"USD"` | The currency of every order. |
| `storeName` | `"Store"` | The store's name in emails. |
| `supportEmail` | `""` | The address a customer writes to. Empty names none. |

`path` and `confirmationPath` are different paths, because an order's page
for the merchant is `${path}/:number` and its confirmation page is
`${confirmationPath}/:token`.

## Hooks

Every hook may return a promise, and the package waits for each one. Each
hook is called by one function of `src/configure.ts` with an async twin, such
as `authorize` and `authorizeAsync`, or `reportPaid` and `reportPaidAsync`.
The first carries the `@redirect` build tag that names the second, so the
build awaits every call up to the route, and the package's code is written
without `await`. Each `on` hook is called inside the transaction of the
function that reports it, so a throw from the hook undoes the package's
write too.

`authorize` must return `true` to allow an action:

```ts setup/packages.ts
authorize: (action) => {
  if (action === StoreOrdersAction.Shop) {
    return true;
  }

  return hasRole("staff");
},
```

| Hook | Type | Called |
|---|---|---|
| `authorize` | `(action: StoreOrdersAction) => boolean \| Promise<boolean>` | First, by every page's `load` and every `@rpc` function. It must return `true` to allow the action. `false`, no return value, any other value and no hook all refuse with `ForbiddenError`. An error the hook throws passes through unchanged. |
| `currentUserId` | `() => string \| null \| Promise<string \| null>` | For the user of a new order, and for who recorded a shipment, a refund or a cancel. |
| `currentUserEmail` | `() => string \| null \| Promise<string \| null>` | By the checkout, which places a signed-in shopper's order under this address and shows it read-only. |
| `cartLines` | `(req: Request) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `load`. |
| `cartLinesOfToken` | `(token: string \| null) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `@rpc` functions, which have no request to read a cookie from. |
| `cartToken` | `(req: Request) => string \| null \| Promise<string \| null>` | By the checkout page's `load`, for `data.cartToken`. An app with no such hook sets `data.cartToken` after `load` returns. |
| `startPayment` | `(order: Order, urls: PaymentUrls) => { url: string } \| Promise<{ url: string }>` | By `beginPayment`. It returns the payment page's address, and has the vendor add its id of the payment to `urls.successUrl` as `&reference=`. |
| `confirmPayment` | `(vendorId: string, order: Order) => PaidResult \| Promise<PaidResult>` | By `confirmReturn`, with the order the shopper returned for, so the hook can refuse a payment made for another order. |
| `refundPayment` | `(order: Order, amountCents: number) => RefundResult \| Promise<RefundResult>` | By `refund`, before the refund is written. With no hook the refund is only recorded. |
| `onPlaced` | `(order: Order, context: { cartToken: string \| null }) => unknown` | Inside `placeOrder`'s transaction. A throw refuses the order and nothing is written. |
| `onPaid` | `(order: Order) => unknown` | Inside `recordPayment`'s transaction. |
| `onFulfilled` | `(fulfillment: Fulfillment, order: Order) => unknown` | Inside `fulfill`'s transaction. |
| `onRefunded` | `(refund: Refund, order: Order) => unknown` | Inside `refund`'s transaction. `refund.restocked` says whether `refund.lines` go back into stock. |
| `onCanceled` | `(order: Order) => unknown` | Inside `cancelOrder`'s transaction. |
| `onConfirmationEmail` | `(data: OrderConfirmationData) => unknown` | After `recordPayment` commits a payment, unless `notify` is false. The app sends its email template that holds `<OrderConfirmationBody>`. With no hook no confirmation is sent. A throw leaves the order paid and becomes a note on the order's timeline. |
| `onShippedEmail` | `(data: OrderShippedData) => unknown` | After `fulfill` commits a shipment, unless `notify` is false. The app sends its email template that holds `<OrderShippedBody>`. With no hook no shipping email is sent. A throw leaves the shipment recorded and becomes a note on the order's timeline. |

```ts
interface PaidResult { paid: boolean; vendor: string; vendorId: string; amountCents: number; feeCents: number; paidAt: Date }
interface RefundResult { vendorId: string; amountCents: number; feeRefundedCents: number }
interface PaymentUrls { successUrl: string; cancelUrl: string }
```

`successUrl` is `${appUrl}${checkoutPath}/return?order=<token>` and
`cancelUrl` is `${appUrl}${checkoutPath}?canceled=<token>`.

## Functions

All carry the `@server` build tag and are exported from
`@elements/store-orders`. None calls `authorize`: the `@rpc` functions of the
pages do.

| Function | What it does |
|---|---|
| `quote(input: QuoteInput): Quote` | Prices lines for a country and region: the shipping rates that apply, the shipping line, each tax line and the total. |
| `placeOrder(input: PlaceOrderInput): Order` | Writes the order and the `placed` event and calls `onPlaced`, in one transaction. `at` dates a historical order. `cartToken` is stored on the order. |
| `placeCartOrder(input: PlaceOrderInput): Order` | The order a checkout continues to payment with. When the cart of `cartToken` has an order waiting for payment that is the same buyer, address, lines, shipping rate and total, it returns that order and writes nothing. When something changed, it cancels the waiting order and places a new one in one transaction. A cart has one waiting order at most, so its stock is held once. |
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
| `paymentUrls(order: Order): PaymentUrls` | The two addresses `startPayment` is given. |
| `orderConfirmationData(order: Order): OrderConfirmationData` | What the confirmation email of an order says, for `<OrderConfirmationBody>`. |
| `orderShippedData(order: Order, fulfillment: Fulfillment): OrderShippedData` | What the shipping email of a shipment says, for `<OrderShippedBody>`. |
| `customerOrderOf(order: Order): CustomerOrder` | The fields of an order its customer sees. |
| `refundAmountOf(order: Order, lines: LineQuantity[]): number` | The amounts of the lines plus their tax. |
| `addressLines(address: Address): string[]` | An address on the lines a label has. The last line is the country's name, "United States"; the data keeps the code. |
| `chosenRateId(quote: Quote): string` | The shipping rate a checkout shows as chosen after a quote: the one the quote priced, or empty when no rate ships there. |
| `listUrl(path: string, filters: Record<string, string>, page?: number): string` | The address of one page of a list, with each filter that is set. |
| `counted(count: number, one: string, many: string): string` | A count with its noun, "1 order" or "8,928 orders". |
| `pageNumber(value: unknown): number` | The page a query string asks for, 1 or more. |
| `lastPage(total: number, pageSize: number): number` | The number of a list's last page, at least 1. |

An order's tax is the rate of its country plus the rate of its region, each
as its own tax line. A rate is charged on the lines and, when
`appliesToShipping` is set, on shipping. Each tax line is rounded once for the
order.

## Actions

| `StoreOrdersAction` | Guards |
|---|---|
| `Shop` | The `checkout`, `checkout-return` and `confirmation` pages, `checkoutQuote`, `checkoutSaveDraft`, `checkoutPlace`. A signed-out shopper checks out when the app's hook returns `true` for it. |
| `ReadOwn` | The `account-orders` and `account-order` pages. |
| `Read` | The `orders`, `order` and `customers` pages. |
| `Fulfill` | `fulfillOrder`, and the Fulfill button of the `order` page. |
| `Refund` | `refundOrder`, and the Refund button of the `order` page. |
| `ManageSettings` | The `shipping-rates` and `tax-rates` pages, `updateShippingRate`, `deleteShippingRate`, `updateTaxRate`, `deleteTaxRate`. |

## Pages

Each page is a folder under `src/pages`. `load(req, res)` is imported from
`@elements/store-orders/pages/<folder>` and the template from
`@elements/store-orders/pages/<folder>/template`. The template takes one
attribute, `data`.

| Folder | Tag | Data type | Route | `load` reads | Menu label, icon |
|---|---|---|---|---|---|
| `orders` | `<Orders>` | `OrdersData` | `/orders` | query `q`, `payment`, `fulfillment`, `from`, `to`, `page` | Orders, `inbox` |
| `order` | `<Order>` | `OrderData` | `/orders/:number` | `params.number` | |
| `customers` | `<Customers>` | `CustomersData` | `/orders/customers` | query `q`, `page`, and the request's path | Customers, `user` |
| `shipping-rates` | `<ShippingRates>` | `ShippingRatesData` | `/settings/shipping` | | Shipping, `globe` |
| `tax-rates` | `<TaxRates>` | `TaxRatesData` | `/settings/taxes` | | Taxes, `hash` |
| `checkout` | `<Checkout>` | `CheckoutData` | `/checkout` | query `canceled`, the `cartLines`, `cartToken`, `currentUserId` and `currentUserEmail` hooks | |
| `checkout-return` | `<CheckoutReturn>` | `CheckoutReturnData` | `/checkout/return` | query `order` and `reference` (or `session_id`, `payment_intent`, `payment`, `ref`, `id`) | |
| `confirmation` | `<Confirmation>` | `ConfirmationData` | `/order/:token` | `params.token` | |
| `account-orders` | `<AccountOrders>` | `AccountOrdersData` | `/account/orders` | query `page`, the `currentUserId` hook | Orders, `list` |
| `account-order` | `<AccountOrder>` | `AccountOrderData` | `/account/orders/:number` | `params.number`, the `currentUserId` hook | |

Route `/orders/customers` before `/orders/:number`. Each icon is a name
`<Icon>` of `@elements/ui` has.

The three lists that grow with the store, `orders`, `customers` and
`account-orders`, read one page of rows and a count from the database. The
page number and every filter are in the address (`?q=`, `?payment=`,
`?fulfillment=`, `?from=`, `?to=`, `?page=`), so a filtered page can be
reloaded, linked and reached with the back button. `orders` shows 50 rows a
page, `customers` 50 and `account-orders` 20. A page number past the last
page shows the last page. The `customers` page may be
routed at any path: its search and its page links use the path of the
request.

What a shopper enters at checkout is kept by a draft as they move between
fields, and by the order after "Continue to payment". Neither is kept by the
browser. Each time a field changes (the `change` event of an input or a
select, or a shipping rate chosen), the page calls `checkoutSaveDraft` with
the whole form, and the cart's row in `checkoutDrafts` is written. Nothing on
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

`checkout-return` redirects to the confirmation page after it records the
payment. `account-order` answers not found for an order of another user.
The customer pages receive a `CustomerOrder`, which has no payment vendor id,
no processing fee and no timeline.

```ts app/pages/orders/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/orders";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({
    data: load(req, res),
  });
}
```

```ehtml app/pages/orders/template.ehtml
import type { OrdersData } from "@elements/store-orders/pages/orders";
import { Orders } from "@elements/store-orders/pages/orders/template";
import { SiteLayout } from "#app/shared/templates/site-layout";

<html lang="en" (data: OrdersData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <SiteLayout>
      <Orders {data} />
    </SiteLayout>
  </body>
</html>
```

## Emails

The package writes the body of each email and the app sends it. A body is a
template with no `<html>`, imported from
`@elements/store-orders/emails/<folder>/template`. It takes one attribute,
`data`, which the hook is given and which the data function returns.

| Folder | Tag | Data | Data function | Hook |
|---|---|---|---|---|
| `order-confirmation` | `<OrderConfirmationBody>` | `OrderConfirmationData` | `orderConfirmationData(order)` | `onConfirmationEmail` |
| `order-shipped` | `<OrderShippedBody>` | `OrderShippedData` | `orderShippedData(order, fulfillment)` | `onShippedEmail` |

Both data types have `to`, `subject`, `orderId`, `userId`, `storeName`,
`number`, `url` (the confirmation page) and `supportEmail`.
`OrderConfirmationData` adds `currency`, `lines`, `totals` and `shipTo`.
`OrderShippedData` adds `fulfillmentId`, `carrier`, `lines`,
`trackingNumber` and `trackingUrl`. The two buttons have the class `button`,
which the app's email stylesheet styles.

```ehtml app/emails/order-confirmation/index.ehtml
import "./style.css";
import type { OrderConfirmationData } from "@elements/store-orders/models";
import { OrderConfirmationBody } from "@elements/store-orders/emails/order-confirmation/template";

/** @email */
<html (data: OrderConfirmationData)>
  <body class="email order-confirmation">
    <div class="email-wrap">
      <OrderConfirmationBody {data} />
    </div>
  </body>
</html>
```

The hook runs in the request that recorded the payment or the shipment. An
app that wants the email retried schedules a job in the hook and sends from
the job.

## Templates

| Import | Tag | Attributes |
|---|---|---|
| `@elements/store-orders/templates/order-status` | `<PaymentBadge>` | `status: PaymentStatus`, `canceled?: boolean` |
| `@elements/store-orders/templates/order-status` | `<FulfillmentBadge>` | `status: FulfillmentStatus` |
| `@elements/store-orders/templates/order-totals` | `<OrderTotals>` | `subtotalCents`, `shippingCents`, `shippingName`, `taxLines`, `totalCents`, `currency`, `refundedCents?` |
| `@elements/store-orders/templates/order-receipt` | `<OrderReceipt>` | `order: CustomerOrder` |
