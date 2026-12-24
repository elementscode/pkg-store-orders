import { ValidationError, test, assert, equal, throws } from "@elements/app";
import {
  Carrier,
  FulfillmentStatus,
  PaymentStatus,
  addressLines,
  chosenRateId,
  listQuery,
} from "./models";
import { customers, findOrder, lineFacts, listOrders, orderFacts, ordersOfUser } from "./orders";
import {
  listShippingRates,
  listTaxRates,
  quote,
  removeShippingRate,
  removeTaxRate,
  saveShippingRate,
  saveTaxRate,
} from "./rates";
import { fulfill, recordPayment, refund } from "./services";
import { allowAll, makeEmail, makeOrder, makePlace, paymentOf } from "./test-store";

test("lists", () => {
  test("listOrders pages an email's orders newest first and counts them all", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const first = makeOrder(place, email, new Date("2026-03-01T12:00:00Z"));
    const second = makeOrder(place, email, new Date("2026-03-02T12:00:00Z"));
    const third = makeOrder(place, email, new Date("2026-03-03T12:00:00Z"));

    const page = listOrders({ email, limit: 2 });
    const rest = listOrders({ email, limit: 2, offset: 2 });

    equal(page.total, 3);
    equal(page.orders.map((order) => order.number), [third.number, second.number]);
    equal(rest.orders.map((order) => order.number), [first.number]);
    equal(page.orders[0].customerName, "Ada Moss");
    equal(page.orders[0].totalCents, 7664);
  });

  test("listOrders filters by payment status, fulfillment status, day and query", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const pending = makeOrder(place, email, new Date("2026-03-01T12:00:00Z"));
    const paid = makeOrder(place, email, new Date("2026-03-05T12:00:00Z"));
    const shipped = makeOrder(place, email, new Date("2026-03-09T12:00:00Z"));

    recordPayment(paid.id, paymentOf(paid), undefined, { notify: false });
    recordPayment(shipped.id, paymentOf(shipped), undefined, { notify: false });
    fulfill(shipped.id, { carrier: Carrier.Ups, notify: false });
    refund(shipped.id, { amountCents: 500, reason: "", restock: false });

    const numbers = (filter: object): number[] => {
      return listOrders({ email, ...filter }).orders.map((order) => order.number);
    };

    equal(numbers({ payment: PaymentStatus.Pending }), [pending.number]);
    equal(numbers({ payment: PaymentStatus.Paid }), [paid.number]);
    equal(numbers({ payment: PaymentStatus.PartiallyRefunded }), [shipped.number]);
    equal(numbers({ fulfillment: FulfillmentStatus.Fulfilled }), [shipped.number]);
    equal(numbers({ fulfillment: FulfillmentStatus.Unfulfilled }), [paid.number, pending.number]);
    equal(numbers({ fromDay: "2026-03-05", toDay: "2026-03-05" }), [paid.number]);
    equal(numbers({ fromDay: "2026-03-02" }), [shipped.number, paid.number]);
    equal(numbers({ query: `#${paid.number}` }), [paid.number]);
    equal(numbers({ query: "ada mo" }).length, 3);
    equal(numbers({ query: "nobody by this name" }), []);
    equal(listOrders({ query: email.slice(0, 12) }).total, 3);
  });

  test("ordersOfUser has the orders a user placed, and no guest's order with the same email", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const userId = crypto.randomUUID();
    const guest = makeOrder(place, email);

    equal(ordersOfUser(userId), []);

    const own = makeOrder(place, email, undefined, userId);

    equal(ordersOfUser(userId).map((each) => each.id), [own.id]);
    equal(findOrder(guest.id).userId, null);
  });

  test("a customer is the orders of one email: how many, and what the paid ones came to less refunds", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const first = makeOrder(place, email, new Date("2026-03-01T12:00:00Z"));
    const second = makeOrder(place, email.toUpperCase(), new Date("2026-03-04T12:00:00Z"));

    makeOrder(place, email, new Date("2026-03-06T12:00:00Z"));
    recordPayment(first.id, paymentOf(first), undefined, { notify: false });
    recordPayment(second.id, paymentOf(second), undefined, { notify: false });
    refund(second.id, { amountCents: 664, reason: "", restock: false });

    const found = customers({ query: email });

    equal(found.total, 1);
    equal(found.customers[0].email, email);
    equal(found.customers[0].name, "Ada Moss");
    equal(found.customers[0].orders, 3);
    equal(found.customers[0].spentCents, 7664 + 7000);
    equal(found.customers[0].firstOrderAt.getTime(), first.placedAt.getTime());
    equal(customers({ query: "nobody by this name" }).total, 0);
  });

  test("customers reads one page of a search in an order no two share, and counts them", () => {
    allowAll();

    const place = makePlace();
    const tag = crypto.randomUUID().slice(0, 8);
    const emails = ["c", "a", "b"].map((name) => `${name}.${tag}@test.dev`);
    const before = customers({ query: tag });

    // Nobody has paid, so the three spent the same and the email decides.
    for (const email of emails) {
      makeOrder(place, email);
    }

    const first = customers({ query: tag, limit: 2 });
    const second = customers({ query: tag, limit: 2, offset: 2 });
    const listed = [...first.customers, ...second.customers].map((each) => each.email);

    equal(first.total - before.total, 3);
    equal(second.total, first.total);
    equal(first.customers.length, 2);
    equal(listed, [...emails].sort());
  });

  test("the rate a checkout shows as chosen is the one the quote priced", () => {
    allowAll();

    const place = makePlace();
    const small = [{ unitPriceCents: 6400, quantity: 1 }];
    const large = [{ unitPriceCents: 6400, quantity: 2 }];
    const where = { country: place.country, region: place.region };

    const first = quote({ lines: small, ...where });
    const kept = quote({ lines: small, ...where, shippingRateId: place.express.id });
    const grown = quote({ lines: large, ...where, shippingRateId: place.standard.id });
    const nowhere = quote({ lines: small, country: "ZZ", region: null });

    // Under $100 the standard rate is offered and is the first.
    equal(chosenRateId(first), place.standard.id);

    // A rate the shopper chose stays chosen while it still ships the order.
    equal(chosenRateId(kept), place.express.id);

    // From $100 the standard rate gives way to the one at no charge, so the
    // rate asked for is not offered and the one the quote priced is chosen.
    assert(!grown.shippingOptions.some((option) => option.id === place.standard.id), "gone");
    assert(grown.shippingOptions.some((option) => option.id === chosenRateId(grown)), "offered");
    equal(grown.shippingCents, 0);
    equal(chosenRateId(nowhere), "");
  });

  test("an address ends with the country's name, or its code when the list has none", () => {
    const address = {
      name: "Ada Moss",
      line1: "12 Kiln Lane",
      line2: null,
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };

    equal(addressLines(address), [
      "Ada Moss",
      "12 Kiln Lane",
      "Portland, OR 97201",
      "United States",
    ]);

    equal(addressLines({ ...address, country: "XQ" }).pop(), "XQ");
    equal(address.country, "US");
  });

  test("listQuery is a query string that leaves out an empty filter and the first page's number", () => {
    equal(listQuery({ q: "", payment: "" }), "?");
    equal(listQuery({ q: "ada m", payment: "paid" }), "?q=ada+m&payment=paid");
    equal(listQuery({ q: "", payment: "paid" }, 3), "?payment=paid&page=3");
    equal(listQuery({}, 2), "?page=2");
  });

  test("orderFacts and lineFacts are plain rows of the days asked for", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const order = makeOrder(place, email, new Date("2024-02-10T12:00:00Z"));

    makeOrder(place, email, new Date("2024-02-20T12:00:00Z"));
    recordPayment(order.id, paymentOf(order), new Date("2024-02-11T12:00:00Z"), { notify: false });
    fulfill(order.id, { carrier: Carrier.Ups, shippedAt: new Date("2024-02-12T12:00:00Z"), notify: false });

    refund(order.id, {
      lines: [{ lineId: order.lines[0].id, quantity: 1 }],
      reason: "",
      restock: true,
      at: new Date("2024-02-13T12:00:00Z"),
    });

    const facts = orderFacts("2024-02-01", "2024-02-15").filter((fact) => fact.email === email);
    const lines = lineFacts("2024-02-11", "2024-02-11").filter((fact) => fact.orderId === order.id);

    equal(facts.length, 1);
    equal(facts[0], {
      id: order.id,
      number: order.number,
      placedOn: "2024-02-10",
      paidOn: "2024-02-11",
      firstPaidOn: "2024-02-11",
      canceled: false,
      email,
      userId: null,
      subtotalCents: 6400,
      shippingCents: 800,
      taxCents: 464,
      totalCents: 7664,
      refundedCents: 1931,
      fulfilled: true,
    });
    equal(lines.map((line) => [line.title, line.day, line.quantity, line.refundedQuantity, line.amountCents]), [
      ["Stoneware Mug", "2024-02-11", 2, 1, 3600],
      ["Serving Bowl", "2024-02-11", 1, 0, 2800],
    ]);
    equal(orderFacts("2024-02-16", "2024-02-28").filter((fact) => fact.email === email).length, 1);
    equal(lineFacts("2024-02-16", "2024-02-28").filter((fact) => fact.orderId === order.id), []);
  });

  test("orderFacts gives the day of a customer's first paid order, which can be before the days asked for", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const first = makeOrder(place, email, new Date(2023, 6, 4, 12, 0));
    const later = makeOrder(place, email.toUpperCase(), new Date(2023, 8, 10, 12, 0));
    const unpaid = makeOrder(place, makeEmail(), new Date(2023, 8, 10, 12, 0));

    recordPayment(first.id, paymentOf(first), new Date(2023, 6, 5, 12, 0), { notify: false });
    recordPayment(later.id, paymentOf(later), new Date(2023, 8, 10, 13, 0), { notify: false });

    const facts = orderFacts("2023-09-01", "2023-09-30");
    const fact = facts.find((each) => each.id === later.id);
    const other = facts.find((each) => each.id === unpaid.id);

    // The order of September is of a customer who first paid in July, and
    // the address is the same customer however it is capitalized.
    equal(fact?.paidOn, "2023-09-10");
    equal(fact?.firstPaidOn, "2023-07-05");
    equal(facts.some((each) => each.id === first.id), false);

    // A customer who never paid has no first day.
    equal([other?.paidOn, other?.firstPaidOn], [null, null]);
  });

  test("the day of an order is its calendar day on the server's clock, to the minute before midnight", () => {
    allowAll();

    const place = makePlace();
    const email = makeEmail();
    const lateAt = new Date(2022, 3, 9, 23, 59);
    const earlyAt = new Date(2022, 3, 10, 0, 1);
    const late = makeOrder(place, email, lateAt);
    const early = makeOrder(place, email, earlyAt);

    recordPayment(late.id, paymentOf(late), lateAt, { notify: false });
    recordPayment(early.id, paymentOf(early), earlyAt, { notify: false });

    const days = (from: string, to: string): [number, string, string | null][] => {
      return orderFacts(from, to)
        .filter((fact) => fact.email === email)
        .map((fact) => [fact.number, fact.placedOn, fact.paidOn]);
    };

    equal(days("2022-04-09", "2022-04-09"), [[late.number, "2022-04-09", "2022-04-09"]]);
    equal(days("2022-04-10", "2022-04-10"), [[early.number, "2022-04-10", "2022-04-10"]]);
    equal(lineFacts("2022-04-09", "2022-04-09").filter((line) => line.orderId === early.id), []);
    equal(lineFacts("2022-04-10", "2022-04-10").filter((line) => line.orderId === early.id).map((line) => line.day), [
      "2022-04-10",
      "2022-04-10",
    ]);

    // The order list's day filter counts the same days.
    const listed = (day: string): number[] => {
      return listOrders({ email, fromDay: day, toDay: day }).orders.map((order) => order.number);
    };

    equal(listed("2022-04-09"), [late.number]);
    equal(listed("2022-04-10"), [early.number]);
  });
});

