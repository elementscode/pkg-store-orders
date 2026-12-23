import { storeOrdersOptions } from "./configure";
import {
  Carrier,
  Fulfillment,
  Order,
  OrderConfirmationData,
  OrderEmailAmount,
  OrderEmailItem,
  OrderLine,
  OrderShippedData,
  addressLines,
  carrierName,
} from "./models";

/* The address of an order's confirmation page, which a guest can open. */
function confirmationUrl(order: Order): string {
  const options = storeOrdersOptions();

  return `${options.appUrl}${options.confirmationPath}/${order.token}`;
}

function lineName(line: OrderLine): string {
  if (line.variantTitle === "") {
    return line.title;
  }

  return `${line.title}, ${line.variantTitle}`;
}

/* The rows under the lines: subtotal, shipping, each tax line and the total. */
function totals(order: Order): OrderEmailAmount[] {
  const rows: OrderEmailAmount[] = [
    { label: "Subtotal", amountCents: order.subtotalCents, isTotal: false },
    {
      label: `Shipping (${order.shippingRateName})`,
      amountCents: order.shippingCents,
      isTotal: false,
    },
  ];

  for (const tax of order.taxLines) {
    rows.push({ label: tax.name, amountCents: tax.amountCents, isTotal: false });
  }

  rows.push({ label: "Total", amountCents: order.totalCents, isTotal: true });

  return rows;
}

/**
 * What the email a customer gets when an order is paid says: what was
 * ordered, what it cost, where it ships, and the address of the
 * confirmation page. The app passes it to `OrderConfirmationBody` inside its
 * own email template, and sends that to `to` with `subject`.
 *
 * @server
 */
export function orderConfirmationData(order: Order): OrderConfirmationData {
  const options = storeOrdersOptions();

  return {
    to: order.email,
    subject: `Order #${order.number} confirmed`,
    orderId: order.id,
    userId: order.userId,
    storeName: options.storeName,
    number: order.number,
    currency: order.currency,
    lines: order.lines.map((line) => {
      return { name: lineName(line), quantity: line.quantity, amountCents: line.amountCents };
    }),
    totals: totals(order),
    shipTo: addressLines(order.shipping),
    url: confirmationUrl(order),
    supportEmail: options.supportEmail,
  };
}

/* The lines a shipment carries, with the quantity in it. */
function shippedLines(order: Order, fulfillment: Fulfillment): OrderEmailItem[] {
  const shipped: OrderEmailItem[] = [];

  for (const each of fulfillment.lines) {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    if (line) {
      shipped.push({ name: lineName(line), quantity: each.quantity });
    }
  }

  return shipped;
}

/**
 * What the email a customer gets when a shipment is recorded says: what is
 * in it, the carrier, the tracking number, and a tracking link for a carrier
 * whose tracking page is known. The app passes it to `OrderShippedBody`
 * inside its own email template, and sends that to `to` with `subject`.
 *
 * @server
 */
export function orderShippedData(order: Order, fulfillment: Fulfillment): OrderShippedData {
  const options = storeOrdersOptions();

  return {
    to: order.email,
    subject: `Order #${order.number} has shipped`,
    orderId: order.id,
    fulfillmentId: fulfillment.id,
    userId: order.userId,
    storeName: options.storeName,
    number: order.number,

    // A carrier the package does not know by name is left out of the sentence.
    carrier: fulfillment.carrier === Carrier.Other ? "" : carrierName(fulfillment.carrier),
    lines: shippedLines(order, fulfillment),
    trackingNumber: fulfillment.trackingNumber,
    trackingUrl: fulfillment.trackingUrl,
    url: confirmationUrl(order),
    supportEmail: options.supportEmail,
  };
}
