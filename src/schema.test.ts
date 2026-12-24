import { Sql, db, sql, test, assert, equal, throws } from "@elements/app";
import {
  AddressKind,
  CARRIERS,
  Carrier,
  FulfillmentStatus,
  OrderEventKind,
  PaymentStatus,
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

/*
 * Each column that holds one of a list of values: the column, its check
 * constraint under the name Postgres stores, which is the migration's name
 * in snake_case, and the TypeScript enum that is the list.
 */
const VALUE_COLUMNS = [
  {
    column: "storeOrders.addresses.kind",
    constraint: "addresses_kind_check",
    values: Object.values(AddressKind) as string[],
  },
  {
    column: "storeOrders.fulfillments.carrier",
    constraint: "fulfillments_carrier_check",
    values: Object.values(Carrier) as string[],
  },
  {
    column: "storeOrders.events.kind",
    constraint: "events_kind_check",
    values: Object.values(OrderEventKind) as string[],
  },
];

/*
 * Each status the orderTotals view computes: the view's column under the
 * name Postgres stores, and the TypeScript enum that is the list. A view
 * has no check constraint, so the values are read from its definition.
 */
const VIEW_COLUMNS = [
  {
    column: "payment_status",
    values: Object.values(PaymentStatus) as string[],
  },
  {
    column: "fulfillment_status",
    values: Object.values(FulfillmentStatus) as string[],
  },
];

/*
 * The values each check constraint of the package's tables allows, by the
 * constraint's stored name, in the order the migration lists them. The
 * tables are named in the query, because Elements converts a name written
 * in the SQL and passes a ${} value as it is.
 */
function allowedValues(): Record<string, string[]> {
  const rows = db.query<{ name: string; definition: string }>`
    select
      held.conname as name,
      pg_get_constraintdef(held.oid) as definition
    from pg_constraint as held
    where
      held.contype = 'c'
      and held.conrelid in (
        'storeOrders.addresses'::regclass,
        'storeOrders.fulfillments'::regclass,
        'storeOrders.events'::regclass
      )
  `.all();

  const allowed: Record<string, string[]> = {};

  for (const row of rows) {
    allowed[row.name] = [...row.definition.matchAll(/'((?:[^']|'')*)'::text/g)].map((found) => found[1]);
  }

  return allowed;
}

/*
 * The values the orderTotals view can give one of its status columns: the
 * text values of the case expression Postgres stores for the column.
 */
function computedValues(column: string): string[] {
  const view = db.query<{ definition: string }>`
    select pg_get_viewdef('storeOrders.orderTotals'::regclass) as definition
  `.firstOrThrow().definition;

  const computed = new RegExp(`CASE((?:(?!CASE)[\\s\\S])*?)END AS ${column}\\b`).exec(view);

  if (!computed) {
    return [];
  }

  return [...computed[1].matchAll(/'((?:[^']|'')*)'::text/g)].map((found) => found[1]);
}

test("schema", () => {
  test("each check constraint allows exactly the values of its TypeScript enum", () => {
    const constraints = allowedValues();

    for (const each of VALUE_COLUMNS) {
      const allowed = constraints[each.constraint] ?? [];
      const where = `${each.column} (${each.constraint})`;

      for (const value of each.values) {
        equal(allowed.includes(value), true, `${where} does not allow "${value}", a value of the enum`);
      }

      for (const value of allowed) {
        equal(each.values.includes(value), true, `${where} allows "${value}", which the enum does not have`);
      }

      equal(allowed, each.values, `${where} lists its values in another order than the enum`);
    }
  });

  test("each status of the orderTotals view is computed as exactly the values of its TypeScript enum", () => {
    for (const each of VIEW_COLUMNS) {
      const computed = computedValues(each.column);
      const where = `storeOrders.orderTotals.${each.column}`;

      for (const value of each.values) {
        equal(computed.includes(value), true, `${where} is never "${value}", a value of the enum`);
      }

      for (const value of computed) {
        equal(each.values.includes(value), true, `${where} can be "${value}", which the enum does not have`);
      }

      equal(computed.length, each.values.length, `${where} computes a value twice`);
    }
  });

  test("every value of each list is stored and read back as written", () => {
    allowAll();

    const order = makeOrder(makePlace());

    db.query`
      delete from storeOrders.addresses
      where orderId = ${order.id}
    `;

    for (const kind of [AddressKind.Shipping, AddressKind.Billing]) {
      const row = db.query<{ kind: string }>`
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
          ${kind},
          'Ada Park',
          '1 Main St',
          'Oakland',
          '94607',
          'US'
        )
        returning kind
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
          ${carrier}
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
          ${kind}
        )
        returning kind
      `.firstOrThrow();

      equal(row.kind, kind);
    }
  });

  test("a value outside the list is refused", () => {
    allowAll();

    const order = makeOrder(makePlace());

    refused(() => db.query`
      insert into storeOrders.fulfillments (
        orderId,
        carrier
      ) values (
        ${order.id},
        'drone'
      )
    `, "fulfillments_carrier_check");

    refused(() => db.query`
      insert into storeOrders.events (
        orderId,
        kind
      ) values (
        ${order.id},
        'lost'
      )
    `, "events_kind_check");

    refused(() => db.query`
      update storeOrders.addresses
      set kind = 'home'
      where orderId = ${order.id}
    `, "addresses_kind_check");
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
