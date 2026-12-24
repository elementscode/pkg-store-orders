import { Request, Response } from "@elements/app";
import { allows, authorize } from "../../configure";
import { MerchantOrder, StoreOrdersAction, merchantOrderOf } from "../../models";
import { findOrderByNumber } from "../../orders";

/**
 * The links the page of one order takes from the app: the orders page, and
 * the orders page searched for a customer's email address, which the app
 * writes as its route of that page with the address as the `q` query
 * parameter.
 */
export interface OrderLinks {
  orders: string;
  ordersOf: (email: string) => string;
}

/**
 * What the page of one order shows. order is the order without its token,
 * which is the shopper's.
 */
export interface OrderData {
  title: string;
  order: MerchantOrder;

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
    order: merchantOrderOf(order),
    canFulfill: order.paidAt !== null && allows(StoreOrdersAction.Fulfill),
    canRefund: allows(StoreOrdersAction.Refund),
  };
}
