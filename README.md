![The orders page: each order's number, date, customer, payment and fulfillment state, item count and total, with filters.](.github/store-orders.png)

# @elements/store-orders

Orders for a store: the checkout, the order a customer places, its payment,
shipments and refunds, shipping and tax rates, two order emails, and the
merchant's and the customer's order pages. An order copies its lines,
addresses, shipping line and tax lines when it is placed.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/store-orders
```

Or tell your agent to add `@elements/store-orders` to your app.

The app passes the lines of the shopper's cart and a payment: the app's
`startPayment` hook sends the shopper to the payment page of the payment
vendor it uses. A line's title and price come from the cart.

## Integration

### Install

```bash Terminal
elements install @elements/store-orders
```

### Config Keys

No key has to be set. Configuration lists the three optional keys.

### Setup

```ts setup/packages.ts
import * as auth from "@elements/auth";
import * as storeOrders from "@elements/store-orders";
import { StoreOrdersAction } from "@elements/store-orders/models";
import { cartLines, cartLinesOfToken, cartToken } from "#app/shared/checkout-cart";

storeOrders.configure({}, {
  authorize: (action) => {
    switch (action) {
      case StoreOrdersAction.Shop:
        return true;

      case StoreOrdersAction.ReadOwn:
        auth.requireUser();

        return true;

      case StoreOrdersAction.Read:
      case StoreOrdersAction.Fulfill:
      case StoreOrdersAction.Refund:
        auth.requireRoles(["staff"]);

        return true;

      case StoreOrdersAction.ManageSettings:
        auth.requireRoles(["owner"]);

        return true;

      default:
        return false;
    }
  },
  currentUserId: () => auth.currentUser()?.id ?? null,
  currentUserEmail: () => auth.currentUser()?.email ?? null,
  cartLines,
  cartToken,
  cartLinesOfToken,
});
```

`authorize` and the three cart hooks are required for a checkout. The
imported file is under Hooks. An app with no payment vendor passes no
payment hook. In development its checkout leads to the test payment page,
where Pay records the payment with no card and calls `onPaid`, as a
vendor's payment does. On a deploy machine
`checkoutPlace` throws a `NoPaymentProviderError`, the test payment page is
a 404 and no order can be paid. `Shop` is the checkout
and an order's page by its token, which this hook opens to a shopper with
no account. `ReadOwn` is the two account pages, which show a signed-in
customer the orders placed under their own user id. The other actions need
a role, and the package refuses every action but `Shop` for a person who is
not signed in before it asks the hook.

### Routes

An order needs a shipping rate, so add a rate on the `shipping-rates` page
before the first checkout.

```ts index.ts
import checkout from "#app/pages/checkout";
import checkoutReturn from "#app/pages/checkout-return";
import confirmation from "#app/pages/confirmation";
import shippingRates from "#app/pages/shipping-rates";
import testPayment from "#app/pages/test-payment";

app.route("/checkout", checkout);
app.route("/checkout/return", checkoutReturn);
app.route("/checkout/test/:token", testPayment);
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
import "./style.css";
import type { CheckoutData } from "@elements/store-orders/pages/checkout";
import { Checkout } from "@elements/store-orders/pages/checkout/template";

<html lang="en" (data: CheckoutData)>
  <head><title>{data.title}</title></head>
  <body>
    <Checkout
      {data}
      links={{
        cart: null,
        testPayment: (token) => `/checkout/test/${token}`,
      }}
    />
  </body>
</html>
```

```css app/pages/checkout/style.css
@import "#app/shared/styles/page.css";
```

Every page has the same three files. `load` is the default export of
`@elements/store-orders/pages/<folder>`, which also exports the data type,
and `<folder>/template` exports the tag. The tag is the folder's name in
Pascal case and the data type adds `Data`: `<AccountOrders>` and
`AccountOrdersData`.

| Folder | Route | `links` |
|---|---|---|
| `checkout` | `/checkout` | `cart: string \| null`, the app's cart page, and `testPayment: (token: string) => string` |
| `checkout-return` | `/checkout/return` | `order: (token: string) => string`, the confirmation page |
| `test-payment` | `/checkout/test/:token` | ``{ paid: (token) => `/checkout/return?order=${token}`, canceled: (token) => `/checkout?canceled=${token}` }`` |
| `confirmation` | `/order/:token` | `shop: string \| null`, the app's shop page |
| `shipping-rates` | `/b/shipping` | none |
| `tax-rates` | `/b/tax` | none |
| `orders` | `/b/orders` | `order: (number: number) => string` |
| `order` | `/b/orders/:number` | `orders: string`, `ordersOf: (email: string) => string`, the orders page with the email as its `q` query |
| `customers` | `/b/customers` | `ordersOf: (email: string) => string` |
| `account-orders` | `/account/orders` | `order: (number: number) => string`, `shop: string \| null` |
| `account-order` | `/account/orders/:number` | `orders: string` |

Each member of `links` is required. With `null` the page draws no button to
that page.

The `load` of `checkout-return` records the payment and redirects nowhere.
The app's route redirects when `data.confirmed` is true. Opening the page
marks no cart: the app's `onPaid` hook marks the cart of a paid order
ordered, as Hooks shows.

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

### Menu

| Path | Label | Icon |
|---|---|---|
| `/b/orders` | Orders | `inbox` |
| `/b/customers` | Customers | `user` |
| `/b/shipping` | Shipping Rates | `globe` |
| `/b/tax` | Tax Rates | `hash` |

The cart's Checkout button links to `/checkout`.

### Hooks

**Payment.** An app with a payment vendor passes four hooks, each of which
calls the vendor. The package then starts and confirms every payment
through them, and its test payment is closed.

```ts setup/packages.ts
  paymentUrls: (order: Order): PaymentUrls => {
    return {
      successUrl: `${getAppUrl()}/checkout/return?order=${order.token}`,
      cancelUrl: `${getAppUrl()}/checkout?canceled=${order.token}`,
    };
  },
  startPayment: (order: Order, urls: PaymentUrls): Promise<{ url: string }> => {
    return vendor.startPayment(order, urls);
  },
  confirmPayment: (vendorId: string, order: Order): Promise<ConfirmedPayment> => {
    return vendor.confirmPayment(vendorId, order);
  },
  refundPayment: (order: Order, amountCents: number): Promise<RefundResult> => {
    return vendor.refundPayment(order, amountCents);
  },
```

`vendor` is the app's own file that calls the payment vendor's API.
`confirmPayment` answers the vendor's record of the payment: a `PaidResult`
with `orderId`, the id of the order the vendor says the payment was made
for, and `currency`. The package marks the order paid only when the answer
says `paid` and names that order, its currency and its total. The store
scaffold has the four
functions for Stripe Checkout, with a webhook, in its
`app/shared/payment.ts`. `elements scaffold show store` describes the
scaffold.

**`@elements/store-cart`.** The three cart hooks read the shopper's cart.
An app with another cart returns the same six fields of each cart line, and
a token that names the cart.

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

The app's `onPaid` hook marks the cart of a paid order ordered, so the
shopper's next add starts a new cart. `order.cartToken` is the token of the
cart the order was placed from, or null for an order placed from no cart.
The hook runs inside the payment's transaction, so the order is paid and
its cart is marked together, with the test payment and with a vendor's.

```ts setup/packages.ts
  onPaid: (order: HookOrder): void => {
    if (order.cartToken === null) {
      return;
    }

    const cart = storeCart.readCart(order.cartToken, order.userId);

    if (cart.id !== null) {
      storeCart.markOrdered(cart.id);
    }
  },
```

**`@elements/store-inventory`.** Its README has the `onPlaced`, `onPaid`
and `onCanceled` functions, which hold, sell and let go of an order's stock.

**Email.** The app's `onConfirmationEmail` and `onShippedEmail` hooks send
the two emails: see Emails. The other optional hooks
are `currentUserId`, `currentUserEmail`, `onFulfilled` and `onRefunded`:
see Hooks.

## Exports

Server functions of `@elements/store-orders`.

| Function | What it does | Access |
|---|---|---|
| `quote(input: QuoteInput): Quote` | Prices lines for a country and region: the shipping rates that apply, the shipping line, each tax line and the total. Shipping and tax come only from the rows of the `shipping-rates` and `tax-rates` pages. | the caller authorizes |
| `placeOrder(input: PlaceOrderInput): Order` | Writes the order and the `placed` event and calls `onPlaced`, in one transaction. `shippingRateId` names a rate that ships to the address. `at` dates a historical order. It checks no price and no stock and takes no payment. | the caller authorizes |
| `placeCartOrder(input: PlaceOrderInput): Order` | The order a checkout continues to payment with. When the cart of `cartToken` has an order waiting for payment with the same buyer, address, lines, shipping rate and total, it returns that order and writes nothing. Otherwise it cancels the waiting order and places a new one. | the caller authorizes |
| `pendingOrderOfCart(cartToken: string): Order \| null` | The newest order of a cart that is neither paid nor canceled. | the caller authorizes |
| `beginPayment(orderId: string, mode?: PaymentMode): PaymentStart` | With payment hooks it calls `paymentUrls` and `startPayment` and returns `{ url, token }`, the payment page's address and the order's token. With none it returns `url: null` in development, and throws a `NoPaymentProviderError` on a deploy machine. | the caller authorizes |
| `confirmReturn(token: string, vendorId: string, mode?: PaymentMode): Order` | Calls `confirmPayment`, and `recordPayment` when the hook says the payment was made. With no payment hooks it asks nothing and records nothing. | the caller authorizes |
| `recordTestPayment(token: string, mode?: PaymentMode): Order` | Records the test payment of an order's total, with the vendor `test` and no fee, through `recordPayment`. It throws a `NoPaymentProviderError` on a deploy machine with no payment hooks and a `ForbiddenError` in an app that passed payment hooks. | the caller authorizes |
| `testPaymentOpen(mode?: PaymentMode): boolean` | True when the app passed no `startPayment` and no `confirmPayment` hook and does not run on a deploy machine. | reads no stored data |
| `recordPayment(orderId: string, paid: PaidResult, at?: Date, opts?: { notify?: boolean }): Order` | Records a payment the app reports, and moves no money. It marks the order paid, adds the event, deletes the checkout draft of the order's cart and calls `onPaid` in one transaction, then calls `onConfirmationEmail`. An amount that is not the order's total is refused. Recording the same `vendorId` twice changes nothing, so a vendor's webhook and the return page can both call it. `notify: false` sends no email. | the caller authorizes |
| `cancelOrder(orderId: string, at?: Date): Order` | Cancels an unpaid order and calls `onCanceled`. A paid order is refused. No job cancels an order whose payment never arrives: the app calls `cancelOrder`. | the caller authorizes |
| `fulfill(orderId: string, input: FulfillInput): Fulfillment` | Records a shipment of a paid order and calls `onFulfilled`, then `onShippedEmail`. With no `lines` it ships every unit left. It buys no label. An order that is not paid throws a `ValidationError`. | the caller authorizes |
| `refund(orderId: string, input: RefundInput): Refund` | Checks the amount left of the payment, calls `refundPayment`, writes the refund and calls `onRefunded`. With no `lines` and no `amountCents` it refunds the amount left, and with `lines` alone the lines' amounts plus their tax. Units go back into stock only in the app's `onRefunded`. | the caller authorizes |
| `findOrder(id)`, `findOrderByNumber(number)`, `findOrderByToken(token)` | One order, or `NotFoundError`. | the caller authorizes |
| `listOrders(filter?: OrderFilter): OrderList` | One page of orders, newest first, as `{ orders, total }`. The filter has `payment`, `fulfillment`, `query`, `userId`, `email`, `fromDay`, `toDay`, `limit` and `offset`. | the caller authorizes |
| `ordersOfUser(userId: string): OrderSummary[]` | Every order of a user, newest first. | the caller authorizes |
| `customers(filter?: CustomerFilter): CustomerList` | One row for each email address, as `{ customers, total }`. The filter has `query`, `limit` and `offset`. | the caller authorizes |
| `orderFacts(fromDay, toDay): OrderFact[]`, `lineFacts(fromDay, toDay): LineFact[]` | A row for each order placed or paid, and for each line of an order paid, in the days given, on the app server's clock. `firstPaidOn` is the day of the first paid order of the order's email, which can be before the days given. | the caller authorizes |
| `saveShippingRate(input: ShippingRateInput): ShippingRate`, `listShippingRates()`, `removeShippingRate(id)` | Adds or changes a shipping rate, lists every rate, removes one. | the caller authorizes |
| `saveTaxRate(input: TaxRateInput): TaxRate`, `listTaxRates()`, `removeTaxRate(id)` | Adds or changes a tax rate, lists every rate, removes one. | the caller authorizes |
| `saveCheckoutDraft(cartToken, fields, userId?)`, `findCheckoutDraft(cartToken)`, `removeCheckoutDraft(cartToken)` | The checkout form of a cart as its shopper left it, with the id of the signed-in user who typed it, or null for a guest. | the caller authorizes |
| `orderConfirmationData(order): OrderConfirmationData`, `orderShippedData(order, fulfillment): OrderShippedData` | The data of each email. | reads no stored data |

An order's tax is the rate of its country plus the rate of its region, each
as its own tax line. A rate is charged on the lines and, when
`appliesToShipping` is set, on shipping.

`@elements/store-orders/models` exports the types, the enums and the
functions `customerOrderOf`, `refundAmountOf`, `addressLines`,
`chosenRateId`, `listQuery`, `counted`, `pageNumber` and `lastPage`. The
inputs an app writes:

```ts
interface Address { name: string; line1: string; line2?: string | null; city: string; region: string | null; postalCode: string; country: string }
interface QuoteInput { lines: { unitPriceCents: number; quantity: number }[]; country: string; region: string | null; shippingRateId?: string | null }
interface PlaceOrderInput { userId: string | null; email: string; shipping: Address; billing?: Address | null; shippingRateId: string; lines: OrderLineInput[]; at?: Date; cartToken?: string | null }
interface LineQuantity { lineId: string; quantity: number }
interface FulfillInput { lines?: LineQuantity[]; carrier: Carrier; trackingNumber?: string | null; shippedAt?: Date; notify?: boolean }
interface RefundInput { lines?: LineQuantity[]; amountCents?: number; reason: string; restock: boolean; at?: Date }
interface ShippingRateInput { id?: string; name: string; countries?: string[]; minOrderCents?: number; maxOrderCents?: number | null; priceCents: number; position?: number; active?: boolean }
interface TaxRateInput { id?: string; country: string; region?: string | null; name: string; rateBasisPoints: number; appliesToShipping?: boolean }
```

A day is written `"2026-12-01"`. A country is two capital letters and a
region is a state or province code. An address in the United States, Canada
or Australia has one of the regions `COUNTRIES` lists for that country, so
its region's tax rate is charged, and `placeOrder` refuses an address there
with no region or another one. In any other country an address has a
region when one of the store's tax rates names a region of that country,
and `placeOrder` refuses an address there with none. A region no rate names
is charged the country's own rate, when the store has one. The maximum length of a name, a street line,
a city, a region and a postal code is 200 characters, of an email address
254, and of a cart's token 200. `placeOrder` refuses a longer part of an
address and stores a control character in one as a space. An order's email
address is one mailbox, `name@domain`: `placeOrder` refuses a text with a
comma, a semicolon, an angle bracket, a space or a control character in it,
so each order email goes to one recipient.

A hook is given an `Order`. Its money members are `subtotalCents`,
`shippingCents`, `taxCents`, `totalCents`, `refundedCents`, `paidCents` and
`processorFeeCents`. It also has `id`, `number`, `token`, `userId`, `email`,
`customerName`, `currency`, `placedAt`, `paidAt`, `canceledAt`,
`paymentStatus`, `fulfillmentStatus`, `vendor`, `vendorId`, `shipping`,
`billing`, `lines`, `taxLines`, `fulfillments`, `refunds` and `events`. A
line adds `id`, `amountCents`, `fulfilledQuantity`, `refundedQuantity` and
`openQuantity` to `OrderLineInput`. A `Refund` has `amountCents`,
`feeRefundedCents`, `vendorId`, `refundedAt`, `restocked` and `lines`.

## Hooks

The package awaits every hook. `onPlaced`, `onPaid`, `onFulfilled`,
`onRefunded` and `onCanceled` are called inside the transaction of the
function named, so a throw from the hook undoes that function's writes. The
two email hooks are called after the transaction commits.

| Hook | Type | Called |
|---|---|---|
| `authorize` | `(action: StoreOrdersAction) => boolean \| Promise<boolean>` | First, by every page's `load` and every `@rpc` function. Only `true` allows. No hook and any other answer throw `ForbiddenError`. An error the hook throws is thrown on unchanged. |
| `currentUserId` | `() => string \| null \| Promise<string \| null>` | For the user of a new order and of a shipment, a refund or a cancel, and by the two account pages, which throw `AuthError` when it answers null. |
| `currentUserEmail` | `() => string \| null \| Promise<string \| null>` | By the checkout, which places a signed-in shopper's order under this address and shows it read-only. |
| `cartLines` | `(req: Request) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `load`. |
| `cartLinesOfToken` | `(token: string \| null) => OrderLineInput[] \| Promise<OrderLineInput[]>` | By the checkout page's `@rpc` functions, which have no request to read a cookie from. |
| `cartToken` | `(req: Request) => string \| null \| Promise<string \| null>` | By the checkout page's `load`, for `data.cartToken`. |
| `paymentUrls` | `(order: Order) => PaymentUrls \| Promise<PaymentUrls>` | By `beginPayment`. `successUrl` is the app's route of the `checkout-return` page with `?order=<token>`, and `cancelUrl` is its route of the `checkout` page with `?canceled=<token>`. Both are absolute URLs. |
| `startPayment` | `(order: Order, urls: PaymentUrls) => { url: string } \| Promise<{ url: string }>` | By `beginPayment`. It returns the payment page's address, and has the vendor add its id of the payment to `urls.successUrl` as `&reference=`. |
| `confirmPayment` | `(vendorId: string, order: Order) => ConfirmedPayment \| Promise<ConfirmedPayment>` | By `confirmReturn`, with the order the shopper returned for. `confirmReturn` records the payment only when the answer's `orderId`, `currency` and `amountCents` are that order's. |
| `refundPayment` | `(order: Order, amountCents: number) => RefundResult \| Promise<RefundResult>` | By `refund`, before the refund is written. With no hook the refund is only recorded. |
| `onPlaced` | `(order: HookOrder, context: { cartToken: string \| null }) => unknown` | Inside `placeOrder`'s transaction. A throw refuses the order. Also inside `recordPayment`'s transaction, before `onPaid`, for a payment that opens a canceled order again, so the app holds the order's stock again. A throw there leaves the payment recorded. |
| `onPaid` | `(order: HookOrder) => unknown` | Inside `recordPayment`'s transaction, for the test payment and a vendor's. An app with a cart marks the cart of `order.cartToken` ordered here. |
| `onFulfilled` | `(fulfillment: Fulfillment, order: HookOrder) => unknown` | Inside `fulfill`'s transaction. |
| `onRefunded` | `(refund: Refund, order: HookOrder) => unknown` | Inside `refund`'s transaction. `refund.restocked` says whether `refund.lines` go back into stock. |
| `onCanceled` | `(order: HookOrder) => unknown` | Inside `cancelOrder`'s transaction. |

A `HookOrder` is an `Order` with `cartToken`, the token of the cart the
order was placed from, or null. Only these five hooks are given it. No
function returns it, and no list and no page carries it.
| `onConfirmationEmail` | `(data: OrderConfirmationData) => unknown` | After `recordPayment` commits a payment. A throw leaves the order paid and becomes a note on the order's timeline. |
| `onShippedEmail` | `(data: OrderShippedData) => unknown` | After `fulfill` commits a shipment. A throw leaves the shipment recorded and becomes a note on the order's timeline. |

## Pages

`checkout-return` reads the queries `order` and `reference` (or
`session_id`, `payment_intent`, `payment`, `ref`, `id`). `orders` reads the
queries `q`, `payment`, `fulfillment`, `from`, `to` and `page`.

The checkout saves the form as the cart's draft each time a field changes,
for a cart that has lines, and keeps no field longer than its maximum.
"Continue to payment" places the order with the cart's token and deletes
the draft. A draft is the signed-in user's who typed it, or a guest's. The
checkout shows a signed-in shopper their own draft and, while their order
waits for its payment, starts its form from that order. It shows a guest
the draft a guest typed for the cart until the cart's order is placed, and
after that starts empty, so the cart's cookie alone shows nobody an
address. Continuing again with the same address goes on with the same
order. A waiting order is
canceled when the shopper continues with a changed address, rate or cart,
and when its payment cannot be started. Opening `checkout` with
`?canceled=<token>` changes no order: the page says the payment was not
completed, and for an unpaid order the cart cannot continue it calls the
`@rpc` function `checkoutCancel` with the token.

An order's `token` is the shopper's: it opens the order's page and cancels
the order while it is unpaid. `listOrders`, `ordersOfUser`, the `orders`
and `order` pages and `fulfillOrder` and `refundOrder` return orders
without it. `findOrder`, `findOrderByNumber` and `findOrderByToken` return
it, for the app's hooks and emails.

`test-payment` reads the order's token from the `:token` segment of its
route. Its Pay button calls the `@rpc` function `checkoutPayTest`, which
records the payment through `recordTestPayment`, and then opens
`links.paid`. `PaymentMode` is `vendor` with payment hooks, `test` with
none in development and `none` with none on a deploy machine.

`account-order` answers not found for an order of another user. The customer
pages receive a `CustomerOrder`, which has no payment vendor id, no
processing fee and no timeline.

Templates for an app's own pages:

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
| `supportEmail` | `""` | The address a customer writes to for help. Left empty, no page or email shows one. |

## Emails

With no email hook, a paid order and a shipment send nothing. The package
exports the body of each email as a template with no `<html>`. The app puts
the body in its own `@email` template and sends it from the hook with
`email()` of `@elements/app`, which needs no email package.

| Body import | Tag | Data | Hook |
|---|---|---|---|
| `@elements/store-orders/emails/order-confirmation/template` | `<OrderConfirmationBody>` | `OrderConfirmationData` | `onConfirmationEmail` |
| `@elements/store-orders/emails/order-shipped/template` | `<OrderShippedBody>` | `OrderShippedData` | `onShippedEmail` |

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

`orderUrl` is the absolute URL of the order's confirmation page. Both data
types have `to`, `subject`, `token`, `number`, `orderId` and `userId`, and
`OrderShippedData` has `fulfillmentId`. An app that must send each email
once keys the send on `orderId` for the confirmation and on `fulfillmentId`
for a shipment. `elements man email` covers sending in development.

## Permissions

| `StoreOrdersAction` | Guards |
|---|---|
| `Shop` | The `checkout`, `checkout-return`, `test-payment` and `confirmation` pages, `checkoutQuote`, `checkoutSaveDraft`, `checkoutPlace`, `checkoutPayTest`, `checkoutCancel`. |
| `ReadOwn` | The `account-orders` and `account-order` pages. |
| `Read` | The `orders`, `order` and `customers` pages. |
| `Fulfill` | `fulfillOrder`, which also asks `Read` because it returns the order, and the Fulfill button of the `order` page. |
| `Refund` | `refundOrder`, which also asks `Read` because it returns the order, and the Refund button of the `order` page. |
| `ManageSettings` | The `shipping-rates` and `tax-rates` pages, `updateShippingRate`, `deleteShippingRate`, `updateTaxRate`, `deleteTaxRate`. |

## Tables

Schema `storeOrders`. Money is an integer count of cents in `bigint`. Every
table has `id` (a UUID), `createdAt` and `updatedAt`.

| Table | Columns |
|---|---|
| `orders` | `number` (from the sequence `orderNumbers`, starting at 1001, unique), `userId` (null for a guest), `email`, `currency`, `cartToken`, `placedAt`, `shippingRateName`, `shippingCents`, `paidAt`, `paidCents`, `processorFeeCents`, `vendor`, `vendorId` (all five null until paid), `canceledAt` (never set on a paid order), `token` (random, unique) |
| `addresses` | `orderId`, `kind`, `name`, `line1`, `line2`, `city`, `region`, `postalCode`, `country`; unique `(orderId, kind)` |
| `lines` | `orderId`, `variantId`, `title`, `variantTitle`, `sku`, `unitPriceCents`, `quantity`, `position`, `amountCents` (generated) |
| `taxLines` | `orderId`, `name`, `rateBasisPoints`, `amountCents` |
| `fulfillments` | `orderId`, `carrier`, `trackingNumber`, `shippedAt` |
| `fulfillmentLines` | `fulfillmentId`, `lineId`, `quantity`. A trigger refuses a line of another order, and shipping more of a line than was ordered less refunded. |
| `refunds` | `orderId`, `amountCents`, `reason`, `vendorId` (unique), `feeRefundedCents`, `refundedAt`, `restocked`. A trigger refuses a refund of an unpaid order, and refunds that add up to more than was paid. |
| `refundLines` | `refundId`, `lineId`, `quantity`. A trigger refuses a line of another order, and refunding more units than were ordered. |
| `events` | `orderId`, `kind`, `occurredAt`, `userId`, `note`: the order's timeline |
| `shippingRates` | `name`, `countries` (`text[]`, empty for every country), `minOrderCents`, `maxOrderCents` (null for no limit), `priceCents`, `position`, `active` |
| `taxRates` | `country`, `region` (null for every region of the country), `name`, `rateBasisPoints`, `appliesToShipping`; unique `(country, region)` |
| `checkoutDrafts` | `cartToken` (unique), `userId` (null for a guest), `email`, `name`, `line1`, `line2`, `city`, `region`, `postalCode`, `country`, `shippingRateId`. Deleted when the cart's order is placed, when it is paid and when the cart is empty. |

The view `orderTotals` has one row for each order with `customerName`,
`units`, `subtotalCents`, `taxCents`, `totalCents`, `refundedCents`,
`paymentStatus` and `fulfillmentStatus`.

## Values

| Column | TypeScript enum | Values |
|---|---|---|
| `addresses.kind` | `AddressKind` | `shipping`, `billing` |
| `fulfillments.carrier` | `Carrier` | `ups`, `usps`, `fedex`, `dhl`, `other` |
| `events.kind` | `OrderEventKind` | `placed`, `paid`, `fulfilled`, `refunded`, `canceled`, `emailSent`, `note` |
| `orderTotals.paymentStatus` | `PaymentStatus` | `pending`, `paid`, `partiallyRefunded`, `refunded` (computed) |
| `orderTotals.fulfillmentStatus` | `FulfillmentStatus` | `unfulfilled`, `partial`, `fulfilled` (computed) |

An order is `fulfilled` when at least one unit shipped and every unit of
every line was shipped or refunded.
