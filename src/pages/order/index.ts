import { Request, Response } from "@elements/app";
import { allows, authorize, storeOrdersOptions } from "../../configure";
import { Order, StoreOrdersAction } from "../../models";
import { findOrderByNumber } from "../../orders";

/** What the page of one order shows. path is where the app routes the merchant pages. */
export interface OrderData {
  title: string;
  path: string;
  order: Order;

  /** Whether the app's authorize hook lets this person record a shipment, and refund. */
  canFulfill: boolean;
  canRefund: boolean;
}

/**
 * Loads the page of one order. It reads the order's number from
 * req.params.number and throws a not-found error when no order has it. It
 * has a route's signature, so it can call redirect() or set a status,
 * cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): OrderData {
  authorize(StoreOrdersAction.Read);

  const order = findOrderByNumber(Number(req.params.number));

  return {
    title: `Order #${order.number}`,
    path: storeOrdersOptions().path,
    order,
    canFulfill: allows(StoreOrdersAction.Fulfill),
    canRefund: allows(StoreOrdersAction.Refund),
  };
}
