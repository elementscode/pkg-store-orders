import { NotFoundError, Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { StoreOrdersAction } from "../../models";
import { confirmReturn } from "../../services";

/**
 * The link the checkout-return page takes from the app: the confirmation
 * page of an order, by the order's token.
 */
export interface CheckoutReturnLinks {
  order: (token: string) => string;
}

/**
 * What the page a payment returns to found. The app's route reads
 * `confirmed`: when it is true the route redirects to its confirmation page
 * for `token`, and when it is false it shows the template.
 */
export interface CheckoutReturnData {
  title: string;

  /** Whether the order is paid: the payment was recorded now, or had already been. */
  confirmed: boolean;

  /** Why the payment could not be confirmed. Empty when it was. */
  message: string;

  /** The order's token, which the app joins to its route of the confirmation page. */
  token: string;
  supportEmail: string;
}

/* The names a payment vendor's reference can arrive under, in the order
   they are looked for. `reference` is the one the startPayment hook is
   asked to use. */
const REFERENCE_NAMES = ["reference", "session_id", "payment_intent", "payment", "ref", "id"];

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function referenceOf(query: Request["query"]): string {
  for (const name of REFERENCE_NAMES) {
    const value = text(query[name]);

    if (value !== "") {
      return value;
    }
  }

  return "";
}

/**
 * Loads the page the payment vendor sends the shopper back to. It reads the
 * order's token from the `order` query parameter and the vendor's id of the
 * payment from `reference` (or `session_id`, `payment_intent`, `payment`,
 * `ref`, `id`) and records the payment through confirmReturn. It redirects
 * nowhere: it returns `confirmed` and the order's `token`, and the app's
 * route redirects to its own confirmation page. When the payment cannot be
 * confirmed it returns the reason for the template to show.
 *
 * @server
 */
export default function load(req: Request, res: Response): CheckoutReturnData {
  authorize(StoreOrdersAction.Shop);

  const options = storeOrdersOptions();
  const token = text(req.query.order);

  if (token === "") {
    throw new NotFoundError("No order has that link.");
  }

  // The order is confirmed only when it is paid: the payment was recorded
  // now, or had been. An address with no reference, a reference the vendor
  // does not know and a payment that is not the order's all leave it false.
  const data: CheckoutReturnData = {
    title: "Confirming Your Payment",
    confirmed: false,
    message: "We could not confirm your payment.",
    token,
    supportEmail: options.supportEmail,
  };

  try {
    const order = confirmReturn(token, referenceOf(req.query));

    if (order.paidAt !== null) {
      data.confirmed = true;
      data.message = "";
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }
  }

  return data;
}
