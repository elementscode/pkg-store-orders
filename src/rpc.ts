import { ValidationError } from "@elements/app";
import {
  authorize,
  currentUserEmail,
  currentUserId,
  settle,
  storeOrdersHooks,
} from "./configure";
import {
  Address,
  CustomerFilter,
  CustomerList,
  FulfillInput,
  Order,
  OrderFilter,
  OrderLineInput,
  OrderList,
  Quote,
  RefundInput,
  ShippingRate,
  ShippingRateInput,
  StoreOrdersAction,
  TaxRate,
  TaxRateInput,
} from "./models";
import { customers, findOrder, listOrders } from "./orders";
import {
  listShippingRates,
  listTaxRates,
  quote,
  removeShippingRate,
  removeTaxRate,
  saveShippingRate,
  saveTaxRate,
} from "./rates";
import { beginPayment, cancelOrder, fulfill, placeOrder, refund } from "./services";

/**
 * One page of the orders a filter matches, for the orders page.
 *
 * @rpc
 */
export function searchOrders(filter: OrderFilter): OrderList {
  authorize(StoreOrdersAction.Read);

  return listOrders(filter);
}

/**
 * One page of customers, for the customers page.
 *
 * @rpc
 */
export function searchCustomers(filter: CustomerFilter): CustomerList {
  authorize(StoreOrdersAction.Read);

  return customers(filter);
}

/**
 * Records a shipment of an order and returns the order as it now is.
 *
 * @rpc
 */
export function fulfillOrder(orderId: string, input: FulfillInput): Order {
  authorize(StoreOrdersAction.Fulfill);
  fulfill(orderId, input);

  return findOrder(orderId);
}

/**
 * Refunds an order and returns the order as it now is.
 *
 * @rpc
 */
export function refundOrder(orderId: string, input: RefundInput): Order {
  authorize(StoreOrdersAction.Refund);
  refund(orderId, input);

  return findOrder(orderId);
}

/**
 * Adds or changes a shipping rate and returns every rate.
 *
 * @rpc
 */
export function updateShippingRate(input: ShippingRateInput): ShippingRate[] {
  authorize(StoreOrdersAction.ManageSettings);
  saveShippingRate(input);

  return listShippingRates();
}

/**
 * Removes a shipping rate and returns the rates that are left.
 *
 * @rpc
 */
export function deleteShippingRate(id: string): ShippingRate[] {
  authorize(StoreOrdersAction.ManageSettings);
  removeShippingRate(id);

  return listShippingRates();
}

/**
 * Adds or changes a tax rate and returns every rate.
 *
 * @rpc
 */
export function updateTaxRate(input: TaxRateInput): TaxRate[] {
  authorize(StoreOrdersAction.ManageSettings);
  saveTaxRate(input);

  return listTaxRates();
}

/**
 * Removes a tax rate and returns the rates that are left.
 *
 * @rpc
 */
export function deleteTaxRate(id: string): TaxRate[] {
  authorize(StoreOrdersAction.ManageSettings);
  removeTaxRate(id);

  return listTaxRates();
}

/** What the checkout page shows beside its form: the cart's lines and their price. */
export interface CheckoutSummary {
  lines: OrderLineInput[];
  quote: Quote;
}

/** What a shopper typed into the checkout form. */
export interface CheckoutForm {
  email: string;
  shipping: Address;
  shippingRateId: string;
}

/* The lines of the cart with a token, from the app's cartLinesOfToken hook. */
function cartLinesOf(cartToken: string | null): OrderLineInput[] {
  const hooks = storeOrdersHooks();

  if (!hooks.cartLinesOfToken) {
    throw new Error("@elements/store-orders: pass a cartLinesOfToken function to storeOrders.configure().");
  }

  return settle(hooks.cartLinesOfToken(cartToken));
}

/**
 * Prices the shopper's cart for an address: the shipping rates that ship
 * there, the shipping line, the tax lines and the total. The checkout page
 * calls it as the address changes.
 *
 * @rpc
 */
export function checkoutQuote(
  cartToken: string | null,
  country: string,
  region: string | null,
  shippingRateId: string | null,
): CheckoutSummary {
  authorize(StoreOrdersAction.Shop);

  const lines = cartLinesOf(cartToken);

  return { lines, quote: quote({ lines, country, region, shippingRateId }) };
}

/* What a hook's out-of-stock error carries, whatever package threw it. */
interface StockRefusal {
  variantId?: unknown;
  available?: unknown;
}

/* An out-of-stock refusal from the onPlaced hook names a variant by its id.
   The shopper is told the product's name and how many are left. Any other
   error is thrown as it is. */
function stockMessage(error: unknown, lines: OrderLineInput[]): string | null {
  const refusal = error as StockRefusal;

  if (typeof refusal.variantId !== "string" || typeof refusal.available !== "number") {
    return null;
  }

  const line = lines.find((each) => each.variantId === refusal.variantId);

  if (!line) {
    return null;
  }

  const name = line.variantTitle === "" ? line.title : `${line.title}, ${line.variantTitle}`;

  if (refusal.available <= 0) {
    return `${name} is sold out. Remove it from your cart to continue.`;
  }

  return `Only ${refusal.available} of ${name} are left. Change the quantity in your cart to continue.`;
}

/**
 * Places the order of the shopper's cart and starts its payment. Returns
 * the address of the payment page to send the browser to. A signed-in
 * shopper's order is placed under the email address of the account. An
 * order whose payment cannot be started is canceled, so no stock stays held.
 *
 * @rpc
 */
export function checkoutPlace(cartToken: string | null, form: CheckoutForm): { url: string } {
  authorize(StoreOrdersAction.Shop);

  const lines = cartLinesOf(cartToken);
  const userId = currentUserId();
  const accountEmail = userId === null ? null : currentUserEmail();
  let order: Order;

  if (lines.length === 0) {
    throw new ValidationError("Your cart is empty.");
  }

  try {
    order = placeOrder({
      userId,
      email: accountEmail ?? form.email,
      shipping: form.shipping,
      shippingRateId: form.shippingRateId,
      lines,
      cartToken,
    });
  } catch (error) {
    const message = stockMessage(error, lines);

    if (message === null) {
      throw error;
    }

    throw new ValidationError(message);
  }

  try {
    return beginPayment(order.id);
  } catch (error) {
    cancelOrder(order.id);

    throw error;
  }
}
