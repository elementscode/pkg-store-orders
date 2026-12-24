/**
 * These tests commit for real, because they run several database
 * transactions at once on separate connections: inside a test's own
 * transaction there is one connection, and the calls would run one after
 * the other. The file runs while no other test file is running, and each
 * test deletes the order and the rates it committed.
 *
 * @test tx=false
 */
import { db, test, equal } from "@elements/app";
import { Carrier } from "./models";
import { findOrder } from "./orders";
import { fulfill, placeOrder, recordPayment } from "./services";
import {
  Place,
  addressIn,
  allowAll,
  makeEmail,
  makePlace,
  paymentOf,
  removeLeftovers,
  twoLines,
} from "./test-store";

const RACERS = 8;

function removePlace(place: Place): void {
  db.query`
    delete from storeOrders.shippingRates
    where countries = array[${place.country}]::text[]
      and (
        id = ${place.standard.id}
        or id = ${place.express.id}
        or name = 'Standard, no charge'
      )
  `;

  db.query`
    delete from storeOrders.taxRates
    where country = ${place.country}
      and region = ${place.region}
  `;
}

/* Deletes the orders of an email. A line that was shipped cannot be
   deleted, so the shipments go first. */
function removeOrders(email: string): void {
  db.query`
    delete from storeOrders.fulfillments
    where orderId in (
      select id
      from storeOrders.orders
      where email = ${email}
    )
  `;

  db.query`
    delete from storeOrders.orders
    where email = ${email}
  `;
}

/* Runs a racer and returns the error it threw, or null. */
async function errorOf(racer: () => Promise<unknown>): Promise<string | null> {
  try {
    await racer();
  } catch (error) {
    return String(error);
  }

  return null;
}

test("store orders under concurrency", () => {
  test("shipments of one order that name its lines in opposite orders, recorded at once, all finish", async () => {
    allowAll();
    removeLeftovers();

    const place = makePlace();
    const email = makeEmail();

    try {
      const order = placeOrder({
        userId: null,
        email,
        shipping: addressIn(place),
        shippingRateId: place.express.id,
        lines: twoLines().map((line) => ({ ...line, quantity: RACERS })),
      });

      // A shipment is recorded for a paid order.
      recordPayment(order.id, paymentOf(order), undefined, { notify: false });

      const forward = order.lines.map((line) => ({ lineId: line.id, quantity: 1 }));
      const backward = [...forward].reverse();

      // Writing a shipment's line locks the order's line it ships. Locked
      // in the order a shipment names them, a shipment that holds the first
      // line and one that holds the second each wait for the other.
      const errors = await Promise.all(Array.from({ length: RACERS }, (unused, at) => {
        return errorOf(async () => {
          return fulfill(order.id, {
            carrier: Carrier.Ups,
            lines: at % 2 === 0 ? forward : backward,
            notify: false,
          });
        });
      }));

      const after = findOrder(order.id);

      equal(errors.filter((error) => error !== null), []);
      equal(after.fulfillments.length, RACERS);
      equal(after.lines.map((line) => line.fulfilledQuantity), [RACERS, RACERS]);
    } finally {
      removeOrders(email);
      removePlace(place);
    }
  });
});
