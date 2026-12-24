import { ValidationError, db } from "@elements/app";
import {
  MOST_ADDRESS_FIELD,
  Quote,
  QuoteInput,
  ShippingOption,
  ShippingRate,
  ShippingRateInput,
  TaxLine,
  TaxRate,
  TaxRateInput,
  taxOf,
} from "./models";

/** A country code as it is stored: two capital letters. */
export function countryCode(country: string): string {
  // The length is checked before the text is read: a country is two
  // letters, with the spaces a form may leave around them.
  const given = typeof country === "string" && country.length <= 16 ? country : "";
  const code = given.trim().toUpperCase();

  if (!/^[A-Z]{2}$/.test(code)) {
    throw new ValidationError("A country is a two letter code, such as US.");
  }

  return code;
}

/** A region code as it is stored, or null for none. */
export function regionCode(region: string | null | undefined): string | null {
  // A region longer than a part of an address can be is no region.
  const given = typeof region === "string" && region.length <= MOST_ADDRESS_FIELD ? region : "";
  const code = given.trim().toUpperCase();

  return code === "" ? null : code;
}

function checkCents(cents: number, name: string): void {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new ValidationError(`${name} is a whole number of cents, 0 or more.`);
  }
}

/**
 * Every shipping rate, in the order a checkout lists them.
 *
 * @server
 */
export function listShippingRates(): ShippingRate[] {
  return db.query<ShippingRate>`
    select
      id,
      name,
      countries,
      minOrderCents,
      maxOrderCents,
      priceCents,
      position,
      active
    from storeOrders.shippingRates
    order by
      position,
      priceCents,
      name
  `.all();
}

/**
 * Adds a shipping rate, or with an id, changes it. countries is a list of
 * two letter codes, and an empty list ships everywhere.
 *
 * @server
 */
export function saveShippingRate(input: ShippingRateInput): ShippingRate {
  const name = (input.name ?? "").trim();
  const countries = (input.countries ?? []).map(countryCode);
  const minOrderCents = input.minOrderCents ?? 0;
  const maxOrderCents = input.maxOrderCents ?? null;

  if (name === "") {
    throw new ValidationError("A shipping rate has a name.");
  }

  checkCents(input.priceCents, "A price");
  checkCents(minOrderCents, "The smallest order");

  if (maxOrderCents !== null) {
    checkCents(maxOrderCents, "The largest order");

    if (maxOrderCents < minOrderCents) {
      throw new ValidationError("The largest order cannot be under the smallest order.");
    }
  }

  if (input.id) {
    return db.query<ShippingRate>`
      update storeOrders.shippingRates
      set
        name = ${name},
        countries = ${countries}::text[],
        minOrderCents = ${minOrderCents},
        maxOrderCents = ${maxOrderCents},
        priceCents = ${input.priceCents},
        position = coalesce(${input.position ?? null}, position),
        active = coalesce(${input.active ?? null}, active)
      where id = ${input.id}
      returning
        id,
        name,
        countries,
        minOrderCents,
        maxOrderCents,
        priceCents,
        position,
        active
    `.firstOrThrow("No shipping rate has that id.");
  }

  return db.query<ShippingRate>`
    insert into storeOrders.shippingRates (
      name,
      countries,
      minOrderCents,
      maxOrderCents,
      priceCents,
      position,
      active
    ) values (
      ${name},
      ${countries}::text[],
      ${minOrderCents},
      ${maxOrderCents},
      ${input.priceCents},
      ${input.position ?? 0},
      ${input.active ?? true}
    )
    returning
      id,
      name,
      countries,
      minOrderCents,
      maxOrderCents,
      priceCents,
      position,
      active
  `.firstOrThrow();
}

/**
 * Removes a shipping rate. Orders placed with it keep their shipping line,
 * which is a copy.
 *
 * @server
 */
export function removeShippingRate(id: string): void {
  db.query`
    delete from storeOrders.shippingRates
    where id = ${id}
  `;
}

/**
 * Every tax rate, by country and region.
 *
 * @server
 */
export function listTaxRates(): TaxRate[] {
  return db.query<TaxRate>`
    select
      id,
      country,
      region,
      name,
      rateBasisPoints,
      appliesToShipping
    from storeOrders.taxRates
    order by
      country,
      region nulls first
  `.all();
}

/**
 * Adds a tax rate, or changes the one with the id or with the same country
 * and region, so a seed can save its rates at every start.
 *
 * @server
 */
