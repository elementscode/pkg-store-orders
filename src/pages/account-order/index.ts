import { NotFoundError, Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { CustomerOrder, StoreOrdersAction, customerOrderOf } from "../../models";
import { findOrderByNumber } from "../../orders";
import { signedInUserId } from "../account-orders";

/** What the page of one of the signed-in customer's orders shows. */
export interface AccountOrderData {
  title: string;

  /** Where the app routes the list of the customer's orders. */
  accountPath: string;
  order: CustomerOrder;
  supportEmail: string;
}

/**
 * Loads one order of the signed-in customer. It reads the order's number
 * from req.params.number. An order of another user, and a number no order
 * has, are the same not-found error, so the page does not say which
 * numbers exist. It has a route's signature, so it can call redirect() or
 * set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): AccountOrderData {
  authorize(StoreOrdersAction.ReadOwn);

  const options = storeOrdersOptions();
  const userId = signedInUserId();
  const order = findOrderByNumber(Number(req.params.number));

  if (order.userId !== userId) {
    throw new NotFoundError("No order has that number.");
  }

  return {
    title: `Order #${order.number}`,
    accountPath: options.accountPath,
    order: customerOrderOf(order),
    supportEmail: options.supportEmail,
  };
}
