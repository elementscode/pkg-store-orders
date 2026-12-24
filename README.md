# @elements/store-orders

Orders for a store: the checkout, the order a customer places, its payment,
its shipments, its refunds, shipping and tax rates, two order emails, and
the merchant's and the customer's order pages. An order copies its lines,
addresses, shipping line and tax lines when it is placed, so it reads the
same after the catalog, the rates or the customer's address change.

The package needs two things from the app: the lines of the shopper's cart
and a payment. Hooks below shows the cart hooks for `@elements/store-cart`,
and a test payment that needs no vendor and no key. With
`@elements/store-inventory` an order holds and sells stock. The package
does not need `@elements/store-catalog`: a line's title and price come from
the cart.

## Integration

### Install

```bash Terminal
elements install @elements/store-orders
```

### Config Keys

No key has to be set. Each key has a working default, listed under
Configuration.

### Setup

```ts setup/packages.ts
import * as storeOrders from "@elements/store-orders";
import { cartLines, cartLinesOfToken, cartToken } from "#app/shared/checkout-cart";
import {
  confirmPayment,
  paymentUrls,
  refundPayment,
  startPayment,
} from "#app/shared/test-payment";

storeOrders.configure({}, {
  authorize: () => true,
  cartLines,
  cartToken,
  cartLinesOfToken,
  paymentUrls,
  startPayment,
  confirmPayment,
  refundPayment,
});
```

`authorize` returns `true` to allow an action, and `() => true` allows every
visitor. An app with sign-in keeps `StoreOrdersAction.Shop` open to
signed-out shoppers and checks the other actions:
`(action) => action === StoreOrdersAction.Shop || session.isLoggedIn()`,
with `session` of `@elements/app`. The two imported files are under Hooks.

### Routes

These four pages work by themselves: `checkout`, `checkout-return`, which
the payment sends the shopper back to, `confirmation`, and the merchant's
`shipping-rates`. An
order needs a shipping rate, so add a rate on the `shipping-rates` page
before the first checkout.

```ts index.ts
import checkout from "#app/pages/checkout";
import checkoutReturn from "#app/pages/checkout-return";
import confirmation from "#app/pages/confirmation";
import shippingRates from "#app/pages/shipping-rates";

app.route("/checkout", checkout);
app.route("/checkout/return", checkoutReturn);
app.route("/order/:token", confirmation);
app.route("/b/shipping", shippingRates);
```

```ts app/pages/checkout/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/checkout";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/checkout/template.ehtml
import "#app/shared/styles/page.css";
import type { CheckoutData } from "@elements/store-orders/pages/checkout";
import { Checkout } from "@elements/store-orders/pages/checkout/template";

<html lang="en" (data: CheckoutData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <Checkout {data} links={{ cart: null }} />
  </body>
</html>
```

`cart` is the path of the app's cart page, `"/cart"` with
`@elements/store-cart`. The `load` of `checkout-return` records the payment
and redirects nowhere. The app's route redirects to its own confirmation
page when `data.confirmed` is true:

```ts app/pages/checkout-return/index.ts
import { Request, Response, redirect } from "@elements/app";
import load from "@elements/store-orders/pages/checkout-return";
import html from "./template";

export default function route(req: Request, res: Response) {
  const data = load(req, res);

  if (!data.confirmed) {
    return new html({ data });
  }

  redirect(`/order/${data.token}`);
}
```

```ehtml app/pages/checkout-return/template.ehtml
import "#app/shared/styles/page.css";
import type { CheckoutReturnData } from "@elements/store-orders/pages/checkout-return";
import { CheckoutReturn } from "@elements/store-orders/pages/checkout-return/template";

<html lang="en" (data: CheckoutReturnData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <CheckoutReturn {data} links={{ order: (token) => `/order/${token}` }} />
  </body>
</html>
```

```ts app/pages/confirmation/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/confirmation";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/confirmation/template.ehtml
import "#app/shared/styles/page.css";
import type { ConfirmationData } from "@elements/store-orders/pages/confirmation";
import { Confirmation } from "@elements/store-orders/pages/confirmation/template";

<html lang="en" (data: ConfirmationData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <Confirmation {data} links={{ shop: null }} />
  </body>
</html>
```