test("rates", () => {
  test("a shipping rate is saved, changed, listed and removed", () => {
    const rate = saveShippingRate({ name: " Courier ", countries: ["xc"], priceCents: 1200 });
    const changed = saveShippingRate({ ...rate, name: "Courier", priceCents: 1500, active: false });

    equal(rate.name, "Courier");
    equal(rate.countries, ["XC"]);
    equal(rate.active, true);
    equal(changed.id, rate.id);
    equal(changed.priceCents, 1500);
    equal(listShippingRates().find((each) => each.id === rate.id)?.active, false);
    equal(quote({ lines: [], country: "XC", region: null }).shippingOptions, []);

    removeShippingRate(rate.id);

    equal(listShippingRates().find((each) => each.id === rate.id), undefined);
  });

  test("a shipping rate with no countries ships everywhere", () => {
    const rate = saveShippingRate({ name: "Worldwide", priceCents: 4000, position: 99 });
    const options = quote({ lines: [], country: "QZ", region: null }).shippingOptions;

    assert(options.some((option) => option.id === rate.id), "the rate ships to any country");
  });

  test("a shipping rate with no name, a price under zero or a bad country is refused", () => {
    const unnamed = throws(() => saveShippingRate({ name: " ", priceCents: 100 }));
    const negative = throws(() => saveShippingRate({ name: "Standard", priceCents: -1 }));
    const country = throws(() => saveShippingRate({ name: "Standard", countries: ["USA"], priceCents: 1 }));

    assert(unnamed instanceof ValidationError, `got ${unnamed}`);
    assert(negative instanceof ValidationError, `got ${negative}`);
    assert(country instanceof ValidationError, `got ${country}`);
  });

  test("saving a tax rate for the same country and region changes the one rate", () => {
    const region = crypto.randomUUID().slice(0, 8);
    const first = saveTaxRate({ country: "xd", region, name: "Sales tax", rateBasisPoints: 600 });

    const second = saveTaxRate({
      country: "XD",
      region: region.toUpperCase(),
      name: "State tax",
      rateBasisPoints: 650,
      appliesToShipping: true,
    });

    equal(second.id, first.id);
    equal(second.name, "State tax");
    equal(listTaxRates().find((each) => each.id === first.id)?.rateBasisPoints, 650);

    removeTaxRate(first.id);

    equal(listTaxRates().find((each) => each.id === first.id), undefined);
  });

  test("a country's rate and a region's rate are two tax lines, and a rate can tax shipping", () => {
    const country = "XE";
    const region = crypto.randomUUID().slice(0, 8).toUpperCase();

    saveShippingRate({ name: "Standard", countries: [country], priceCents: 1000 });
    saveTaxRate({ country, name: "GST", rateBasisPoints: 500, appliesToShipping: true });
    saveTaxRate({ country, region, name: "PST", rateBasisPoints: 700 });

    const priced = quote({ lines: [{ unitPriceCents: 3333, quantity: 1 }], country, region });

    equal(priced.taxLines, [
      { name: "GST", rateBasisPoints: 500, amountCents: 217 },
      { name: "PST", rateBasisPoints: 700, amountCents: 233 },
    ]);
  });

  test("a tax rate above 100% is refused", () => {
    const error = throws(() => saveTaxRate({ country: "XF", name: "VAT", rateBasisPoints: 10001 }));

    assert(error instanceof ValidationError, `got ${error}`);
  });
});
