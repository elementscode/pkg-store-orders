import { AuthError, Request, Response } from "@elements/app";
import { authorize, currentUserId } from "../../configure";
import { OrderList, OrderSummary, StoreOrdersAction, lastPage, pageNumber } from "../../models";
import { listOrders } from "../../orders";

/** How many orders one page of the customer's list shows. */
export const ACCOUNT_ORDERS_PAGE_SIZE = 20;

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

/**
 * The links the page of the signed-in customer's orders takes from the
 * app: the page of one of the customer's orders, by its number, and the
 * shop, where "Start shopping" leads. The page number is a query string on
 * the page's own address. `shop` is null in an app with no shop page: the
 * button is then not drawn.
 */
export interface AccountOrdersLinks {
  order: (number: number) => string;
  shop: string | null;
}

/** What the page of the signed-in customer's orders shows. */
export interface AccountOrdersData {
  title: string;

  /** One page of the customer's orders, and how many they have in all. */
  orders: AccountOrderRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** The id of the signed-in user. Throws an AuthError when nobody is signed in. */
export function signedInUserId(): string {
  const userId = currentUserId();

  if (userId === null) {
    throw new AuthError();
  }

  return userId;
}

/* One page of a user's orders, and how many the user has in all. */
function readPage(userId: string, page: number): OrderList {
  return listOrders({
    userId,
    limit: ACCOUNT_ORDERS_PAGE_SIZE,
    offset: (page - 1) * ACCOUNT_ORDERS_PAGE_SIZE,
  });
}

/**
 * Loads one page of the orders of the signed-in customer, newest first. It
 * reads page from the query string. The user comes from the app's
 * `currentUserId` hook, and nobody signed in is refused. It has a route's
 * signature, so it can call redirect() or set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): AccountOrdersData {
  authorize(StoreOrdersAction.ReadOwn);

  const userId = signedInUserId();
  let page = pageNumber(req.query.page);
  let list = readPage(userId, page);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.orders.length === 0 && list.total > 0) {
    page = lastPage(list.total, ACCOUNT_ORDERS_PAGE_SIZE);
    list = readPage(userId, page);
  }

  const orders = list.orders.map((order) => {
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
    orders,
    total: list.total,
    page,
    pageSize: ACCOUNT_ORDERS_PAGE_SIZE,
  };
}