```ts app/pages/shipping-rates/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/store-orders/pages/shipping-rates";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/shipping-rates/template.ehtml
import "#app/shared/styles/page.css";
import type { ShippingRatesData } from "@elements/store-orders/pages/shipping-rates";
import { ShippingRates } from "@elements/store-orders/pages/shipping-rates/template";

<html lang="en" (data: ShippingRatesData)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <ShippingRates {data} />
  </body>
</html>
```

The other six pages have the same two files. None replaces a `null` above:
`shop` is the path of the app's own shop page.

| Page | Route line | `links` |
|---|---|---|
| `orders` | `app.route("/b/orders", orders);` | `order` |
| `order` | `app.route("/b/orders/:number", order);` | `orders`, `ordersOf` |
| `customers` | `app.route("/b/customers", customers);` | `ordersOf` |
| `tax-rates` | `app.route("/b/tax", taxRates);` | none |
| `account-orders` | `app.route("/account/orders", accountOrders);` | `order`, `shop` |
| `account-order` | `app.route("/account/orders/:number", accountOrder);` | `orders` |

### Menu

| Path | Label | Icon |
|---|---|---|
| `/b/shipping` | Shipping Rates | `globe` |

The `checkout`, `checkout-return` and `confirmation` pages have no entry:
the cart's Checkout button links to `/checkout`.

### Hooks

**Payment, through `paymentUrls`, `startPayment`, `confirmPayment` and
`refundPayment`.** The package has no payment page. `paymentUrls` returns
the two absolute URLs the payment vendor sends the shopper back to, `startPayment`
returns the address of the payment page, `confirmPayment` says whether the
payment was made, and `refundPayment` refunds an amount. This test payment
pays every order the moment it is placed, with no vendor and no key:

```ts app/shared/test-payment.ts
import { getAppUrl } from "@elements/app";
import type { Order, PaidResult, PaymentUrls, RefundResult } from "@elements/store-orders/models";

export function paymentUrls(order: Order): PaymentUrls {
  return {
    successUrl: `${getAppUrl()}/checkout/return?order=${order.token}`,
    cancelUrl: `${getAppUrl()}/checkout?canceled=${order.token}`,
  };
}

export function startPayment(order: Order, urls: PaymentUrls): { url: string } {
  return { url: `${urls.successUrl}&reference=test-${order.id}` };
}

export function confirmPayment(reference: string, order: Order): PaidResult {
  return {
    paid: reference === `test-${order.id}`,
    vendor: "test",
    vendorId: reference,
    amountCents: order.totalCents,
    feeCents: 0,
    paidAt: new Date(),
  };
}

export function refundPayment(order: Order, amountCents: number): RefundResult {
  return { vendorId: `test-refund-${crypto.randomUUID()}`, amountCents, feeRefundedCents: 0 };
}
```

The store scaffold has the same four hooks for Stripe Checkout, with a
webhook: `app/shared/payment.ts` of the store scaffold.

**`@elements/store-cart`, through `cartLines`, `cartToken` and
`cartLinesOfToken`.** The checkout page's `load` calls `cartLines` and
`cartToken`, and its `@rpc` functions call `cartLinesOfToken`. With
`@elements/store-cart` each of the three reads the shopper's cart:

```ts app/shared/checkout-cart.ts
import type { Request } from "@elements/app";
import * as storeCart from "@elements/store-cart";
import type { Cart } from "@elements/store-cart/models";
import type { OrderLineInput } from "@elements/store-orders/models";

/* The lines of a cart as an order copies them. A sold out line has a quantity of 0 and is left out. */
function orderLinesOf(cart: Cart): OrderLineInput[] {
  return cart.lines
    .filter((line) => line.quantity > 0)
    .map((line) => {
      return {
        variantId: line.variantId,
        title: line.title,
        variantTitle: line.variantTitle,
        sku: line.sku,
        unitPriceCents: line.unitPriceCents,
        quantity: line.quantity,
      };
    });
}

export function cartLines(req: Request): OrderLineInput[] {
  return orderLinesOf(storeCart.cartOf(req));
}

export function cartToken(req: Request): string | null {
  return storeCart.tokenOf(req);
}

export function cartLinesOfToken(token: string | null): OrderLineInput[] {
  return orderLinesOf(storeCart.readCart(token));
}
```

