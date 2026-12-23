import { NotFoundError, Request, Response, redirect } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { StoreOrdersAction } from "../../models";
import { confirmReturn } from "../../services";

/** What the page a payment returns to shows when the payment could not be confirmed. */
export interface CheckoutReturnData {
  title: string;

  /** Why the payment could not be confirmed. Empty when the browser was sent on. */
  message: string;

  /** The address of the order's confirmation page. */
  orderUrl: string;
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
 * `ref`, `id`), records the payment through confirmReturn, and redirects to
 * the confirmation page. When the payment cannot be confirmed it returns
 * the reason for the template to show.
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

  const data: CheckoutReturnData = {
    title: "Confirming your payment",
    message: "",
    orderUrl: `${options.confirmationPath}/${token}`,
    supportEmail: options.supportEmail,
  };

  try {
    confirmReturn(token, referenceOf(req.query));
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    data.message = "We could not confirm your payment.";

    return data;
  }

  redirect(data.orderUrl);

  return data;
}
