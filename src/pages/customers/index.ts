import { Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { CustomerList, StoreOrdersAction } from "../../models";
import { customers } from "../../orders";

/** How many customers one page of the list shows. */
export const CUSTOMERS_PAGE_SIZE = 50;

/** What the customers page shows. path is where the app routes the merchant pages. */
export interface CustomersData {
  title: string;
  path: string;
  currency: string;
  query: string;
  page: number;
  pageSize: number;
  list: CustomerList;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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
  const page = Math.max(Math.trunc(Number(text(req.query.page)) || 1), 1);

  return {
    title: "Customers",
    path: options.path,
    currency: options.currency,
    query,
    page,
    pageSize: CUSTOMERS_PAGE_SIZE,
    list: customers({
      query,
      limit: CUSTOMERS_PAGE_SIZE,
      offset: (page - 1) * CUSTOMERS_PAGE_SIZE,
    }),
  };
}