An app with another cart returns the same six fields of each of its cart
lines, and a token that names the cart, from the three functions. With
`@elements/store-cart`, this route replaces the one under Routes. It marks
the cart of a paid order ordered, so the shopper's next add starts a new
cart:

```ts app/pages/checkout-return/index.ts
import { Request, Response, redirect } from "@elements/app";
import * as storeCart from "@elements/store-cart";
import * as storeOrders from "@elements/store-orders";
import load from "@elements/store-orders/pages/checkout-return";
import html from "./template";

export default function route(req: Request, res: Response) {
  const cart = storeCart.cartOf(req);
  const waiting = cart.token === null ? null : storeOrders.pendingOrderOfCart(cart.token);
  const data = load(req, res);

  if (!data.confirmed) {
    return new html({ data });
  }

  if (cart.id !== null && waiting?.token === data.token) {
    storeCart.markOrdered(cart.id);
  }

  redirect(`/order/${data.token}`);
}
```

**`@elements/store-inventory`, through `onPlaced`, `onPaid` and
`onCanceled`.** The README of `@elements/store-inventory` has the three
functions. With no inventory package, leave the three hooks out: an order
holds no stock.

**Email, through `onConfirmationEmail` and `onShippedEmail`.** The package
sends no email. With neither hook a paid order and a shipment send nothing.
The Hooks section has the hook, which needs no email package.

`elements scaffold show store` describes the store scaffold, which uses this
package in `setup/packages.ts` and `app/pages/checkout/form`.

## Exports

Server functions of `@elements/store-orders`. None calls `authorize`: the
`@rpc` functions of the pages do. An order's id is a UUID.

| Function | What it does |
|---|---|
| `quote(input: QuoteInput): Quote` | Prices lines for a country and region: the shipping rates that apply, the shipping line, each tax line and the total. Shipping and tax come only from the rows of the `shipping-rates` and `tax-rates` pages: the package asks no carrier and no tax service. |
| `placeOrder(input: PlaceOrderInput): Order` | Writes the order and the `placed` event and calls `onPlaced`, in one transaction. `shippingRateId` names a rate that ships to the address. `at` dates a historical order. It copies each line's title and price as given and checks no price and no stock. It takes no payment, and it holds stock only when the app's `onPlaced` does. |
| `placeCartOrder(input: PlaceOrderInput): Order` | The order a checkout continues to payment with. When the cart of `cartToken` has an order waiting for payment with the same buyer, address, lines, shipping rate and total, it returns that order and writes nothing. When one of those five differs, it cancels the waiting order and places a new one. |
| `pendingOrderOfCart(cartToken: string): Order \| null` | The newest order of a cart that is neither paid nor canceled. |
| `beginPayment(orderId: string): { url: string }` | Calls `paymentUrls` and `startPayment` and returns the payment page's address. It throws unless the app passed both hooks: the package has no payment page and charges no card. |
| `confirmReturn(token: string, vendorId: string): Order` | Calls `confirmPayment`, and `recordPayment` when the hook says the payment was made. |
| `recordPayment(orderId: string, paid: PaidResult, at?: Date, opts?: { notify?: boolean }): Order` | Records a payment the app reports, and moves no money. It marks the order paid, adds the event, deletes the checkout draft of the order's cart and calls `onPaid` in one transaction, then calls `onConfirmationEmail`. An amount that is not the order's total is refused. `notify: false` sends no email. |
| `cancelOrder(orderId: string, at?: Date): Order` | Cancels an unpaid order and calls `onCanceled`. A paid order is refused. The checkout cancels a waiting order it replaces. No job cancels an order whose payment never arrives: the app calls `cancelOrder`. |
| `fulfill(orderId: string, input: FulfillInput): Fulfillment` | Records a shipment and calls `onFulfilled`, then calls `onShippedEmail`. With no `lines` it ships every unit left. It buys no label and tells no carrier. |
| `refund(orderId: string, input: RefundInput): Refund` | Refunds lines or an amount: checks what is left of the payment, calls `refundPayment`, writes the refund and calls `onRefunded`. Money goes back only in the app's `refundPayment`, and units go back into stock only in its `onRefunded`. |
| `findOrder(id)`, `findOrderByNumber(number)`, `findOrderByToken(token)` | One order, or `NotFoundError`. |
| `listOrders(filter?: OrderFilter): OrderList` | One page of orders, newest first, as `{ orders, total }`. |
| `ordersOfUser(userId: string): OrderSummary[]` | Every order of a user, newest first. |
| `customers(filter?: CustomerFilter): CustomerList` | One row for each email address, as `{ customers, total }`. |
| `orderFacts(fromDay, toDay): OrderFact[]`, `lineFacts(fromDay, toDay): LineFact[]` | A plain row for each order placed or paid, and for each line of an order paid, in the days given. A day is a calendar day on the app server's clock. An order's row has `firstPaidOn`, the day of the first paid order of its email, which can be before the days given: a metrics hook maps it to the day a customer first ordered. |
| `linkOrdersToUser(email: string, userId: string): number` | Gives the guest orders of an email address to a user. The package does not call it: the app calls it after a shopper signs up. |
| `saveShippingRate(input: ShippingRateInput): ShippingRate`, `listShippingRates()`, `removeShippingRate(id)` | Adds or changes a shipping rate, lists every rate, removes one. |
| `saveTaxRate(input: TaxRateInput): TaxRate`, `listTaxRates()`, `removeTaxRate(id)` | Adds or changes a tax rate, lists every rate, removes one. |
| `saveCheckoutDraft(cartToken, fields)`, `findCheckoutDraft(cartToken)`, `removeCheckoutDraft(cartToken)` | The checkout form of a cart as its shopper left it, before an order is placed. |
| `orderConfirmationData(order): OrderConfirmationData`, `orderShippedData(order, fulfillment): OrderShippedData` | What each email says, for its body template. |

