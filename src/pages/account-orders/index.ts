import { ForbiddenError, Request, Response } from "@elements/app";
import { authorize, currentUserId, storeOrdersOptions } from "../../configure";
import { OrderSummary, StoreOrdersAction } from "../../models";
import { ordersOfUser } from "../../orders";

/** One order in the signed-in customer's list. */
export interface AccountOrderRow {
  number: number;
  placedAt: Date;
  canceled: boolean;
  units: number;
  totalCents: number;
  currency: string;
  paymentStatus: OrderSummary["paymentStatus"];
  fulfillmentStatus: OrderSummary["fulfillmentStatus"];
}

/** What the page of the signed-in customer's orders shows. */
export interface AccountOrdersData {
  title: string;

  /** Where the app routes this page. One order is at `${accountPath}/:number`. */
  accountPath: string;
  orders: AccountOrderRow[];

  /** Where "Start shopping" leads. */
  shopUrl: string;
}

/** The id of the signed-in user, or a refusal when nobody is signed in. */
export function signedInUserId(): string {
  const userId = currentUserId();

  if (userId === null) {
    throw new ForbiddenError("Sign in to see your orders.");
  }

  return userId;
}

/**
 * Loads the orders of the signed-in customer, newest first. The user comes
 * from the app's `currentUserId` hook, and nobody signed in is refused. It
 * has a route's signature, so it can call redirect() or set a status,
 * cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): AccountOrdersData {
  authorize(StoreOrdersAction.ReadOwn);

  const options = storeOrdersOptions();

  const orders = ordersOfUser(signedInUserId()).map((order) => {
    return {
      number: order.number,
      placedAt: order.placedAt,
      canceled: order.canceledAt !== null,
      units: order.units,
      totalCents: order.totalCents,
      currency: order.currency,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
    };
  });

  return {
    title: "Your orders",
    accountPath: options.accountPath,
    orders,
    shopUrl: options.shopPath === "" ? "/" : options.shopPath,
  };
}
