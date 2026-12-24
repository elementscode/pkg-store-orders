import { ValidationError } from "@elements/app";
import {
  authorize,
  currentUserEmail,
  currentUserId,
  readCartLinesOfToken,
} from "./configure";
import { removeCheckoutDraft, saveCheckoutDraft } from "./drafts";
import {
  Address,
  CheckoutFields,
  FulfillInput,
  MOST_CART_TOKEN,
  MerchantOrder,
  Order,
  OrderLineInput,
  PaymentMode,
  PaymentStart,
  Quote,
  RefundInput,
  ShippingRate,
  ShippingRateInput,
  StoreOrdersAction,
  TaxRate,
  TaxRateInput,
  merchantOrderOf,
} from "./models";
import { findOrder, findOrderByToken, pendingOrderOfCart } from "./orders";
import {
  listShippingRates,
  listTaxRates,
  quote,
  removeShippingRate,
  removeTaxRate,
  saveShippingRate,
  saveTaxRate,
} from "./rates";
import {
  beginPayment,
  cancelOrder,
  fulfill,
  placeCartOrder,
  recordTestPayment,
  refund,
} from "./services";
import { NoPaymentProviderError, paymentMode } from "./test-payment";

/**
 * Records a shipment of an order and returns the order as it now is,
 * without its token. Only the lines, the carrier and the tracking number
 * are read from the browser's object: the shipment is dated now and its
 * email is sent.
 *
 * @rpc
 */
export function fulfillOrder(orderId: string, input: FulfillInput): MerchantOrder {
  authorize(StoreOrdersAction.Fulfill);

  // The order comes back whole, so its reader's action is asked too,
  // before anything is written.
  authorize(StoreOrdersAction.Read);

  fulfill(orderId, {
    lines: input?.lines,
    carrier: input?.carrier,
    trackingNumber: input?.trackingNumber,
  });

  return merchantOrderOf(findOrder(orderId));
}

/**
 * Refunds an order and returns the order as it now is, without its token.
 * Only the lines, the amount, the reason and whether to restock are read
 * from the browser's object: the refund is dated now.
 *
 * @rpc
 */
export function refundOrder(orderId: string, input: RefundInput): MerchantOrder {
  authorize(StoreOrdersAction.Refund);

  // The order comes back whole, so its reader's action is asked too,
  // before anything is written.
  authorize(StoreOrdersAction.Read);

  refund(orderId, {
    lines: input?.lines,
    amountCents: input?.amountCents,
    reason: input?.reason,
    restock: input?.restock === true,
  });

  return merchantOrderOf(findOrder(orderId));
}

/**
 * Cancels the unpaid order with a token, for the shopper who holds it: the
 * checkout calls it for an order whose payment page the shopper left and
 * that the cart can no longer continue, so the stock it held is released.
 * The token is the permission, as it is for the order's page. A paid order
 * and a canceled one are left as they are.
 *
 * @rpc
 */
export function checkoutCancel(token: string): void {
  authorize(StoreOrdersAction.Shop);

  const order = findOrderByToken(text(token).slice(0, MOST_CART_TOKEN));

  if (order.paidAt === null) {
    cancelOrder(order.id);
  }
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

  const lines = readCartLinesOfToken(cartTokenOf(cartToken));

  const priced = quote({
    lines,
    country: text(country),
    region: text(region) || null,
    shippingRateId: text(shippingRateId) || null,
  });

  return { lines, quote: priced };
}

/* A text a browser sent, or "" for anything that is not a text. */
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/* The token of a cart as a browser sent it: a text of MOST_CART_TOKEN
   characters at most, or null. The app's cartLinesOfToken hook decides
   whether it names a cart. */
function cartTokenOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MOST_CART_TOKEN ? value : null;
}

/**
 * Saves the checkout form of the shopper's cart as it is now, so a reload
 * or a later visit finds what was typed before any order is placed. The
 * checkout page calls it when a field changes, with the whole form each
 * time. Nothing is saved for a token that is no cart's or whose cart has
 * no lines, which the app's cartLinesOfToken hook answers, so a draft
 * exists only for a cart a shopper is checking out. A field longer than
 * its maximum is not kept.
 *
 * @rpc
 */
export function checkoutSaveDraft(cartToken: string | null, form: CheckoutFields): void {
  authorize(StoreOrdersAction.Shop);

  const token = cartTokenOf(cartToken);

  if (token === null || readCartLinesOfToken(token).length === 0) {
    return;
  }

  // The draft is the signed-in user's, from the app's hook, or a guest's.
  const userId = currentUserId();

  // A guest's cart whose order is placed keeps no draft: what the guest
  // typed is on the order, and the checkout shows no address back for it.
  if (userId === null && pendingOrderOfCart(token) !== null) {
    return;
  }

  saveCheckoutDraft(token, form, userId);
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
 * the address of the vendor's payment page to send the browser to, or no
 * address and the order's token when the package's test payment takes the
 * payment. A signed-in
 * shopper's order is placed under the email address of the account. A
 * shopper who came back from the payment page and continues again goes on
 * with the order the cart already has, so no second order is placed and its
 * stock is held once. An order whose payment cannot be started is canceled,
 * so no stock stays held. In an app with no payment hooks on a deploy
 * machine it throws a NoPaymentProviderError before it places anything.
 *
 * @rpc
 */
export function checkoutPlace(cartToken: string | null, form: CheckoutForm): PaymentStart {
  authorize(StoreOrdersAction.Shop);

  if (paymentMode() === PaymentMode.None) {
    throw new NoPaymentProviderError();
  }

  const token = cartTokenOf(cartToken);
  const lines = readCartLinesOfToken(token);

  // The buyer is the signed-in user of the session, from the app's hook,
  // and never a member of what the browser sent.
  const userId = currentUserId();
  const accountEmail = userId === null ? null : currentUserEmail();
  const sent = form?.shipping;
  let order: Order;

  if (lines.length === 0) {
    throw new ValidationError("Your cart is empty.");
  }

  try {
    // Only the fields the form has are read from the browser's object.
    order = placeCartOrder({
      userId,
      email: accountEmail ?? text(form?.email),
      shipping: {
        name: text(sent?.name),
        line1: text(sent?.line1),
        line2: text(sent?.line2),
        city: text(sent?.city),
        region: text(sent?.region) || null,
        postalCode: text(sent?.postalCode),
        country: text(sent?.country),
      },
      shippingRateId: text(form?.shippingRateId),
      lines,
      cartToken: token,
    });
  } catch (error) {
    const message = stockMessage(error, lines);

    if (message === null) {
      throw error;
    }

    throw new ValidationError(message);
  }

  // The order holds what the shopper typed, so the cart's draft is deleted.
  if (token !== null) {
    removeCheckoutDraft(token);
  }

  try {
    return beginPayment(order.id);
  } catch (error) {
    cancelOrder(order.id);

    throw error;
  }
}

/**
 * The Pay button of the test payment page: records the test payment of the
 * order with a token through recordTestPayment. A second press changes
 * nothing. It throws a NoPaymentProviderError on a deploy machine with no
 * payment hooks and a ForbiddenError in an app that passed payment hooks,
 * and records nothing.
 *
 * @rpc
 */
export function checkoutPayTest(token: string): void {
  authorize(StoreOrdersAction.Shop);

  recordTestPayment(String(token));
}
