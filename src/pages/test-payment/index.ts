import { NotFoundError, Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { StoreOrdersAction, TaxLine } from "../../models";
import { findOrderByToken } from "../../orders";
import { testPaymentOpen } from "../../test-payment";

/** One line of the order being paid, as the test payment page lists it. */
export interface TestPaymentLine {
  id: string;
  title: string;
  variantTitle: string;
  quantity: number;
  amountCents: number;
}

/**
 * What the test payment page shows: the order a shopper is about to pay
 * with no card. title is the page's title, for the app's <title>. token is
 * the order's token, which Pay sends back and the links are built from.
 * paid is whether the order is paid already: the page then has no Pay
 * button and links to the order.
 */
export interface TestPaymentData {
  title: string;
  token: string;
  number: number;
  email: string;
  currency: string;
  lines: TestPaymentLine[];
  subtotalCents: number;
  shippingCents: number;
  shippingRateName: string;
  taxLines: TaxLine[];
  totalCents: number;
  paid: boolean;
}

/**
 * The links of the test payment page, which the app's page passes as
 * `links`. paid is where the shopper lands after Pay: the app's route of
 * the checkout-return page with the order's token as the `order` query
 * parameter, as a payment vendor's success address is. canceled is where
 * Cancel leads: the app's route of the checkout page with the token as
 * `canceled`, as a vendor's cancel address is.
 */
export interface TestPaymentLinks {
  paid: (token: string) => string;
  canceled: (token: string) => string;
}

/**
 * Loads the test payment page for the order whose token is
 * `req.params.token`, so the app's route for it has a `:token` segment. The
 * page exists only while the test payment is open: in an app that passed
 * payment hooks, and on a deploy machine, it throws a NotFoundError. It
 * throws one too for a token no order has and for an order that was
 * canceled. It has a route's signature, so an app's route passes its own
 * req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): TestPaymentData {
  authorize(StoreOrdersAction.Shop);

  if (!testPaymentOpen()) {
    throw new NotFoundError();
  }

  const order = findOrderByToken(String(req.params?.token ?? ""));

  if (order.canceledAt !== null) {
    throw new NotFoundError();
  }

  return {
    title: "Test Payment",
    token: order.token,
    number: order.number,
    email: order.email,
    currency: order.currency,
    lines: order.lines.map((line) => {
      return {
        id: line.id,
        title: line.title,
        variantTitle: line.variantTitle,
        quantity: line.quantity,
        amountCents: line.amountCents,
      };
    }),
    subtotalCents: order.subtotalCents,
    shippingCents: order.shippingCents,
    shippingRateName: order.shippingRateName,
    taxLines: order.taxLines,
    totalCents: order.totalCents,
    paid: order.paidAt !== null,
  };
}
