import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { COUNTRIES, Country, StoreOrdersAction, TaxRate } from "../../models";
import { listTaxRates } from "../../rates";

/** What the tax rates page shows. */
export interface TaxRatesData {
  title: string;
  rates: TaxRate[];

  /** The countries the country select of a row lists. */
  countries: Country[];
}

/**
 * Loads the tax rates page: every rate, by country and region. It has a
 * route's signature, so it can call redirect() or set a status, cookie or
 * header.
 *
 * @server
 */
export default function load(req: Request, res: Response): TaxRatesData {
  authorize(StoreOrdersAction.ManageSettings);

  return {
    title: "Tax Rates",
    rates: listTaxRates(),
    countries: COUNTRIES,
  };
}