export function saveTaxRate(input: TaxRateInput): TaxRate {
  const country = countryCode(input.country);
  const region = regionCode(input.region);
  const name = (input.name ?? "").trim();

  if (name === "") {
    throw new ValidationError("A tax rate has a name, such as Sales tax.");
  }

  if (
    !Number.isInteger(input.rateBasisPoints)
    || input.rateBasisPoints < 0
    || input.rateBasisPoints > 10000
  ) {
    throw new ValidationError("A tax rate is from 0% to 100%.");
  }

  if (input.id) {
    return db.query<TaxRate>`
      update storeOrders.taxRates
      set
        country = ${country},
        region = ${region},
        name = ${name},
        rateBasisPoints = ${input.rateBasisPoints},
        appliesToShipping = ${input.appliesToShipping ?? false}
      where id = ${input.id}
      returning
        id,
        country,
        region,
        name,
        rateBasisPoints,
        appliesToShipping
    `.firstOrThrow("No tax rate has that id.");
  }

  return db.query<TaxRate>`
    insert into storeOrders.taxRates (
      country,
      region,
      name,
      rateBasisPoints,
      appliesToShipping
    ) values (
      ${country},
      ${region},
      ${name},
      ${input.rateBasisPoints},
      ${input.appliesToShipping ?? false}
    )
    on conflict (country, region) do update
    set
      name = excluded.name,
      rateBasisPoints = excluded.rateBasisPoints,
      appliesToShipping = excluded.appliesToShipping
    returning
      id,
      country,
      region,
      name,
      rateBasisPoints,
      appliesToShipping
  `.firstOrThrow();
}

/**
 * Removes a tax rate. Orders placed under it keep their tax lines, which
 * are copies.
 *
 * @server
 */
export function removeTaxRate(id: string): void {
  db.query`
    delete from storeOrders.taxRates
    where id = ${id}
  `;
}

/* The active rates that ship an order of a subtotal to a country. */
function shippingOptionsFor(country: string, subtotalCents: number): ShippingOption[] {
  return db.query<ShippingOption>`
    select
      id,
      name,
      priceCents
    from storeOrders.shippingRates
    where active
      and (cardinality(countries) = 0 or ${country} = any(countries))
      and minOrderCents <= ${subtotalCents}
      and (maxOrderCents is null or maxOrderCents >= ${subtotalCents})
    order by
      position,
      priceCents,
      name
  `.all();
}

/**
 * Whether the merchant charges tax by region in a country: some tax rate of
 * the country names a region. An address there has a region, so the
 * region's rate is not avoided by leaving the region out.
 *
 * @server
 */
export function taxesByRegion(country: string): boolean {
  const found = db.query<{ id: string }>`
    select id
    from storeOrders.taxRates
    where country = ${country}
      and region is not null
    limit 1
  `.all();

  return found.length > 0;
}

/* The rates charged in a country and region: the country's, then the region's. */
function taxRatesFor(country: string, region: string | null): TaxRate[] {
  return db.query<TaxRate>`
    select
      id,
      country,
      region,
      name,
      rateBasisPoints,
      appliesToShipping
    from storeOrders.taxRates
    where country = ${country}
      and (region is null or region = ${region})
    order by region nulls first
  `.all();
}

/**
 * Prices an order before it is placed: the subtotal of its lines, the
 * shipping rates that ship it to the country, the shipping line, each tax
 * line and the total. A tax rate is charged on the lines and, when the rate
 * says so, on shipping, and is rounded once for the order.
 *
 * @server
 */
export function quote(input: QuoteInput): Quote {
  const country = countryCode(input.country);
  const region = regionCode(input.region);

  for (const line of input.lines) {
    checkCents(line.unitPriceCents, "A price");

    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new ValidationError("A quantity is a whole number, 1 or more.");
    }
  }

  const subtotalCents = input.lines.reduce(
    (sum, line) => sum + line.unitPriceCents * line.quantity,
    0,
  );

  const shippingOptions = shippingOptionsFor(country, subtotalCents);
  const asked = shippingOptions.find((option) => option.id === input.shippingRateId);
  const chosen = asked ?? shippingOptions[0] ?? null;
  const shippingCents = chosen ? chosen.priceCents : 0;

  const taxLines: TaxLine[] = taxRatesFor(country, region).map((rate) => {
    const taxed = subtotalCents + (rate.appliesToShipping ? shippingCents : 0);

    return {
      name: rate.name,
      rateBasisPoints: rate.rateBasisPoints,
      amountCents: taxOf(taxed, rate.rateBasisPoints),
    };
  });

  const taxCents = taxLines.reduce((sum, line) => sum + line.amountCents, 0);

  return {
    subtotalCents,
    shippingOptions,
    shippingCents,
    shippingRateId: chosen ? chosen.id : null,
    taxLines,
    taxCents,
    totalCents: subtotalCents + shippingCents + taxCents,
  };
}
