import { Request, Response } from "@elements/app";
import { authorize, storeOrdersOptions } from "../../configure";
import { ShippingRate, StoreOrdersAction } from "../../models";
import { listShippingRates } from "../../rates";

/** What the shipping rates page shows. */
export interface ShippingRatesData {
  title: string;
  currency: string;
  rates: ShippingRate[];
}

/**
 * Loads the shipping rates page: every rate, in the order a checkout lists
 * them. It has a route's signature, so it can call redirect() or set a
 * status, cookie or header.
 *
 * @server
 */
export default function load(req: Request, res: Response): ShippingRatesData {
  authorize(StoreOrdersAction.ManageSettings);

  return {
    title: "Shipping Rates",
    currency: storeOrdersOptions().currency,
    rates: listShippingRates(),
  };
}