An order's tax is the rate of its country plus the rate of its region, each
as its own tax line. A rate is charged on the lines and, when
`appliesToShipping` is set, on shipping.

`@elements/store-orders/models` exports the types, the enums and the
functions `customerOrderOf`, `refundAmountOf`, `addressLines`,
`chosenRateId`, `listQuery`, `counted`, `pageNumber` and `lastPage`. The
functions above take these inputs, and they and the hooks pass these rows:

```ts
interface Address { name: string; line1: string; line2?: string | null; city: string; region: string | null; postalCode: string; country: string }
interface QuoteInput { lines: { unitPriceCents: number; quantity: number }[]; country: string; region: string | null; shippingRateId?: string | null }
interface OrderLineInput { variantId: string; title: string; variantTitle: string; sku: string; unitPriceCents: number; quantity: number }
interface PlaceOrderInput { userId: string | null; email: string; shipping: Address; billing?: Address | null; shippingRateId: string; lines: OrderLineInput[]; at?: Date; cartToken?: string | null }
interface LineQuantity { lineId: string; quantity: number }
interface FulfillInput { lines?: LineQuantity[]; carrier: Carrier; trackingNumber?: string | null; shippedAt?: Date; notify?: boolean }
interface RefundInput { lines?: LineQuantity[]; amountCents?: number; reason: string; restock: boolean; at?: Date }
interface ShippingRateInput { id?: string; name: string; countries?: string[]; minOrderCents?: number; maxOrderCents?: number | null; priceCents: number; position?: number; active?: boolean }
interface TaxRateInput { id?: string; country: string; region?: string | null; name: string; rateBasisPoints: number; appliesToShipping?: boolean }
interface OrderFilter { payment?: PaymentStatus; fulfillment?: FulfillmentStatus; query?: string; userId?: string; email?: string; fromDay?: string; toDay?: string; limit?: number; offset?: number }
interface CustomerFilter { query?: string; limit?: number; offset?: number }

interface Order {
  id: string; number: number; token: string; userId: string | null; email: string; customerName: string;
  currency: string; placedAt: Date; paidAt: Date | null; canceledAt: Date | null; units: number;
  subtotalCents: number; shippingCents: number; taxCents: number; totalCents: number; refundedCents: number;
  paymentStatus: PaymentStatus; fulfillmentStatus: FulfillmentStatus; shippingRateName: string;
  paidCents: number | null; processorFeeCents: number | null; vendor: string | null; vendorId: string | null;
  shipping: Address; billing: Address | null; lines: OrderLine[]; taxLines: TaxLine[];
  fulfillments: Fulfillment[]; refunds: Refund[]; events: OrderEvent[];
}
interface OrderLine extends OrderLineInput { id: string; position: number; amountCents: number; fulfilledQuantity: number; refundedQuantity: number; openQuantity: number }
interface Fulfillment { id: string; orderId: string; carrier: Carrier; trackingNumber: string | null; trackingUrl: string | null; shippedAt: Date; lines: LineQuantity[] }
interface Refund { id: string; orderId: string; amountCents: number; reason: string | null; vendorId: string | null; feeRefundedCents: number; refundedAt: Date; restocked: boolean; lines: LineQuantity[] }
```

