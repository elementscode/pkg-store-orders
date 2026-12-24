import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import {
  FulfillmentStatus,
  OrderList,
  PaymentStatus,
  StoreOrdersAction,
  lastPage,
  pageNumber,
} from "../../models";
import { isFulfillmentStatus, isPaymentStatus, listOrders } from "../../orders";

/** How many orders one page of the list shows. */
export const ORDERS_PAGE_SIZE = 50;

/** The filters of the orders page. An empty string is no filter. */
export interface OrdersFilter {
  query: string;
  payment: string;
  fulfillment: string;
  fromDay: string;
  toDay: string;
}

/**
 * The link the orders page takes from the app: the page of one order, by
 * its number. The filters and the page number are a query string on the
 * page's own address, so they need no link.
 */
export interface OrdersLinks {
  order: (number: number) => string;
}

/** What the orders page shows. */
export interface OrdersData {
  title: string;
  filter: OrdersFilter;
  page: number;
  pageSize: number;
  list: OrderList;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function day(value: unknown): string {
  const given = text(value);

  if (given.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(given)) {
    return "";
  }

  // A day the calendar has: "2026-02-31" is written like one and is none.
  const at = new Date(`${given}T00:00:00Z`);

  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === given ? given : "";
}

/** The payment status a filter names, or none. */
export function paymentOf(value: string): PaymentStatus | undefined {
  return isPaymentStatus(value) ? value : undefined;
}

/** The fulfillment status a filter names, or none. */
export function fulfillmentOf(value: string): FulfillmentStatus | undefined {
  return isFulfillmentStatus(value) ? value : undefined;
}

/* One page of the orders the filters match, and how many match in all. */
function readPage(filter: OrdersFilter, page: number): OrderList {
  return listOrders({
    query: filter.query,
    payment: paymentOf(filter.payment),
    fulfillment: fulfillmentOf(filter.fulfillment),
    fromDay: filter.fromDay || undefined,
    toDay: filter.toDay || undefined,
    limit: ORDERS_PAGE_SIZE,
    offset: (page - 1) * ORDERS_PAGE_SIZE,
  });
}

/**
 * Loads the orders page: one page of orders, newest first. It reads the
 * query string: q (an order number, an email or a name), payment and
 * fulfillment (a status), from and to (days, "2026-12-01") and page. It has
 * a route's signature, so it can call redirect() or set a status, cookie or
 * header.
 *
 * @server
 */
export default function load(req: Request, res: Response): OrdersData {
  authorize(StoreOrdersAction.Read);

  const payment = text(req.query.payment);
  const fulfillment = text(req.query.fulfillment);

  const filter: OrdersFilter = {
    query: text(req.query.q),
    payment: isPaymentStatus(payment) ? payment : "",
    fulfillment: isFulfillmentStatus(fulfillment) ? fulfillment : "",
    fromDay: day(req.query.from),
    toDay: day(req.query.to),
  };

  let page = pageNumber(req.query.page);
  let list = readPage(filter, page);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.orders.length === 0 && list.total > 0) {
    page = lastPage(list.total, ORDERS_PAGE_SIZE);
    list = readPage(filter, page);
  }

  return {
    title: "Orders",
    filter,
    page,
    pageSize: ORDERS_PAGE_SIZE,
    list,
  };
}
