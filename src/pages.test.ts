import { NotFoundError, Request, Response, test, assert, equal, throws } from "@elements/app";
import { configure } from "./configure";
import { Carrier, StoreOrdersAction } from "./models";
import orderLoad from "./pages/order";
import { Order } from "./pages/order/template";
import ordersLoad from "./pages/orders";
import { Orders } from "./pages/orders/template";
import { fulfill, refund } from "./services";
import { allowAll, makeEmail, makeOrder, makePaidOrder, makePlace } from "./test-store";

const RESPONSE = {} as unknown as Response;

/* A request with the params and the query string a load function reads. */
function request(params: Record<string, string>, query: Record<string, string> = {}): Request {
  return { params, query, headers: {} } as unknown as Request;
}

test("merchant pages", () => {
  test("the orders page lists the orders a search matches, with links under the path", () => {
    configure({ path: "/admin/orders" }, { authorize: () => true });

    const email = makeEmail();
    const order = makeOrder(makePlace(), email);

    const data = ordersLoad(request({}, { q: email }), RESPONSE);
    const page = new Orders({ data }).toHtml();

    equal(data.list.total, 1);
    equal(data.filter.query, email);
    assert(page.includes(`href='/admin/orders/${order.number}'`), "an order links to its page");
    assert(page.includes("Ada Moss"), "the customer is named");
    assert(page.includes("$76.64"), "the total is shown");
    assert(page.includes("Payment pending"), "the payment status is shown");
    assert(page.includes("Unfulfilled"), "the fulfillment status is shown");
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
    equal(data.page, 3);
    equal(data.pageSize, 50);
  });

  test("the order page shows the lines, the totals, the shipment, the refund and the timeline", () => {
    allowAll();

    const paid = makePaidOrder(makePlace());

    fulfill(paid.id, { carrier: Carrier.Ups, trackingNumber: "1Z999", notify: false });
    refund(paid.id, { amountCents: 500, reason: "Late delivery", restock: false });

    const data = orderLoad(request({ number: String(paid.number) }), RESPONSE);
    const page = new Order({ data }).toHtml();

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
  });

  test("the order page leaves out the buttons of actions the hook refuses", () => {
    configure({}, {
      authorize: (action) => {
        if (action !== StoreOrdersAction.Read) {
          throw new Error("no");
        }
      },
    });

    const order = makeOrder(makePlace());
    const data = orderLoad(request({ number: String(order.number) }), RESPONSE);
    const page = new Order({ data }).toHtml();

    equal(data.canFulfill, false);
    equal(data.canRefund, false);
    assert(!page.includes("Fulfill…"), "there is no Fulfill button");
  });

  test("a number that is no order is not found", () => {
    allowAll();

    const missing = throws(() => orderLoad(request({ number: "999999999" }), RESPONSE));
    const words = throws(() => orderLoad(request({ number: "abc" }), RESPONSE));

    assert(missing instanceof NotFoundError, `got ${missing}`);
    assert(words instanceof NotFoundError, `got ${words}`);
  });
});
