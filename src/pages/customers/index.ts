import { Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { CustomerList, StoreOrdersAction, lastPage, pageNumber } from "../../models";
import { customers } from "../../orders";

/** How many customers one page of the list shows. */
export const CUSTOMERS_PAGE_SIZE = 50;

/**
 * The link the customers page takes from the app: the orders page searched
 * for a customer's email address, which the app writes as its route of
 * that page with the address as the `q` query parameter. The search and
 * the page number are a query string on the page's own address.
 */
export interface CustomersLinks {
  ordersOf: (email: string) => string;
}

/** What the customers page shows. */
export interface CustomersData {
  title: string;
  currency: string;
  query: string;
  page: number;
  pageSize: number;
  list: CustomerList;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/* One page of the customers a search matches, and how many match in all. */
function readPage(query: string, page: number): CustomerList {
  return customers({
    query,
    limit: CUSTOMERS_PAGE_SIZE,
    offset: (page - 1) * CUSTOMERS_PAGE_SIZE,
  });
}

/**
 * Loads the customers page: one page of customers, the one who spent most
 * first. A customer is the orders of one email address. It reads q (an
 * email or a name) and page from the query string. It has a route's
 * signature, so it can call redirect() or set a status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): CustomersData {
  authorize(StoreOrdersAction.Read);

  const options = storeOrdersOptions();
  const query = text(req.query.q);
  let page = pageNumber(req.query.page);
  let list = readPage(query, page);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.customers.length === 0 && list.total > 0) {
    page = lastPage(list.total, CUSTOMERS_PAGE_SIZE);
    list = readPage(query, page);
  }

  return {
    title: "Customers",
    currency: options.currency,
    query,
    page,
    pageSize: CUSTOMERS_PAGE_SIZE,
    list,
  };
}