A day is written `"2026-12-01"`. A country is two capital letters and a
region is a state or province code. With no `lines` and no `amountCents` a
refund is everything left of the payment, and with `lines` alone it is the
lines' amounts plus their tax.

## Hooks

Every hook may return a promise, and the package waits for it. `onPlaced`,
`onPaid`, `onFulfilled`, `onRefunded` and `onCanceled` are each called
inside the transaction of the function the table names, so a throw from the
hook undoes that function's writes too. The two email hooks are called after
the transaction commits.

| Hook | Type | Called |
|---|---|---|
| `authorize` | `(action: StoreOrdersAction) => boolean \| Promise<boolean>` | First, by every page's `load` and every `@rpc` function. Only `true` allows. No hook and any other answer refuse with `ForbiddenError`. An error the hook throws is thrown on unchanged. |
| `currentUserId` | `() => string \| null \| Promise<string \| null>` | For the user of a new order, for who recorded a shipment, a refund or a cancel, and by the two account pages, which throw `AuthError` when it answers null. |
| `currentUserEmail` | `() => string \| null \| Promise<string \| null>` | By the checkout, which places a signed-in shopper's order under this address and shows it read-only. |
| `cartLines` | `(req: Request) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `load`. |
| `cartLinesOfToken` | `(token: string \| null) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `@rpc` functions, which have no request to read a cookie from. |
| `cartToken` | `(req: Request) => string \| null \| Promise<string \| null>` | By the checkout page's `load`, for `data.cartToken`. |
| `paymentUrls` | `(order: Order) => PaymentUrls \| Promise<PaymentUrls>` | By `beginPayment`. `successUrl` is the app's route of the `checkout-return` page with `?order=<token>`, and `cancelUrl` is its route of the `checkout` page with `?canceled=<token>`. |
| `startPayment` | `(order: Order, urls: PaymentUrls) => { url: string } \| Promise<{ url: string }>` | By `beginPayment`, with what `paymentUrls` returned. It returns the payment page's address, and has the vendor add its id of the payment to `urls.successUrl` as `&reference=`. |
| `confirmPayment` | `(vendorId: string, order: Order) => PaidResult \| Promise<PaidResult>` | By `confirmReturn`, with the order the shopper returned for, so the hook can refuse a payment made for another order. |
| `refundPayment` | `(order: Order, amountCents: number) => RefundResult \| Promise<RefundResult>` | By `refund`, before the refund is written. With no hook the refund is only recorded. |
| `onPlaced` | `(order: Order, context: { cartToken: string \| null }) => unknown` | Inside `placeOrder`'s transaction. A throw refuses the order. |
| `onPaid` | `(order: Order) => unknown` | Inside `recordPayment`'s transaction. |
| `onFulfilled` | `(fulfillment: Fulfillment, order: Order) => unknown` | Inside `fulfill`'s transaction. |
| `onRefunded` | `(refund: Refund, order: Order) => unknown` | Inside `refund`'s transaction. `refund.restocked` says whether `refund.lines` go back into stock. |
| `onCanceled` | `(order: Order) => unknown` | Inside `cancelOrder`'s transaction. |
| `onConfirmationEmail` | `(data: OrderConfirmationData) => unknown` | After `recordPayment` commits a payment. With no hook no confirmation is sent. A throw leaves the order paid and becomes a note on the order's timeline. |
| `onShippedEmail` | `(data: OrderShippedData) => unknown` | After `fulfill` commits a shipment. With no hook no shipping email is sent. A throw leaves the shipment recorded and becomes a note on the order's timeline. |

