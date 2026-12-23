import { Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { CustomerList, StoreOrdersAction, lastPage, pageNumber } from "../../models";
import { customers } from "../../orders";

/** How many customers one page of the list shows. */
export const CUSTOMERS_PAGE_SIZE = 50;

/** What the customers page shows. path is where the app routes the merchant pages. */
export interface CustomersData {
  title: string;
  path: string;

  /** The path the app routes this page at, which its search and its pages link to. */
  url: string;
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
 * email or a name) and page from the query string, and the page's own path
 * from the request, because an app routes it where it likes. It has a route's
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
    path: options.path,
    url: `${req.basePath ?? ""}${req.parsedUrl.pathname}`,
    currency: options.currency,
    query,
    page,
    pageSize: CUSTOMERS_PAGE_SIZE,
    list,
  };
}
