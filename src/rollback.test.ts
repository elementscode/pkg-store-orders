/** @test tx=false */

import { ForbiddenError, db, session, test, assert, equal } from "@elements/app";
import { configure } from "./configure";
import { Carrier, OrderEventKind, PaymentStatus } from "./models";
import { findOrder, listOrders } from "./orders";
import { fulfillOrder } from "./rpc";
import { placeOrder, recordPayment } from "./services";
import { Place, addressIn, makeEmail, makeOrder, makePlace, paymentOf, removeLeftovers, twoLines } from "./test-store";

/* This file's tests commit, because a rollback inside a test's own
   transaction would prove nothing: each test checks that a hook that
   rejects left no row behind, then removes the rows it did commit. */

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

function removeOrders(email: string): void {
  db.query`
    delete from storeOrders.orders
    where email = ${email}
  `;
}

/* Runs a call that must reject, and returns its error. */
async function rejection(run: () => unknown): Promise<Error | null> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }

  return null;
}

test("hooks that reject", () => {
  test("an async onPlaced that rejects refuses the order, and no order is written", async () => {
    removeLeftovers();

    configure({}, {
      authorize: () => true,
      onPlaced: async () => {
        throw new Error("out of stock");
      },
    });

    const place = makePlace();
    const email = makeEmail();

    try {
      const error = await rejection(() => {
        return placeOrder({
          userId: null,
          email,
          shipping: addressIn(place),
          shippingRateId: place.standard.id,
          lines: twoLines(),
        });
      });

      equal(error?.message, "out of stock");
      equal(listOrders({ email }).total, 0);
    } finally {
      removeOrders(email);
      removePlace(place);
    }
  });

  test("an async onPaid that rejects leaves the order unpaid, with no paid event", async () => {
    configure({}, {
      authorize: () => true,
      onPaid: async () => {
        throw new Error("the stock could not be committed");
      },
    });

    const place = makePlace();
    const email = makeEmail();

    try {
      const order = makeOrder(place, email);
      const error = await rejection(() => recordPayment(order.id, paymentOf(order)));
      const after = findOrder(order.id);

      equal(error?.message, "the stock could not be committed");
      equal(after.paymentStatus, PaymentStatus.Pending);
      equal(after.paidAt, null);
      equal(after.events.map((event) => event.kind), [OrderEventKind.Placed]);
    } finally {
      removeOrders(email);
      removePlace(place);
    }
  });

  test("an async authorize that rejects refuses the rpc, and nothing is written", async () => {
    configure({}, { authorize: () => true });

    const place = makePlace();
    const email = makeEmail();

    try {
      const placed = makeOrder(place, email);
      const order = recordPayment(placed.id, paymentOf(placed));
      let fulfilled = 0;

      session.login(crypto.randomUUID());

      configure({}, {
        authorize: async () => {
          throw new ForbiddenError("no");
        },
        onFulfilled: () => {
          fulfilled += 1;
        },
      });

      const error = await rejection(() => fulfillOrder(order.id, { carrier: Carrier.Ups }));
      const after = findOrder(order.id);

      assert(error instanceof ForbiddenError, `got ${error}`);
      equal(after.fulfillments, []);
      equal(fulfilled, 0);
      equal(after.events.some((event) => event.kind === OrderEventKind.Fulfilled), false);
    } finally {
      removeOrders(email);
      removePlace(place);
    }
  });
});
