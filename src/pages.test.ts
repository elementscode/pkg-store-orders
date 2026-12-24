import {
  NotFoundError,
  Request,
  Response,
  ValidationError,
  session,
  test,
  assert,
  equal,
  throws,
} from "@elements/app";
import { configure } from "./configure";
import { Carrier, StoreOrdersAction, lastPage, pageNumber } from "./models";
import { findOrder } from "./orders";
import customersLoad from "./pages/customers";
import orderLoad from "./pages/order";
import { Order } from "./pages/order/template";
import ordersLoad from "./pages/orders";
import { Orders } from "./pages/orders/template";
import { fulfillOrder } from "./rpc";
import { fulfill, recordPayment, refund } from "./services";
import {
  LINKS,
  allowAll,
  makeEmail,
  makeOrder,
  makePaidOrder,
  makePlace,
  paymentOf,
  strayAddresses,
} from "./test-store";

const RESPONSE = {} as unknown as Response;

/* A request with the params and the query string a load function reads. */
function request(params: Record<string, string>, query: Record<string, string> = {}): Request {
  return { params, query, headers: {} } as unknown as Request;
}

test("merchant pages", () => {
  test("the orders page lists the orders a search matches, and every link is the app's or a query", () => {
    allowAll();

    const email = makeEmail();
    const order = makeOrder(makePlace(), email);

    const data = ordersLoad(request({}, { q: email }), RESPONSE);
    const page = new Orders({ data, links: LINKS }).toHtml();

    equal(data.list.total, 1);
    equal(data.filter.query, email);
    assert(page.includes(`href='/t-orders/${order.number}'`), "an order links to its page");
    assert(page.includes("href='?'"), "the filters are cleared with an empty query");
    equal(strayAddresses(page), []);
    assert(page.includes("Ada Moss"), "the customer is named");
    assert(page.includes("$76.64"), "the total is shown");
    assert(page.includes("Payment pending"), "the payment status is shown");
    assert(page.includes("Unfulfilled"), "the fulfillment status is shown");
  });

  test("a search of 200,000 characters, a long run of digits and a day the calendar does not have are read with no error", () => {
    allowAll();

    const order = makeOrder(makePlace());
    const digits = ordersLoad(request({}, { q: "9".repeat(400) }), RESPONSE);
    const long = ordersLoad(request({}, { q: `${"%_\\".repeat(70000)}` }), RESPONSE);
    const days = ordersLoad(request({}, { from: "2026-02-31", to: "9999-99-99" }), RESPONSE);

    equal(digits.list.total, 0);
    equal(long.list.total, 0);
    equal(long.filter.query.length, 210000);
    equal(days.filter.fromDay, "");
    equal(days.filter.toDay, "");
    equal(customersLoad(request({}, { q: "9".repeat(200000) }), RESPONSE).list.total, 0);
    equal(ordersLoad(request({}, { q: `#${order.number}` }), RESPONSE).list.total, 1);
    equal(ordersLoad(request({}, { from: "2026-02-28" }), RESPONSE).filter.fromDay, "2026-02-28");
  });

  test("the orders page reads the filters and the page from the query string", () => {
    allowAll();

    const data = ordersLoad(
      request({}, { payment: "paid", fulfillment: "nonsense", from: "2026-12-01", to: "x", page: "3" }),
      RESPONSE,
    );

    equal(data.filter.payment, "paid");
    equal(data.filter.fulfillment, "");
    equal(data.filter.fromDay, "2026-12-01");
    equal(data.filter.toDay, "");
    equal(data.pageSize, 50);
    equal(pageNumber("3"), 3);
    equal(pageNumber("0"), 1);
    equal(pageNumber("-2"), 1);
    equal(pageNumber("x"), 1);
    equal(pageNumber(undefined), 1);
  });

  test("a page past the last one shows the last page of the orders", () => {
    allowAll();

    const email = makeEmail();
    const order = makeOrder(makePlace(), email);
    const data = ordersLoad(request({}, { q: email, page: "7" }), RESPONSE);

    equal(data.page, 1);
    equal(data.list.total, 1);
    equal(data.list.orders.map((each) => each.number), [order.number]);
    equal(lastPage(101, 50), 3);
    equal(lastPage(0, 50), 1);
  });

  test("the orders page says when no order matches, and links to the list with no filter", () => {
    allowAll();

    const data = ordersLoad(request({}, { q: `nobody.${crypto.randomUUID()}@test.dev` }), RESPONSE);
    const page = new Orders({ data, links: LINKS }).toHtml();

    equal(data.list.total, 0);
    assert(page.includes("No orders match"), "the page says nothing matches");
    assert(page.includes("Clear the filters"), "the page offers to clear the filters");
    assert(!page.includes("action="), "the filters are sent to the page's own address");
    equal(strayAddresses(page), []);
  });

  test("the order page shows the lines, the totals, the shipment, the refund and the timeline", () => {
    allowAll();

    const paid = makePaidOrder(makePlace());

    fulfill(paid.id, { carrier: Carrier.Ups, trackingNumber: "1Z999", notify: false });
    refund(paid.id, { amountCents: 500, reason: "Late delivery", restock: false });

    const data = orderLoad(request({ number: String(paid.number) }), RESPONSE);
    const page = new Order({ data, links: LINKS }).toHtml();

    equal(data.title, `Order #${paid.number}`);
    equal(data.canFulfill, true);
    assert(page.includes(`Order #${paid.number}`), "the page is headed by the number");
    assert(page.includes("Stoneware Mug, Moss"), "the lines are listed");
    assert(page.includes("MUG-MOSS"), "the sku is shown");
    assert(page.includes("$76.64"), "the total is shown");
    assert(page.includes("https://www.ups.com/track?tracknum=1Z999"), "the shipment links to tracking");
    assert(page.includes("Late delivery"), "the refund's reason is shown");
    assert(page.includes("Partially refunded"), "the payment status is shown");
    assert(page.includes("Payment received"), "the timeline has the payment");
    assert(page.includes("12 Kiln Lane"), "the address is shown");
    assert(page.includes("href='/t-orders'"), "the page links back to the orders");
    assert(
      page.includes(`href='/t-orders?q=${encodeURIComponent(paid.email)}'`),
      "the page links to the customer's orders",
    );
    equal(strayAddresses(page), []);
  });

  test("the order page's mailto link is the stored address and nothing else: its ?, &, = and % are encoded", () => {
    allowAll();

    // One address by the rules of an address, which a mail program would
    // read as an address, a copy to someone else and a subject.
    const email = "x?cc=boss%40corp.test&subject=Invoice@evil.test";
    const order = makeOrder(makePlace(), email);
    const data = orderLoad(request({ number: String(order.number) }), RESPONSE);
    const page = new Order({ data, links: LINKS }).toHtml();

    equal(data.order.email, email);
    assert(
      page.includes("href='mailto:x%3Fcc%3Dboss%2540corp.test%26subject%3DInvoice@evil.test'"),
      "the link is to the one address",
    );
    assert(!page.includes("mailto:x?"), "no link has a query");
  });

  test("the order page leaves out the buttons of actions the hook refuses", () => {
    session.login(crypto.randomUUID());

    configure({}, {
      authorize: (action) => action === StoreOrdersAction.Read,
    });

    const order = makeOrder(makePlace());
    const data = orderLoad(request({ number: String(order.number) }), RESPONSE);
    const page = new Order({ data, links: LINKS }).toHtml();

    equal(data.canFulfill, false);
    equal(data.canRefund, false);
    assert(!page.includes("Fulfill…"), "there is no Fulfill button");
  });

  test("an order that is not paid is not shipped, and its page has no Fulfill button", () => {
    let shipped = 0;
    let mailed = 0;

    allowAll({
      onFulfilled: () => {
        shipped += 1;
      },
      onShippedEmail: () => {
        mailed += 1;
      },
    });

    const order = makeOrder(makePlace());
    const byRpc = throws(() => fulfillOrder(order.id, { carrier: Carrier.Ups }));
    const direct = throws(() => fulfill(order.id, { carrier: Carrier.Ups, notify: false }));
    const data = orderLoad(request({ number: String(order.number) }), RESPONSE);
    const page = new Order({ data, links: LINKS }).toHtml();

    assert(byRpc instanceof ValidationError, `fulfillOrder: got ${byRpc}`);
    equal(byRpc.message, `Order #${order.number} is not paid.`);
    assert(direct instanceof ValidationError, `fulfill: got ${direct}`);
    equal(findOrder(order.id).fulfillments.length, 0);
    equal(shipped, 0);
    equal(mailed, 0);
    equal(data.canFulfill, false);
    assert(!page.includes("Fulfill…"), "there is no Fulfill button");

    // Paid, the same order ships.
    recordPayment(order.id, paymentOf(order), undefined, { notify: false });

    equal(orderLoad(request({ number: String(order.number) }), RESPONSE).canFulfill, true);
    equal(fulfillOrder(order.id, { carrier: Carrier.Ups }).fulfillments.length, 1);
    equal(shipped, 1);
  });

  test("a number that is no order is not found", () => {
    allowAll();

    const missing = throws(() => orderLoad(request({ number: "999999999" }), RESPONSE));
    const words = throws(() => orderLoad(request({ number: "abc" }), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
    assert(words instanceof NotFoundError, `got ${words}`);
  });
});