```ts
interface PaidResult { paid: boolean; vendor: string; vendorId: string; amountCents: number; feeCents: number; paidAt: Date }
interface RefundResult { vendorId: string; amountCents: number; feeRefundedCents: number }
interface PaymentUrls { successUrl: string; cancelUrl: string }
```

A payment vendor's webhook records a payment with
`recordPayment(order.id, paid)`. Recording the same `vendorId` twice changes
nothing, so the webhook and the return page can both record a payment.

`onConfirmationEmail` sends the confirmation email, and it needs no email
package. The app makes the order's link from `getAppUrl()`, its confirmation
route and `data.token`, and calls `email()` of `@elements/app` with its own
`@email` template, which holds the package's `<OrderConfirmationBody>`.

```ehtml app/emails/order-confirmation/index.ehtml
import type { OrderConfirmationData } from "@elements/store-orders/models";
import { OrderConfirmationBody } from "@elements/store-orders/emails/order-confirmation/template";

/** @email */
<html lang="en" (
  data: OrderConfirmationData,
  orderUrl: string,
)>
  <body>
    <OrderConfirmationBody {data} {orderUrl} />
  </body>
</html>
```

```ts setup/packages.ts
import { email, getAppUrl } from "@elements/app";
import OrderConfirmationEmail from "#app/emails/order-confirmation";

storeOrders.configure({}, {
  onConfirmationEmail: (data) => {
    email({
      to: data.to,
      subject: data.subject,
      body: new OrderConfirmationEmail({ data, orderUrl: `${getAppUrl()}/order/${data.token}` }),
    });
  },
});
```

`onShippedEmail` is written the same way with `OrderShippedData` and
`<OrderShippedBody>`. In development the `config.jsoc` of a new app sets
`email.live` to `false`, so Elements sends no email and writes each email,
with its link, to the app's log, which `elements logs` prints. A real app
sends it with `@elements/email`, which adds a layout, a record of each
message and a suppression list.

## Pages

`load(req, res)` is imported from `@elements/store-orders/pages/<folder>`
and the template from `@elements/store-orders/pages/<folder>/template`. The
Menu column is the label and icon of the page's entry in the store scaffold.

| Folder | Tag | Data type | Links type | Menu | `load` reads |
|---|---|---|---|---|---|
| `checkout` | `<Checkout>` | `CheckoutData` | `CheckoutLinks` | | query `canceled`, the two cart hooks and the two user hooks |
| `checkout-return` | `<CheckoutReturn>` | `CheckoutReturnData` | `CheckoutReturnLinks` | | query `order` and `reference` (or `session_id`, `payment_intent`, `payment`, `ref`, `id`) |
| `confirmation` | `<Confirmation>` | `ConfirmationData` | `ConfirmationLinks` | | `params.token` |
| `shipping-rates` | `<ShippingRates>` | `ShippingRatesData` | none | Shipping Rates, `globe` | |
| `tax-rates` | `<TaxRates>` | `TaxRatesData` | none | Tax Rates, `hash` | |
| `orders` | `<Orders>` | `OrdersData` | `OrdersLinks` | Orders, `inbox` | query `q`, `payment`, `fulfillment`, `from`, `to`, `page` |
| `order` | `<Order>` | `OrderData` | `OrderLinks` | | `params.number` |
| `customers` | `<Customers>` | `CustomersData` | `CustomersLinks` | Customers, `user` | query `q`, `page` |
| `account-orders` | `<AccountOrders>` | `AccountOrdersData` | `AccountOrdersLinks` | | query `page`, the `currentUserId` hook |
| `account-order` | `<AccountOrder>` | `AccountOrderData` | `AccountOrderLinks` | | `params.number`, the `currentUserId` hook |

