import { Sql, db, sql, test, assert, equal, throws } from "@elements/app";
import {
  AddressKind,
  CARRIERS,
  Carrier,
  FULFILLMENT_STATUSES,
  OrderEventKind,
  PAYMENT_STATUSES,
} from "./models";
import { saveShippingRate, saveTaxRate } from "./rates";
import { fulfill, refund } from "./services";
import { allowAll, makeOrder, makePaidOrder, makePlace } from "./test-store";

const EVENT_KINDS = [
  OrderEventKind.Placed,
  OrderEventKind.Paid,
  OrderEventKind.Fulfilled,
  OrderEventKind.Refunded,
  OrderEventKind.Canceled,
  OrderEventKind.EmailSent,
  OrderEventKind.Note,
];

/* True when the database refused the statement with a constraint or a trigger. */
function refused(run: () => unknown, words: string): void {
  const error = throws(run);

  assert(error.message.includes(words), `expected "${words}", got ${error}`);
}

test("schema", () => {
  test("every label of each enum type round trips", () => {
    allowAll();

    const order = makeOrder(makePlace());

    for (const kind of [AddressKind.Shipping, AddressKind.Billing]) {
      const row = db.query<{ kind: string }>`
        select ${kind}::storeOrders.addressKind as kind
      `.firstOrThrow();

      equal(row.kind, kind);
    }

    for (const carrier of CARRIERS) {
      const row = db.query<{ carrier: string }>`
        insert into storeOrders.fulfillments (
          orderId,
          carrier
        ) values (
          ${order.id},
          ${carrier}::storeOrders.carrier
        )
        returning carrier
      `.firstOrThrow();

      equal(row.carrier, carrier);
    }

    for (const kind of EVENT_KINDS) {
      const row = db.query<{ kind: string }>`
        insert into storeOrders.events (
          orderId,
          kind
        ) values (
          ${order.id},
          ${kind}::storeOrders.orderEventKind
        )
        returning kind
      `.firstOrThrow();

      equal(row.kind, kind);
    }

    for (const status of PAYMENT_STATUSES) {
      const row = db.query<{ status: string }>`
        select ${status}::storeOrders.paymentStatus as status
      `.firstOrThrow();

      equal(row.status, status);
    }

    for (const status of FULFILLMENT_STATUSES) {
      const row = db.query<{ status: string }>`
        select ${status}::storeOrders.fulfillmentStatus as status
      `.firstOrThrow();

      equal(row.status, status);
    }
  });

  test("a label that is not in an enum type is refused", () => {
    refused(() => db.query`select 'drone'::storeOrders.carrier`, "carrier");
  });

  test("an order's payment columns are all set or all null", () => {
    allowAll();

    const order = makeOrder(makePlace());

    refused(() => {
      db.query`
        update storeOrders.orders
        set paidAt = now()
        where id = ${order.id}
      `;
    }, "orders_payment");
  });

  test("a paid order cannot be canceled", () => {
    allowAll();

    const order = makePaidOrder(makePlace());

    refused(() => {
      db.query`
        update storeOrders.orders
        set canceledAt = now()
        where id = ${order.id}
      `;
    }, "orders_canceled_unpaid");
  });

  test("one payment at a vendor pays one order", () => {
    allowAll();

    const place = makePlace();
    const paid = makePaidOrder(place);
    const other = makeOrder(place);

    refused(() => {
      db.query`
        update storeOrders.orders
        set
          paidAt = now(),
          paidCents = 100,
          processorFeeCents = 0,
          vendor = ${paid.vendor},
          vendorId = ${paid.vendorId}
        where id = ${other.id}
      `;
    }, "orders_vendor_id");
  });

  test("a line has a quantity above zero and a price of zero or more", () => {
    allowAll();

    const order = makeOrder(makePlace());
    const line = order.lines[0];

    refused(() => {
      db.query`
        update storeOrders.lines
        set quantity = 0
        where id = ${line.id}
      `;
    }, "quantity");

    refused(() => {
      db.query`
        update storeOrders.lines
        set unitPriceCents = -1
        where id = ${line.id}
      `;
    }, "unit_price_cents");
  });

  test("an order has one address of each kind, with a two letter country", () => {
    allowAll();

    const order = makeOrder(makePlace());

    refused(() => {
      db.query`
        insert into storeOrders.addresses (
          orderId,
          kind,
          name,
          line1,
          city,
          postalCode,
          country
        ) values (
          ${order.id},
          'shipping',
          'Ada Moss',
          '12 Kiln Lane',
          'Portland',
          '97201',
          'US'
        )
      `;
    }, "addresses_order_kind");

    refused(() => {
      db.query`
        update storeOrders.addresses
        set country = 'usa'
        where orderId = ${order.id}
      `;
    }, "country");
  });

  test("the database refuses fulfilling more of a line than was ordered", () => {
    allowAll();

    const order = makePaidOrder(makePlace());
    const mug = order.lines[0];
    const first = fulfill(order.id, { carrier: Carrier.Ups, notify: false });

    refused(() => {
      db.query`
        insert into storeOrders.fulfillmentLines (
          fulfillmentId,
          lineId,
          quantity
        ) values (
          ${first.id},
          ${mug.id},
          1
        )
      `;
    }, "fulfillment_lines_line");

    const second = db.query<{ id: string }>`
      insert into storeOrders.fulfillments (
        orderId,
        carrier
      ) values (
        ${order.id},
        'ups'
      )
      returning id
    `.firstOrThrow();

    refused(() => {
      db.query`
        insert into storeOrders.fulfillmentLines (
          fulfillmentId,
          lineId,
          quantity
        ) values (
          ${second.id},
          ${mug.id},
          1
        )
      `;
    }, "than was ordered less refunded");
  });

  test("the database refuses a fulfillment line and a refund line of another order's line", () => {
    allowAll();

    const place = makePlace();
    const order = makePaidOrder(place);
    const other = makePaidOrder(place);

    const fulfillment = db.query<{ id: string }>`
      insert into storeOrders.fulfillments (
        orderId,
        carrier
      ) values (
        ${order.id},
        'other'
      )
      returning id
    `.firstOrThrow();

    const refund = db.query<{ id: string }>`
      insert into storeOrders.refunds (
        orderId,
        amountCents,
        restocked
      ) values (
        ${order.id},
        100,
        false
      )
      returning id
    `.firstOrThrow();

    refused(() => {
      db.query`
        insert into storeOrders.fulfillmentLines (
          fulfillmentId,
          lineId,
          quantity
        ) values (
          ${fulfillment.id},
          ${other.lines[0].id},
          1
        )
      `;
    }, "lines of its own order");

    refused(() => {
      db.query`
        insert into storeOrders.refundLines (
          refundId,
          lineId,
          quantity
        ) values (
          ${refund.id},
          ${other.lines[0].id},
          1
        )
      `;
    }, "lines of its own order");
  });

  test("the database refuses refunds above what was paid, of an unpaid order, and of more units than ordered", () => {
    allowAll();

    const place = makePlace();
    const paid = makePaidOrder(place);
    const unpaid = makeOrder(place);

    refused(() => {
      db.query`
        insert into storeOrders.refunds (
          orderId,
          amountCents,
          restocked
        ) values (
          ${paid.id},
          ${paid.totalCents + 1},
          false
        )
      `;
    }, "cannot be more than was paid");

    refused(() => {
      db.query`
        insert into storeOrders.refunds (
          orderId,
          amountCents,
          restocked
        ) values (
          ${unpaid.id},
          100,
          false
        )
      `;
    }, "not paid");

    const refund = db.query<{ id: string }>`
      insert into storeOrders.refunds (
        orderId,
        amountCents,
        restocked
      ) values (
        ${paid.id},
        100,
        false
      )
      returning id
    `.firstOrThrow();

    refused(() => {
      db.query`
        insert into storeOrders.refundLines (
          refundId,
          lineId,
          quantity
        ) values (
          ${refund.id},
          ${paid.lines[1].id},
          2
        )
      `;
    }, "than was ordered");
  });

  test("a shipping rate's largest order is not under its smallest", () => {
    const rate = saveShippingRate({ name: "Standard", countries: ["XA"], priceCents: 500 });

    refused(() => {
      db.query`
        update storeOrders.shippingRates
        set
          minOrderCents = 500,
          maxOrderCents = 100
        where id = ${rate.id}
      `;
    }, "shipping_rates_range");
  });

  test("a country and region has one tax rate, and so does a country with no region", () => {
    const region = crypto.randomUUID().slice(0, 8).toUpperCase();

    saveTaxRate({ country: "XB", region, name: "Sales tax", rateBasisPoints: 500 });

    refused(() => {
      db.query`
        insert into storeOrders.taxRates (
          country,
          region,
          name,
          rateBasisPoints
        ) values (
          'XB',
          ${region},
          'Sales tax',
          600
        )
      `;
    }, "tax_rates_place");

    refused(() => {
      db.query`
        insert into storeOrders.taxRates (
          country,
          name,
          rateBasisPoints
        ) values
          ('XQ', 'VAT', 2000),
          ('XQ', 'VAT', 2100)
      `;
    }, "tax_rates_place");

    refused(() => {
      db.query`
        insert into storeOrders.taxRates (
          country,
          name,
          rateBasisPoints
        ) values (
          'XQ',
          'VAT',
          10001
        )
      `;
    }, "rate_basis_points");
  });

  test("a cart has one checkout draft, and a field of a draft is text or null", () => {
    const cartToken = `cart-${crypto.randomUUID()}`;

    db.query`
      insert into storeOrders.checkoutDrafts (
        cartToken,
        city
      ) values (
        ${cartToken},
        'Portland'
      )
    `;

    refused(() => {
      db.query`
        insert into storeOrders.checkoutDrafts (
          cartToken
        ) values (
          ${cartToken}
        )
      `;
    }, "checkout_drafts_cart_token");

    refused(() => {
      db.query`
        update storeOrders.checkoutDrafts
        set city = ''
        where cartToken = ${cartToken}
      `;
    }, "city_check");

    // The update asks for a day in 2001, and the trigger writes the time of
    // the update over it.
    const touched = db.query<{ updatedAt: Date }>`
      update storeOrders.checkoutDrafts
      set updatedAt = '2001-01-01T00:00:00Z'
      where cartToken = ${cartToken}
      returning updatedAt
    `.firstOrThrow();

    assert(touched.updatedAt.getFullYear() > 2001, "updatedAt is set by its trigger");
  });

  test("an update of a row of every table of an order sets updatedAt", () => {
    allowAll();

    const order = makePaidOrder(makePlace());
    const line = order.lines[0];

    fulfill(order.id, { carrier: Carrier.Ups, lines: [{ lineId: line.id, quantity: 1 }] });
    refund(order.id, {
      lines: [{ lineId: order.lines[1].id, quantity: 1 }],
      reason: "",
      restock: false,
    });

    const ofOrder = sql`orderId = ${order.id}`;
    const ofLine = sql`lineId in (${line.id}, ${order.lines[1].id})`;

    const tables: [string, Sql, Sql][] = [
      ["addresses", sql`storeOrders.addresses`, ofOrder],
      ["lines", sql`storeOrders.lines`, ofOrder],
      ["taxLines", sql`storeOrders.taxLines`, ofOrder],
      ["fulfillments", sql`storeOrders.fulfillments`, ofOrder],
      ["fulfillmentLines", sql`storeOrders.fulfillmentLines`, ofLine],
      ["refunds", sql`storeOrders.refunds`, ofOrder],
      ["refundLines", sql`storeOrders.refundLines`, ofLine],
      ["events", sql`storeOrders.events`, ofOrder],
    ];

    // The update asks for a day in 2001. The trigger writes the time of the
    // update over it, so a row that still says 2001 has no trigger.
    for (const [name, table, where] of tables) {
      const rows = db.query<{ updatedAt: Date; createdAt: Date }>`
        update ${table}
        set updatedAt = '2001-01-01T00:00:00Z'
        where ${where}
        returning
          updatedAt,
          createdAt
      `.all();

      assert(rows.length > 0, `${name} has a row of the order`);

      for (const row of rows) {
        assert(row.updatedAt.getFullYear() > 2001, `${name}.updatedAt is set by its trigger`);
        assert(row.createdAt.getFullYear() > 2001, `${name}.createdAt has a default`);
      }
    }
  });
});
