import { Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { CustomerOrder, StoreOrdersAction, customerOrderOf } from "../../models";
import { findOrderByToken } from "../../orders";

/**
 * The link the confirmation page takes from the app: the shop, where
 * "Continue shopping" leads. Null in an app with no shop page: the button
 * is then not drawn.
 */
export interface ConfirmationLinks {
  shop: string | null;
}

/** What the confirmation page of an order shows. */
export interface ConfirmationData {
  title: string;
  order: CustomerOrder;
  storeName: string;
  supportEmail: string;
}

/**
 * Loads the confirmation page of an order. It reads the order's token from
 * req.params.token, so a guest with the link can open it, and throws a
 * not-found error when no order has that token. It has a route's signature,
 * so it can call redirect() or set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): ConfirmationData {
  authorize(StoreOrdersAction.Shop);

  const options = storeOrdersOptions();
  const order = findOrderByToken(String(req.params.token ?? ""));

  return {
    title: `Order #${order.number}`,
    order: customerOrderOf(order),
    storeName: options.storeName,
    supportEmail: options.supportEmail,
  };
}