Each member of a links type is required. A member that accepts `null` is a
link to a page the app may not have. With `cart: null` the checkout of an
empty cart draws no button to the cart, and with `shop: null` the
`confirmation` and `account-orders` pages draw no button to the shop.

| Links type | Members |
|---|---|
| `CheckoutLinks` | `cart: string \| null` |
| `CheckoutReturnLinks` | `order: (token: string) => string` (the confirmation page) |
| `ConfirmationLinks` | `shop: string \| null` |
| `OrdersLinks` | `order: (number: number) => string` |
| `OrderLinks` | `orders: string`, `ordersOf: (email: string) => string` (the orders page with the email address as its `q` query parameter) |
| `CustomersLinks` | `ordersOf: (email: string) => string` |
| `AccountOrdersLinks` | `order: (number: number) => string`, `shop: string \| null` |
| `AccountOrderLinks` | `orders: string` |

A filter, a search and the number of a page are a query string on the
page's own address. `orders` and `customers` show 50 rows a page and
`account-orders` 20.

The checkout saves the form as the cart's draft each time a field changes.
"Continue to payment" places the order with the cart's token. While that
order waits for its payment, the checkout starts its form with the order's
email, address and shipping rate, and continuing again goes on with the same
order. A shopper who comes back by the payment page's cancel link
(`?canceled=<token>`) also sees one line that the payment was not completed.
A waiting order is canceled when the shopper continues with a changed
address, rate or cart, and when its payment cannot be started.

`account-order` answers not found for an order of another user. The customer
pages receive a `CustomerOrder`, which has no payment vendor id, no
processing fee and no timeline.

## Templates

| Import | Tag | Attributes |
|---|---|---|
| `@elements/store-orders/templates/order-status` | `<PaymentBadge>` | `status: PaymentStatus`, `canceled?: boolean` |
| `@elements/store-orders/templates/order-status` | `<FulfillmentBadge>` | `status: FulfillmentStatus` |
| `@elements/store-orders/templates/order-totals` | `<OrderTotals>` | `subtotalCents`, `shippingCents`, `shippingName`, `taxLines`, `totalCents`, `currency`, `refundedCents?` |
| `@elements/store-orders/templates/order-receipt` | `<OrderReceipt>` | `order: CustomerOrder` |

## Configuration

`configure(opts?: StoreOrdersOptions, hooks?: StoreOrdersHooks): void`. An
app that sets an option adds a `storeOrders` section to its `config.jsoc`
and passes `config.storeOrders` as `opts`.

| Option | Default | Meaning |
|---|---|---|
| `currency` | `"USD"` | The currency of every order. |
| `storeName` | `"Store"` | The store's name in emails and on the confirmation page. |
| `supportEmail` | `""` | The address a customer writes to for help. Left empty, no page or email shows a support address. |

## Emails

The package sends no email. It writes the body of each email as a template
with no `<html>`, imported from
`@elements/store-orders/emails/<folder>/template`, and the app sends it from
the hook, as Hooks shows. A body takes `data`, which the hook is given, and
`orderUrl`, the absolute URL of the order's confirmation page.

| Folder | Tag | Data | Hook |
|---|---|---|---|
| `order-confirmation` | `<OrderConfirmationBody>` | `OrderConfirmationData` | `onConfirmationEmail` |
| `order-shipped` | `<OrderShippedBody>` | `OrderShippedData` | `onShippedEmail` |

```ts
interface OrderConfirmationData { to: string; subject: string; orderId: string; userId: string | null; storeName: string; number: number; token: string; supportEmail: string; currency: string; lines: { name: string; quantity: number; amountCents: number }[]; totals: { label: string; amountCents: number; isTotal: boolean }[]; shipTo: string[] }
interface OrderShippedData { to: string; subject: string; orderId: string; userId: string | null; storeName: string; number: number; token: string; supportEmail: string; fulfillmentId: string; carrier: string; lines: { name: string; quantity: number }[]; trackingNumber: string | null; trackingUrl: string | null }
```

An app that must send each email once keys the send on `orderId` for the
confirmation and on `fulfillmentId` for a shipment.

## Permissions

