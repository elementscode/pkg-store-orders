import { ValidationError, test, assert, equal, throws } from "@elements/app";
import {
  Carrier,
  FulfillmentStatus,
  Order,
  OrderConfirmationData,
  OrderEventKind,
  OrderShippedData,
  PaymentStatus,
} from "./models";
import { OrderConfirmationBody } from "./emails/order-confirmation/template";
import { OrderShippedBody } from "./emails/order-shipped/template";
import { findOrder, findOrderByNumber, findOrderByToken } from "./orders";
import { quote } from "./rates";
import {
  beginPayment,
  cancelOrder,
  confirmReturn,
  fulfill,
  placeOrder,
  recordPayment,
  refund,
} from "./services";
import {
  addressIn,
  allowAll,
  makeEmail,
  makeOrder,
  confirmedOf,
  makePaidOrder,
  makePlace,
  paymentOf,
  twoLines,
} from "./test-store";

function kinds(order: Order): OrderEventKind[] {
  return order.events.map((event) => event.kind);
}

/* configure() sets hooks for the whole worker, and the top-level tests of a
   file run at the same time. Every test that sets hooks is nested under one
   top-level test, where tests run one after another. */
test("store orders", () => {
  test("quote", () => {
    test("shipping rates match the country and the subtotal, and the first is the shipping line", () => {
      const place = makePlace();

      const priced = quote({ lines: twoLines(), country: place.country, region: place.region });

      equal(priced.subtotalCents, 6400);
      equal(priced.shippingOptions.map((option) => option.name), ["Standard", "Express"]);
      equal(priced.shippingRateId, place.standard.id);
      equal(priced.shippingCents, 800);
    });

    test("an order of $100 or more ships standard at no charge", () => {
      const place = makePlace();
      const lines = [{ unitPriceCents: 5000, quantity: 2 }];

      const priced = quote({ lines, country: place.country, region: place.region });

      equal(priced.shippingOptions[0].name, "Standard, no charge");
      equal(priced.shippingCents, 0);
    });

    test("the rate asked for is the shipping line", () => {
      const place = makePlace();

      const priced = quote({
        lines: twoLines(),
        country: place.country,
        region: place.region,
        shippingRateId: place.express.id,
      });

      equal(priced.shippingRateId, place.express.id);
      equal(priced.shippingCents, 2500);
      equal(priced.totalCents, 6400 + 2500 + 464);
    });

    test("tax is the region's rate on the lines, rounded once for the order", () => {
      const place = makePlace();

      const priced = quote({ lines: twoLines(), country: place.country, region: place.region });

      equal(priced.taxLines, [{ name: "Sales tax", rateBasisPoints: 725, amountCents: 464 }]);
      equal(priced.taxCents, 464);
      equal(priced.totalCents, 6400 + 800 + 464);
    });

    test("a region with no rate is charged no tax, and a country no rate ships to has no options", () => {
      const place = makePlace();

      const untaxed = quote({ lines: twoLines(), country: place.country, region: "NOWHERE" });
      const unshipped = quote({ lines: twoLines(), country: "QQ", region: null });

      equal(untaxed.taxCents, 0);
      equal(unshipped.shippingOptions, []);
      equal(unshipped.shippingRateId, null);
    });
  });

  test("placeOrder", () => {
    test("copies the lines, the address, the shipping line and the tax into an order", () => {
      allowAll();

      const place = makePlace();
      const order = makeOrder(place);

      assert(order.number >= 1001, `got ${order.number}`);
      assert(order.token.length >= 32, "the order has a random token");
      equal(order.lines.map((line) => [line.title, line.quantity, line.amountCents]), [
        ["Stoneware Mug", 2, 3600],
        ["Serving Bowl", 1, 2800],
      ]);
      equal(order.shipping.name, "Ada Moss");
      equal(order.billing, null);
      equal(order.shippingRateName, "Standard");
      equal(order.subtotalCents, 6400);
      equal(order.shippingCents, 800);
      equal(order.taxCents, 464);
      equal(order.totalCents, 7664);
      equal(order.units, 3);
      equal(order.paymentStatus, PaymentStatus.Pending);
      equal(order.fulfillmentStatus, FulfillmentStatus.Unfulfilled);
      equal(kinds(order), [OrderEventKind.Placed]);
    });

    test("an order reads the same by id, number and token", () => {
      allowAll();

      const order = makeOrder(makePlace());

      equal(findOrder(order.id), order);
      equal(findOrderByNumber(order.number).id, order.id);
      equal(findOrderByToken(order.token).id, order.id);
    });

    test("a billing address and a date in the past are kept", () => {
      allowAll();

      const place = makePlace();
      const at = new Date("2025-11-03T15:00:00Z");

      const order = placeOrder({
        userId: null,
        email: makeEmail(),
        shipping: addressIn(place),
        billing: { ...addressIn(place), name: "Moss Studio", line2: "Suite 4" },
        shippingRateId: place.standard.id,
        lines: twoLines(),
        at,
      });

      equal(order.billing?.name, "Moss Studio");
      equal(order.billing?.line2, "Suite 4");
      equal(order.placedAt.getTime(), at.getTime());
      equal(order.events[0].occurredAt.getTime(), at.getTime());
    });

    test("an order with no lines, or a rate that does not ship there, is refused", () => {
      allowAll();

      const place = makePlace();
      const other = makePlace();
      const order = { userId: null, email: makeEmail(), shipping: addressIn(place) };

      const empty = throws(() => placeOrder({ ...order, shippingRateId: place.standard.id, lines: [] }));

      const elsewhere = throws(() => {
        placeOrder({ ...order, shippingRateId: other.express.id, lines: twoLines() });
      });

      assert(empty instanceof ValidationError, `got ${empty}`);
      assert(elsewhere instanceof ValidationError, `got ${elsewhere}`);
    });

    test("the onPlaced hook is given the order and the cart token", () => {
      const seen: string[] = [];

      allowAll({
        onPlaced: (order, context) => {
          seen.push(`${order.totalCents} ${context.cartToken}`);
        },
      });

      const place = makePlace();

      placeOrder({
        userId: null,
        email: makeEmail(),
        shipping: addressIn(place),
        shippingRateId: place.standard.id,
        lines: twoLines(),
        cartToken: "cart-1",
      });

      equal(seen, ["7664 cart-1"]);
    });
  });

  test("recordPayment", () => {
    test("marks the order paid, adds the event, calls onPaid and sends the confirmation", () => {
      const paid: number[] = [];
      const sent: OrderConfirmationData[] = [];

      allowAll({
        onPaid: (order) => {
          paid.push(order.number);
        },
        onConfirmationEmail: (data) => {
          sent.push(data);
        },
      });

      const placed = makeOrder(makePlace());
      const order = recordPayment(placed.id, paymentOf(placed));
      const read = findOrder(order.id);

      equal(order.paymentStatus, PaymentStatus.Paid);
      equal(order.paidCents, 7664);
      equal(order.processorFeeCents, 252);
      equal(order.vendor, "test");
      equal(paid, [order.number]);
      equal(kinds(read), [OrderEventKind.Placed, OrderEventKind.Paid, OrderEventKind.EmailSent]);
      equal(sent.length, 1);
      equal(sent[0].to, order.email);
      equal(sent[0].subject, `Order #${order.number} confirmed`);
      equal(sent[0].orderId, order.id);
      equal(sent[0].lines[0], { name: "Stoneware Mug, Moss", quantity: 2, amountCents: 3600 });
      equal(sent[0].totals[sent[0].totals.length - 1], {
        label: "Total",
        amountCents: 7664,
        isTotal: true,
      });
      equal(sent[0].shipTo[0], "Ada Moss");
      equal(sent[0].token, order.token);

      const orderUrl = `https://store.test/t-thanks/${sent[0].token}`;
      const body = new OrderConfirmationBody({ data: sent[0], orderUrl }).toHtml();

      assert(body.includes(`href='${orderUrl}'`), "the email links to the address the app built");
      assert(body.includes("Stoneware Mug, Moss"), "the email lists the lines");
      assert(body.includes("$76.64"), "the email has the total");
      assert(!body.includes("<body"), "the body has no body tag");
    });

    test("a second call with the same payment changes nothing and sends nothing", () => {
      const sent: OrderConfirmationData[] = [];
      let paidCalls = 0;

      allowAll({
        onPaid: () => {
          paidCalls += 1;
        },
        onConfirmationEmail: (data) => {
          sent.push(data);
        },
      });

      const placed = makeOrder(makePlace());
      const payment = paymentOf(placed);

      recordPayment(placed.id, payment);

      const again = recordPayment(placed.id, payment);

      equal(paidCalls, 1);
      equal(sent.length, 1);
      equal(kinds(findOrder(again.id)).filter((kind) => kind === OrderEventKind.Paid).length, 1);
    });

    test("another payment of a paid order, and a payment that was not made, are refused", () => {
      allowAll();

      const placed = makeOrder(makePlace());

      recordPayment(placed.id, paymentOf(placed));

      const second = throws(() => recordPayment(placed.id, paymentOf(placed)));
      const unpaid = throws(() => recordPayment(placed.id, { ...paymentOf(placed), paid: false }));

      assert(second instanceof ValidationError, `got ${second}`);
      assert(unpaid instanceof ValidationError, `got ${unpaid}`);
    });

    test("notify false sends no email, and at is when it was paid", () => {
      const sent: OrderConfirmationData[] = [];

      allowAll({
        onConfirmationEmail: (data) => {
          sent.push(data);
        },
      });

      const placed = makeOrder(makePlace());
      const at =new Date("2025-11-03T15:05:00Z");
      const order = recordPayment(placed.id, paymentOf(placed), at, { notify: false });

      equal(sent.length, 0);
      equal(order.paidAt?.getTime(), at.getTime());
    });

    test("an email that cannot be sent leaves the order paid, with a note", () => {
      allowAll({
        onConfirmationEmail: async () => {
          throw new Error("the mail server is down");
        },
      });

      const placed = makeOrder(makePlace());

      recordPayment(placed.id, paymentOf(placed));

      const order = findOrder(placed.id);
      const note = order.events.find((event) => event.kind === OrderEventKind.Note);

      equal(order.paymentStatus, PaymentStatus.Paid);
      equal(note?.note, "Order confirmation could not be sent: the mail server is down");
    });
  });

  test("payment hooks", () => {
    test("beginPayment gives startPayment the order and the two return addresses", () => {
      const urls: string[] = [];

      allowAll({
        startPayment: (order, to) => {
          urls.push(to.successUrl, to.cancelUrl);

          return { url: `https://pay.test/${order.number}` };
        },
      });

      const order = makeOrder(makePlace());
      const started = beginPayment(order.id);

      equal(started.url, `https://pay.test/${order.number}`);
      equal(urls, [
        `https://store.test/t-pay/back?order=${order.token}`,
        `https://store.test/t-pay/form?canceled=${order.token}`,
      ]);
    });

    test("beginPayment waits for an async paymentUrls hook, and refuses with none", () => {
      const urls: string[] = [];

      allowAll({
        paymentUrls: async (order) => {
          await Promise.resolve();

          return { successUrl: `https://a.test/ok/${order.token}`, cancelUrl: "https://a.test/no" };
        },
        startPayment: (order, to) => {
          urls.push(to.successUrl, to.cancelUrl);

          return { url: "https://pay.test/next" };
        },
      });

      const order = makeOrder(makePlace());

      beginPayment(order.id);

      equal(urls, [`https://a.test/ok/${order.token}`, "https://a.test/no"]);

      allowAll({ paymentUrls: undefined, startPayment: () => ({ url: "https://pay.test/next" }) });

      const refused = throws(() => beginPayment(order.id));

      assert(refused instanceof Error, `got ${refused}`);
      assert((refused as Error).message.includes("pass a paymentUrls function"), `got ${refused}`);
    });

    test("confirmReturn records the payment the async confirmPayment hook reports", () => {
      let asked = "";

      allowAll({
        confirmPayment: async (vendorId, order) => {
          asked = vendorId;

          return { ...confirmedOf(order), vendorId };
        },
      });

      const order = makeOrder(makePlace());
      const paid = confirmReturn(order.token, "pay_123");

      equal(asked, "pay_123");
      equal(paid.paymentStatus, PaymentStatus.Paid);
      equal(paid.vendorId, "pay_123");
      equal(confirmReturn(order.token, "pay_123").paidCents, order.totalCents);
    });

    test("confirmReturn pays nothing when the hook says paid for another order, another amount or another currency", () => {
      const place = makePlace();
      let paidHooks = 0;

      // A hook that answers "paid" whatever it is asked, with what the
      // vendor's record of the payment says: the reference picks the record.
      allowAll({
        onPaid: () => {
          paidHooks += 1;
        },
        confirmPayment: (vendorId, order) => {
          const record = confirmedOf(order);

          switch (vendorId) {
            case "open":
              return { ...record, vendorId, paid: false };

            case "another-order":
              return { ...record, vendorId, orderId: other.id };

            case "no-order":
              return { ...record, vendorId, orderId: "" };

            case "short":
              return { ...record, vendorId, amountCents: 100 };

            case "over":
              return { ...record, vendorId, amountCents: order.totalCents + 1 };

            case "another-currency":
              return { ...record, vendorId, currency: "JPY" };

            case "no-currency":
              return { ...record, vendorId, currency: undefined as unknown as string };

            default:
              return { ...record, vendorId };
          }
        },
      });

      const order = makeOrder(place);
      const other = makePaidOrder(place);

      paidHooks = 0;

      const references = ["open", "another-order", "no-order", "short", "over", "another-currency", "no-currency"];

      for (const reference of references) {
        equal(confirmReturn(order.token, reference).paymentStatus, PaymentStatus.Pending, reference);
      }

      const after = findOrder(order.id);

      equal(after.paymentStatus, PaymentStatus.Pending);
      equal(after.vendorId, null);
      equal(kinds(after), [OrderEventKind.Placed]);
      equal(paidHooks, 0);

      // The order's own payment, in its currency whatever the case, pays it.
      equal(confirmReturn(order.token, "right").paymentStatus, PaymentStatus.Paid);
      equal(paidHooks, 1);
    });

    test("cancelOrder cancels an unpaid order once and refuses a paid one", () => {
      let canceled = 0;

      allowAll({
        onCanceled: () => {
          canceled += 1;
        },
      });

      const place = makePlace();
      const order = makeOrder(place);

      cancelOrder(order.id);

      const again = cancelOrder(order.id);
      const paid = makePaidOrder(place);
      const refused = throws(() => cancelOrder(paid.id));

      assert(again.canceledAt !== null, "the order is canceled");
      equal(canceled, 1);
      equal(kinds(again), [OrderEventKind.Placed, OrderEventKind.Canceled]);
      assert(refused instanceof ValidationError, `got ${refused}`);
    });
  });

  test("fulfill", () => {
    test("with no lines it ships every unit, and sends the shipping email with a tracking link", () => {
      const sent: OrderShippedData[] = [];
      const reported: string[] = [];

      allowAll({
        onFulfilled: (fulfillment, order) => {
          reported.push(`${fulfillment.lines.length} ${order.fulfillmentStatus}`);
        },
        onShippedEmail: (data) => {
          sent.push(data);
        },
      });

      const order = makePaidOrder(makePlace());

      const fulfillment = fulfill(order.id, { carrier: Carrier.Ups, trackingNumber: "1Z999" });
      const after = findOrder(order.id);
      const shipping = sent[sent.length - 1];
      const orderUrl = `https://store.test/t-thanks/${shipping.token}`;
      const body = new OrderShippedBody({ data: shipping, orderUrl }).toHtml();

      equal(shipping.token, order.token);
      assert(body.includes(`href='${orderUrl}'`), "the email links to the address the app built");

      equal(fulfillment.trackingUrl, "https://www.ups.com/track?tracknum=1Z999");
      equal(fulfillment.lines.map((line) => line.quantity).sort(), [1, 2]);
      equal(after.fulfillmentStatus, FulfillmentStatus.Fulfilled);
      equal(after.lines.map((line) => line.openQuantity), [0, 0]);
      equal(reported, ["2 fulfilled"]);
      equal(shipping.subject, `Order #${order.number} has shipped`);
      equal(shipping.to, order.email);
      equal(shipping.fulfillmentId, fulfillment.id);
      equal(shipping.carrier, "UPS");
      equal(shipping.trackingNumber, "1Z999");
      assert(body.includes("with UPS"), "the email names the carrier");
      assert(body.includes("Stoneware Mug, Moss x 2"), "the email lists what shipped");
      assert(body.includes("1Z999"), "the email has the tracking number");
      assert(body.includes("https://www.ups.com/track?tracknum=1Z999"), "the email has the link");
    });

    test("some of the units is a partial fulfillment, and the rest ships later", () => {
      allowAll();

      const order = makePaidOrder(makePlace());
      const mug = order.lines[0];

      fulfill(order.id, {
        lines: [{ lineId: mug.id, quantity: 1 }],
        carrier: Carrier.Other,
        notify: false,
      });

      const partial = findOrder(order.id);

      fulfill(order.id, { carrier: Carrier.Usps, trackingNumber: "9400", notify: false });

      const whole = findOrder(order.id);

      equal(partial.fulfillmentStatus, FulfillmentStatus.Partial);
      equal(partial.lines.map((line) => line.openQuantity), [1, 1]);
      equal(partial.fulfillments[0].trackingUrl, null);
      equal(whole.fulfillmentStatus, FulfillmentStatus.Fulfilled);
      equal(whole.fulfillments.length, 2);
    });

    test("more than is left, nothing left, and a canceled order are refused", () => {
      allowAll();

      const place = makePlace();
      const order = makePaidOrder(place);
      const mug = order.lines[0];

      const tooMany = throws(() => {
        fulfill(order.id, { lines: [{ lineId: mug.id, quantity: 3 }], carrier: Carrier.Ups });
      });

      fulfill(order.id, { carrier: Carrier.Ups, notify: false });

      const nothing = throws(() => fulfill(order.id, { carrier: Carrier.Ups }));
      const canceled = cancelOrder(makeOrder(place).id);
      const refused = throws(() => fulfill(canceled.id, { carrier: Carrier.Ups }));

      assert(tooMany.message.includes("2 of Stoneware Mug"), `got ${tooMany}`);
      assert(nothing instanceof ValidationError, `got ${nothing}`);
      assert(refused instanceof ValidationError, `got ${refused}`);
    });
  });

  test("refund", () => {
    test("lines with no amount refund their amounts plus their tax through the async hook", () => {
      const asked: number[] = [];
      const reported: boolean[] = [];

      allowAll({
        refundPayment: async (order, amountCents) => {
          asked.push(amountCents);

          return { vendorId: `re_${order.number}`, amountCents, feeRefundedCents: 0 };
        },
        onRefunded: (made) => {
          reported.push(made.restocked);
        },
      });

      const order = makePaidOrder(makePlace());
      const mug = order.lines[0];

      const made = refund(order.id, {
        lines: [{ lineId: mug.id, quantity: 1 }],
        reason: "Arrived chipped",
        restock: false,
      });

      const after = findOrder(order.id);

      equal(made.amountCents, 1800 + 131);
      equal(asked, [1931]);
      equal(made.vendorId, `re_${order.number}`);
      equal(made.reason, "Arrived chipped");
      equal(made.lines, [{ lineId: mug.id, quantity: 1 }]);
      equal(reported, [false]);
      equal(after.refundedCents, 1931);
      equal(after.paymentStatus, PaymentStatus.PartiallyRefunded);
      equal(after.lines[0].refundedQuantity, 1);
      equal(after.lines[0].openQuantity, 1);
    });

    test("with no lines and no amount it refunds everything that is left", () => {
      allowAll();

      const order = makePaidOrder(makePlace());

      refund(order.id, { amountCents: 1000, reason: "Late", restock: false });

      const rest = refund(order.id, { reason: "", restock: true });
      const after = findOrder(order.id);

      equal(rest.amountCents, 6664);
      equal(rest.reason, null);
      equal(rest.restocked, true);
      equal(after.paymentStatus, PaymentStatus.Refunded);
      equal(after.refundedCents, after.paidCents ?? 0);
    });

    test("more than is left of the payment, or of a line, and an unpaid order are refused", () => {
      let refunds = 0;

      allowAll({
        refundPayment: (order, amountCents) => {
          refunds += 1;

          return { vendorId: `re_${order.number}_${refunds}`, amountCents, feeRefundedCents: 0 };
        },
      });

      const place = makePlace();
      const order = makePaidOrder(place);
      const bowl = order.lines[1];

      const tooMuch = throws(() => refund(order.id, { amountCents: 7665, reason: "", restock: false }));

      const tooMany = throws(() => {
        refund(order.id, { lines: [{ lineId: bowl.id, quantity: 2 }], reason: "", restock: false });
      });

      const unpaid = throws(() => refund(makeOrder(place).id, { reason: "", restock: false }));

      assert(tooMuch instanceof ValidationError, `got ${tooMuch}`);
      assert(tooMany.message.includes("1 of Serving Bowl"), `got ${tooMany}`);
      assert(unpaid instanceof ValidationError, `got ${unpaid}`);
      equal(refunds, 0);
      equal(findOrder(order.id).refundedCents, 0);
    });

    test("a refunded unit that never shipped is no longer left to fulfill", () => {
      allowAll();

      const order = makePaidOrder(makePlace());
      const bowl = order.lines[1];

      refund(order.id, { lines: [{ lineId: bowl.id, quantity: 1 }], reason: "", restock: false });
      fulfill(order.id, { carrier: Carrier.Fedex, notify: false });

      const after = findOrder(order.id);

      equal(after.fulfillments[0].lines.length, 1);
      equal(after.fulfillmentStatus, FulfillmentStatus.Fulfilled);
    });
  });
});
