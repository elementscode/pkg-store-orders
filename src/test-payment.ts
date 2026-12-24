import { AppError, isDeployMachine } from "@elements/app";
import { hasPaymentHooks } from "./configure";
import { Order, PaidResult, PaymentMode, TEST_VENDOR } from "./models";

/**
 * The package's test payment: what stands in for a payment vendor while an
 * app passes no payment hooks, so a person checks out from end to end with
 * no key and no card. It records the payment through recordPayment, with
 * "test" as the vendor, so the same rows are written and the same hooks are
 * called as for a card payment. It is open only on a development machine.
 */

/**
 * The app passes no payment hooks and runs on a deploy machine, where the
 * test payment is closed. Starting a payment throws it, so a deployed app
 * never marks an order paid with no money taken.
 */
export class NoPaymentProviderError extends AppError {
  readonly safe = true;
  readonly statusCode = 503;

  constructor() {
    super("No payment provider is set up, so an order cannot be paid yet.");
    this.name = "NoPaymentProviderError";
  }
}

/**
 * How orders are paid, for an app that did or did not pass payment hooks,
 * on a deploy machine or not. It reads nothing, so a test asks it about
 * every case on any machine.
 */
export function paymentModeOf(hasHooks: boolean, deployMachine: boolean): PaymentMode {
  if (hasHooks) {
    return PaymentMode.Vendor;
  }

  return deployMachine ? PaymentMode.None : PaymentMode.Test;
}

/**
 * How this app's orders are paid now: through its payment hooks, through
 * the test payment, or not at all. The functions that start, confirm and
 * record a payment take the mode as an argument and ask this when they are
 * given none.
 *
 * @server
 */
export function paymentMode(): PaymentMode {
  return paymentModeOf(hasPaymentHooks(), isDeployMachine());
}

/**
 * Whether the test payment takes payments: the app passed no payment hooks,
 * and it runs on a development machine. On a deploy machine it is closed
 * whatever the environment is named.
 *
 * @server
 */
export function testPaymentOpen(mode: PaymentMode = paymentMode()): boolean {
  return mode === PaymentMode.Test;
}

/**
 * The vendorId of the test payment of an order. An order has one, so two
 * presses of Pay record one payment.
 */
export function testPaymentId(orderId: string): string {
  return `${TEST_VENDOR}_${orderId}`;
}

/** The test payment of an order's whole total, with no fee, as recordPayment takes it. */
export function testPaymentOf(order: Order, at: Date = new Date()): PaidResult {
  return {
    paid: true,
    vendor: TEST_VENDOR,
    vendorId: testPaymentId(order.id),
    amountCents: order.totalCents,
    feeCents: 0,
    paidAt: at,
  };
}
