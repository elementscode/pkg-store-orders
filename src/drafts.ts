import { db } from "@elements/app";
import { CheckoutDraft, CheckoutFields, MOST_ADDRESS_FIELD, MOST_CART_TOKEN, MOST_EMAIL } from "./models";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* A field as it is stored: the text as it was typed, or null when it is
   empty or longer than the field's maximum. A draft is saved while it is
   typed, so nothing here refuses a value that is not complete yet. */
function typed(value: unknown, most: number = MOST_ADDRESS_FIELD): string | null {
  return typeof value === "string" && value !== "" && value.length <= most ? value : null;
}

/* The id of a shipping rate, or null for a value that is not an id. The
   length is checked first, so the expression reads 36 characters at most. */
function rateId(value: unknown): string | null {
  return typeof value === "string" && value.length === 36 && UUID.test(value) ? value : null;
}

/**
 * Saves the checkout form of a cart as its shopper left it: the cart's one
 * draft is written, or changed when the cart has one. Every field is kept
 * as it was typed, so half an email address is saved. A field longer than
 * its maximum is not kept: MOST_EMAIL characters for the email address and
 * MOST_ADDRESS_FIELD for each other field. An empty cartToken, and one
 * longer than MOST_CART_TOKEN characters, saves nothing. userId is the
 * signed-in user who typed it, or null for a guest: the checkout shows the
 * draft back to that user only, and a guest's draft to a guest only.
 *
 * @server
 */
export function saveCheckoutDraft(
  cartToken: string,
  fields: CheckoutFields,
  userId: string | null = null,
): void {
  if (typed(cartToken, MOST_CART_TOKEN) === null) {
    return;
  }

  db.query`
    insert into storeOrders.checkoutDrafts (
      cartToken,
      userId,
      email,
      name,
      line1,
      line2,
      city,
      region,
      postalCode,
      country,
      shippingRateId
    ) values (
      ${cartToken},
      ${userId}::uuid,
      ${typed(fields?.email, MOST_EMAIL)},
      ${typed(fields?.name)},
      ${typed(fields?.line1)},
      ${typed(fields?.line2)},
      ${typed(fields?.city)},
      ${typed(fields?.region)},
      ${typed(fields?.postalCode)},
      ${typed(fields?.country)},
      ${rateId(fields?.shippingRateId)}
    )
    on conflict (cartToken) do update
    set
      userId = excluded.userId,
      email = excluded.email,
      name = excluded.name,
      line1 = excluded.line1,
      line2 = excluded.line2,
      city = excluded.city,
      region = excluded.region,
      postalCode = excluded.postalCode,
      country = excluded.country,
      shippingRateId = excluded.shippingRateId
  `;
}

/**
 * The draft of a cart's checkout form, or null when the cart has none. A
 * field that was not filled in is empty.
 *
 * @server
 */
export function findCheckoutDraft(cartToken: string): CheckoutDraft | null {
  const found = db.query<CheckoutDraft>`
    select
      userId,
      coalesce(email, '') as email,
      coalesce(name, '') as name,
      coalesce(line1, '') as line1,
      coalesce(line2, '') as line2,
      coalesce(city, '') as city,
      coalesce(region, '') as region,
      coalesce(postalCode, '') as postalCode,
      coalesce(country, '') as country,
      coalesce(shippingRateId::text, '') as shippingRateId,
      updatedAt
    from storeOrders.checkoutDrafts
    where cartToken = ${cartToken}
  `.all();

  return found.at(0) ?? null;
}

/**
 * Deletes the draft of a cart's checkout form. A cart with no draft changes
 * nothing.
 *
 * @server
 */
export function removeCheckoutDraft(cartToken: string): void {
  db.query`
    delete from storeOrders.checkoutDrafts
    where cartToken = ${cartToken}
  `;
}
