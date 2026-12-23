import type { Country } from "./models";

/* A list of regions written as "CA California|NY New York". */
function regionsOf(list: string): { code: string; name: string }[] {
  if (list === "") {
    return [];
  }

  return list.split("|").map((each) => {
    const space = each.indexOf(" ");

    return { code: each.slice(0, space), name: each.slice(space + 1) };
  });
}

const US_REGIONS = regionsOf(
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|" +
  "CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|" +
  "HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|" +
  "LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|" +
  "MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|" +
  "NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|" +
  "OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|" +
  "SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|" +
  "WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming",
);

const CA_REGIONS = regionsOf(
  "AB Alberta|BC British Columbia|MB Manitoba|NB New Brunswick|" +
  "NL Newfoundland and Labrador|NS Nova Scotia|NT Northwest Territories|NU Nunavut|" +
  "ON Ontario|PE Prince Edward Island|QC Quebec|SK Saskatchewan|YT Yukon",
);

const AU_REGIONS = regionsOf(
  "ACT Australian Capital Territory|NSW New South Wales|NT Northern Territory|" +
  "QLD Queensland|SA South Australia|TAS Tasmania|VIC Victoria|WA Western Australia",
);

/**
 * The countries an address form lists, with the states or provinces of the
 * ones whose addresses name one. A checkout shows the ones a shipping rate
 * ships to.
 */
export const COUNTRIES: Country[] = [
  { code: "US", name: "United States", regions: US_REGIONS },
  { code: "CA", name: "Canada", regions: CA_REGIONS },
  { code: "GB", name: "United Kingdom", regions: [] },
  { code: "AU", name: "Australia", regions: AU_REGIONS },
  { code: "NZ", name: "New Zealand", regions: [] },
  { code: "IE", name: "Ireland", regions: [] },
  { code: "DE", name: "Germany", regions: [] },
  { code: "FR", name: "France", regions: [] },
  { code: "NL", name: "Netherlands", regions: [] },
  { code: "BE", name: "Belgium", regions: [] },
  { code: "ES", name: "Spain", regions: [] },
  { code: "IT", name: "Italy", regions: [] },
  { code: "PT", name: "Portugal", regions: [] },
  { code: "AT", name: "Austria", regions: [] },
  { code: "CH", name: "Switzerland", regions: [] },
  { code: "SE", name: "Sweden", regions: [] },
  { code: "NO", name: "Norway", regions: [] },
  { code: "DK", name: "Denmark", regions: [] },
  { code: "FI", name: "Finland", regions: [] },
  { code: "JP", name: "Japan", regions: [] },
  { code: "SG", name: "Singapore", regions: [] },
  { code: "MX", name: "Mexico", regions: [] },
];

/** The name of a country with a code, or the code when the list has no such country. */
export function countryName(code: string): string {
  const found = COUNTRIES.find((country) => country.code === code);

  return found ? found.name : code;
}
