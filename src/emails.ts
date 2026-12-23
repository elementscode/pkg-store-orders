import { StoreOrdersOptions } from "./configure";
import {
  Carrier,
  Fulfillment,
  Order,
  OrderEmail,
  OrderLine,
  addressLines,
  carrierName,
  formatMoney,
} from "./models";

/** Text a person typed, safe to write into HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The address of an order's confirmation page, which a guest can open. */
export function confirmationUrl(order: Order, options: Required<StoreOrdersOptions>): string {
  return `${options.appUrl}${options.confirmationPath}/${order.token}`;
}

function lineName(line: OrderLine): string {
  if (line.variantTitle === "") {
    return line.title;
  }

  return `${line.title}, ${line.variantTitle}`;
}

/* One row of the table of lines: the name and quantity, then the amount. */
function lineRow(line: OrderLine, currency: string): string {
  const name = escapeHtml(lineName(line));
  const amount = formatMoney(line.amountCents, currency);

  return [
    "<tr>",
    `<td style="padding: 6px 0;">${name} &times; ${line.quantity}</td>`,
    `<td style="padding: 6px 0; text-align: right;">${amount}</td>`,
    "</tr>",
  ].join("");
}

function totalRow(label: string, cents: number, currency: string, strong: boolean): string {
  const weight = strong ? "font-weight: 600;" : "";
  const amount = formatMoney(cents, currency);

  return [
    "<tr>",
    `<td style="padding: 4px 0; ${weight}">${escapeHtml(label)}</td>`,
    `<td style="padding: 4px 0; text-align: right; ${weight}">${amount}</td>`,
    "</tr>",
  ].join("");
}

function totalsRows(order: Order): string {
  const rows = [
    totalRow("Subtotal", order.subtotalCents, order.currency, false),
    totalRow(`Shipping (${order.shippingRateName})`, order.shippingCents, order.currency, false),
  ];

  for (const tax of order.taxLines) {
    rows.push(totalRow(tax.name, tax.amountCents, order.currency, false));
  }

  rows.push(totalRow("Total", order.totalCents, order.currency, true));

  return rows.join("");
}

function totalsText(order: Order): string[] {
  const lines = [
    `Subtotal: ${formatMoney(order.subtotalCents, order.currency)}`,
    `Shipping (${order.shippingRateName}): ${formatMoney(order.shippingCents, order.currency)}`,
  ];

  for (const tax of order.taxLines) {
    lines.push(`${tax.name}: ${formatMoney(tax.amountCents, order.currency)}`);
  }

  lines.push(`Total: ${formatMoney(order.totalCents, order.currency)}`);

  return lines;
}

function supportHtml(options: Required<StoreOrdersOptions>): string {
  if (options.supportEmail === "") {
    return "";
  }

  const address = escapeHtml(options.supportEmail);

  return `<p>Questions about your order? Write to <a href="mailto:${address}">${address}</a>.</p>`;
}

function supportText(options: Required<StoreOrdersOptions>): string[] {
  if (options.supportEmail === "") {
    return [];
  }

  return ["", `Questions about your order? Write to ${options.supportEmail}.`];
}

/**
 * The email a customer gets when an order is paid: what was ordered, what
 * it cost, where it ships, and a link to the confirmation page.
 */
export function confirmationEmail(order: Order, options: Required<StoreOrdersOptions>): OrderEmail {
  const url = confirmationUrl(order, options);
  const address = addressLines(order.shipping);

  const html = [
    `<h1>Thank you for your order</h1>`,
    `<p>${escapeHtml(options.storeName)} received order #${order.number}.`,
    ` We will email you again when it ships.</p>`,
    `<table style="width: 100%; border-collapse: collapse;">`,
    order.lines.map((line) => lineRow(line, order.currency)).join(""),
    `</table>`,
    `<hr>`,
    `<table style="width: 100%; border-collapse: collapse;">`,
    totalsRows(order),
    `</table>`,
    `<h2>Ships to</h2>`,
    `<p>${address.map(escapeHtml).join("<br>")}</p>`,
    `<p><a class="button" href="${escapeHtml(url)}">View your order</a></p>`,
    supportHtml(options),
  ].join("");

  const text = [
    `Thank you for your order`,
    "",
    `${options.storeName} received order #${order.number}. We will email you again when it ships.`,
    "",
    ...order.lines.map((line) => {
      return `${lineName(line)} x ${line.quantity}: ${formatMoney(line.amountCents, order.currency)}`;
    }),
    "",
    ...totalsText(order),
    "",
    "Ships to",
    ...address,
    "",
    `View your order: ${url}`,
    ...supportText(options),
  ].join("\n");

  return {
    to: order.email,
    subject: `Order #${order.number} confirmed`,
    html,
    text,
    kind: "transactional",
    userId: order.userId ?? undefined,
    idempotencyKey: `store-order-confirmation:${order.id}`,
  };
}

/* The lines a shipment carries, with the quantity in it. */
function shippedLines(order: Order, fulfillment: Fulfillment): string[] {
  const shipped: string[] = [];

  for (const each of fulfillment.lines) {
    const line = order.lines.find((candidate) => candidate.id === each.lineId);

    if (line) {
      shipped.push(`${lineName(line)} x ${each.quantity}`);
    }
  }

  return shipped;
}

/**
 * The email a customer gets when a shipment is recorded: what is in it, the
 * carrier, the tracking number, and a tracking link for a carrier whose
 * tracking page is known.
 */
export function shippingEmail(
  order: Order,
  fulfillment: Fulfillment,
  options: Required<StoreOrdersOptions>,
): OrderEmail {
  const url = confirmationUrl(order, options);
  const shipped = shippedLines(order, fulfillment);

  // A carrier the package does not know by name is left out of the sentence.
  const carrier = fulfillment.carrier === Carrier.Other ? "" : carrierName(fulfillment.carrier);
  const by = carrier === "" ? "" : ` with ${carrier}`;
  const said = `${options.storeName} shipped these items of order #${order.number}${by}.`;

  const html: string[] = [
    `<h1>Your order is on its way</h1>`,
    `<p>${escapeHtml(said)}</p>`,
    `<ul>${shipped.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
  ];

  const text: string[] = ["Your order is on its way", "", said, "", ...shipped];

  if (fulfillment.trackingNumber) {
    html.push(`<p>Tracking number: ${escapeHtml(fulfillment.trackingNumber)}</p>`);
    text.push("", `Tracking number: ${fulfillment.trackingNumber}`);
  }

  if (fulfillment.trackingUrl) {
    const link = escapeHtml(fulfillment.trackingUrl);

    html.push(`<p><a class="button" href="${link}">Track the package</a></p>`);
    text.push(`Track the package: ${fulfillment.trackingUrl}`);
  }

  html.push(`<p><a href="${escapeHtml(url)}">View your order</a></p>`, supportHtml(options));
  text.push("", `View your order: ${url}`, ...supportText(options));

  return {
    to: order.email,
    subject: `Order #${order.number} has shipped`,
    html: html.join(""),
    text: text.join("\n"),
    kind: "transactional",
    userId: order.userId ?? undefined,
    idempotencyKey: `store-order-shipped:${fulfillment.id}`,
  };
}