| `StoreOrdersAction` | Guards |
|---|---|
| `Shop` | The `checkout`, `checkout-return` and `confirmation` pages, `checkoutQuote`, `checkoutSaveDraft`, `checkoutPlace`. |
| `ReadOwn` | The `account-orders` and `account-order` pages. |
| `Read` | The `orders`, `order` and `customers` pages. |
| `Fulfill` | `fulfillOrder`, and the Fulfill button of the `order` page. |
| `Refund` | `refundOrder`, and the Refund button of the `order` page. |
| `ManageSettings` | The `shipping-rates` and `tax-rates` pages, `updateShippingRate`, `deleteShippingRate`, `updateTaxRate`, `deleteTaxRate`. |

## Tables

Schema `storeOrders`, one migration. Money is an integer count of cents in
`bigint`. Every table has `id` (a UUID), `createdAt` and `updatedAt`.

| Table | Columns |
|---|---|
| `orders` | `number` (from the sequence `orderNumbers`, starting at 1001, unique), `userId` (the app's user, or null for a guest), `email`, `currency`, `cartToken` (the token of the cart the order was placed from, or null), `placedAt`, `shippingRateName` and `shippingCents` (copied), `paidAt`, `paidCents`, `processorFeeCents`, `vendor`, `vendorId` (the payment vendor and its id of the payment; all five null until paid), `canceledAt` (never set on a paid order), `token` (random, unique) |
| `addresses` | `orderId`, `kind`, `name`, `line1`, `line2`, `city`, `region`, `postalCode`, `country` (two capital letters); unique `(orderId, kind)` |
| `lines` | `orderId`, `variantId` (the id of a variant of another package), `title`, `variantTitle`, `sku`, `unitPriceCents`, `quantity`, `position`, `amountCents` (generated) |
| `taxLines` | `orderId`, `name`, `rateBasisPoints`, `amountCents` |
| `fulfillments` | `orderId`, `carrier`, `trackingNumber`, `shippedAt` |
| `fulfillmentLines` | `fulfillmentId`, `lineId`, `quantity`. A trigger refuses a line of another order, and shipping more of a line than was ordered less refunded. |
| `refunds` | `orderId`, `amountCents`, `reason`, `vendorId` (the refund's id at the payment vendor, unique), `feeRefundedCents`, `refundedAt`, `restocked`. A trigger refuses a refund of an unpaid order, and refunds that add up to more than was paid. |
| `refundLines` | `refundId`, `lineId`, `quantity`. A trigger refuses a line of another order, and refunding more units than were ordered. |
| `events` | `orderId`, `kind`, `occurredAt`, `userId`, `note`: the order's timeline |
| `shippingRates` | `name`, `countries` (`text[]`, empty for every country), `minOrderCents`, `maxOrderCents` (null for no limit), `priceCents`, `position`, `active` |
| `taxRates` | `country`, `region` (null for a rate charged in every region of the country), `name`, `rateBasisPoints`, `appliesToShipping`; unique `(country, region)` |
| `checkoutDrafts` | `cartToken` (unique), `email`, `name`, `line1`, `line2`, `city`, `region`, `postalCode` and `country` as the shopper typed them, and `shippingRateId`. One row for a cart, deleted when the cart's order is paid. |

The view `orderTotals` has one row for each order with `customerName`,
`units`, `subtotalCents`, `taxCents`, `totalCents`, `refundedCents`,
`paymentStatus` and `fulfillmentStatus`, each computed from the order's
rows.

## Enums

| TypeScript | Postgres | Labels |
|---|---|---|
| `AddressKind` | `addressKind` | `shipping`, `billing` |
| `Carrier` | `carrier` | `ups`, `usps`, `fedex`, `dhl`, `other` |
| `OrderEventKind` | `orderEventKind` | `placed`, `paid`, `fulfilled`, `refunded`, `canceled`, `emailSent`, `note` |
| `PaymentStatus` | `paymentStatus` | `pending`, `paid`, `partiallyRefunded`, `refunded` (computed) |
| `FulfillmentStatus` | `fulfillmentStatus` | `unfulfilled`, `partial`, `fulfilled` (computed) |

An order is `fulfilled` when at least one unit shipped and every unit of
every line was shipped or refunded.
