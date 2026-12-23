-- create store orders
--
-- Orders of a store in their own schema. An order is a document: its lines,
-- its addresses, its shipping line and its tax lines are copied when it is
-- placed, so it reads the same after the catalog, the rates or the customer's
-- address change. What happens to an order afterwards is written as rows:
-- the payment on the order itself, each shipment in fulfillments, each
-- refund in refunds, and each step in events. Totals and the payment and
-- fulfillment statuses are computed by the orderTotals view and are never
-- stored. Money is whole cents.
--
-- Every statement can run twice without error, and names only the
-- storeOrders schema.

create schema if not exists storeOrders;

do $$
begin
  create type storeOrders.addressKind as enum ('shipping', 'billing');
exception
  when duplicate_object then null;
end;
$$;

-- other is a carrier with no tracking page the package knows.
do $$
begin
  create type storeOrders.carrier as enum ('ups', 'usps', 'fedex', 'dhl', 'other');
exception
  when duplicate_object then null;
end;
$$;

-- The steps of an order's timeline. emailSent is a message to the customer,
-- and note is a line a person or the package wrote.
do $$
begin
  create type storeOrders.orderEventKind as enum (
    'placed',
    'paid',
    'fulfilled',
    'refunded',
    'canceled',
    'emailSent',
    'note'
  );
exception
  when duplicate_object then null;
end;
$$;

-- The two statuses are computed by the orderTotals view. They are types so
-- a filter names a status the database knows.
do $$
begin
  create type storeOrders.paymentStatus as enum ('pending', 'paid', 'partiallyRefunded', 'refunded');
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  create type storeOrders.fulfillmentStatus as enum ('unfulfilled', 'partial', 'fulfilled');
exception
  when duplicate_object then null;
end;
$$;

create or replace function storeOrders.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

create sequence if not exists storeOrders.orderNumbers start with 1001;

create table if not exists storeOrders.orders (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The number a customer and the merchant say aloud, from 1001.
  number bigint not null default nextval('storeOrders.orderNumbers'),

  -- The id of the app's user who placed the order, such as an
  -- identity.users.id. Null for a guest.
  userId uuid,
  email text not null check (email <> ''),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  placedAt timestamptz not null default now(),

  -- The token of the cart the order was placed from, which the app's
  -- checkout passes. Null for an order placed another way. While the order
  -- waits for its payment, the checkout of the same cart starts with what
  -- this order holds, and continues with this order.
  cartToken text check (cartToken <> ''),

  -- The shipping line, copied from the rate that was chosen. The order must
  -- read the same after the rate is renamed, repriced or removed.
  shippingRateName text not null check (shippingRateName <> ''),
  shippingCents bigint not null check (shippingCents >= 0),

  -- The payment, as the payment vendor reported it. All five are null until
  -- the order is paid. vendor names the payment vendor, and vendorId is the
  -- vendor's id of the payment.
  paidAt timestamptz,
  paidCents bigint check (paidCents >= 0),
  processorFeeCents bigint check (processorFeeCents >= 0),
  vendor text check (vendor <> ''),
  vendorId text check (vendorId <> ''),
  canceledAt timestamptz,

  -- A random value in the link to the confirmation page, so a guest can
  -- read the order without an account.
  token text not null
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),

  constraint ordersNumber unique (number),
  constraint ordersToken unique (token),

  constraint ordersPayment check (
    (paidAt is null) = (paidCents is null)
    and (paidAt is null) = (processorFeeCents is null)
    and (paidAt is null) = (vendor is null)
    and (paidAt is null) = (vendorId is null)
  ),

  -- A paid order is refunded, never canceled.
  constraint ordersCanceledUnpaid check (canceledAt is null or paidAt is null)
);

-- A payment at the vendor pays one order.
create unique index if not exists ordersVendorId
  on storeOrders.orders (vendor, vendorId)
  where vendorId is not null;

create index if not exists ordersPlacedAt on storeOrders.orders (placedAt desc, id desc);

create index if not exists ordersPaidAt on storeOrders.orders (paidAt);

-- The order of a cart that waits for its payment.
create index if not exists ordersCartToken
  on storeOrders.orders (cartToken, placedAt desc, id desc)
  where paidAt is null and canceledAt is null;

create index if not exists ordersUserId on storeOrders.orders (userId, placedAt desc);

create index if not exists ordersEmail on storeOrders.orders (lower(email), placedAt desc);

create or replace trigger ordersTouchUpdatedAt
  before update on storeOrders.orders
  for each row execute function storeOrders.touchUpdatedAt();

-- Where an order ships and who is billed, copied when the order is placed:
-- an order is a document that must read the same after the customer moves.
create table if not exists storeOrders.addresses (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,
  kind storeOrders.addressKind not null,
  name text not null check (name <> ''),
  line1 text not null check (line1 <> ''),
  line2 text check (line2 <> ''),
  city text not null check (city <> ''),

  -- A state or province code such as 'CA'. Null where a country has none.
  region text check (region <> ''),
  postalCode text not null check (postalCode <> ''),

  -- ISO 3166-1 alpha-2, such as 'US'.
  country text not null check (country ~ '^[A-Z]{2}$'),

  constraint addressesOrderKind unique (orderId, kind)
);

create or replace trigger addressesTouchUpdatedAt
  before update on storeOrders.addresses
  for each row execute function storeOrders.touchUpdatedAt();

-- What was sold and at what price, copied when the order is placed: an
-- order states what was sold and must read the same after the product is
-- renamed, repriced or removed from the catalog.
create table if not exists storeOrders.lines (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,

  -- The id of the variant in the app's catalog, such as a
  -- storeCatalog.variants.id.
  variantId uuid not null,
  title text not null check (title <> ''),

  -- Empty for a product with no options.
  variantTitle text not null,
  sku text not null check (sku <> ''),
  unitPriceCents bigint not null check (unitPriceCents >= 0),
  quantity integer not null check (quantity > 0),
  position integer not null check (position >= 0),
  amountCents bigint not null generated always as (unitPriceCents * quantity) stored,

  constraint linesOrderPosition unique (orderId, position)
);

create index if not exists linesVariantId on storeOrders.lines (variantId);

create or replace trigger linesTouchUpdatedAt
  before update on storeOrders.lines
  for each row execute function storeOrders.touchUpdatedAt();

-- The tax charged on an order, one row per rate, copied with its amount when
-- the order is placed.
create table if not exists storeOrders.taxLines (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,
  name text not null check (name <> ''),
  rateBasisPoints integer not null check (rateBasisPoints >= 0 and rateBasisPoints <= 10000),
  amountCents bigint not null check (amountCents >= 0)
);

create index if not exists taxLinesOrderId on storeOrders.taxLines (orderId);

create or replace trigger taxLinesTouchUpdatedAt
  before update on storeOrders.taxLines
  for each row execute function storeOrders.touchUpdatedAt();

create table if not exists storeOrders.fulfillments (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,
  carrier storeOrders.carrier not null,
  trackingNumber text check (trackingNumber <> ''),
  shippedAt timestamptz not null default now()
);

create index if not exists fulfillmentsOrderId on storeOrders.fulfillments (orderId, shippedAt);

create or replace trigger fulfillmentsTouchUpdatedAt
  before update on storeOrders.fulfillments
  for each row execute function storeOrders.touchUpdatedAt();

create table if not exists storeOrders.fulfillmentLines (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  fulfillmentId uuid not null references storeOrders.fulfillments (id) on delete cascade,
  lineId uuid not null references storeOrders.lines (id) on delete restrict,
  quantity integer not null check (quantity > 0),

  constraint fulfillmentLinesLine unique (fulfillmentId, lineId)
);

create index if not exists fulfillmentLinesLineId on storeOrders.fulfillmentLines (lineId);

create or replace trigger fulfillmentLinesTouchUpdatedAt
  before update on storeOrders.fulfillmentLines
  for each row execute function storeOrders.touchUpdatedAt();

create table if not exists storeOrders.refunds (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,
  amountCents bigint not null check (amountCents > 0),
  reason text check (reason <> ''),

  -- The id of the refund at the payment vendor. Null for a refund made
  -- outside it.
  vendorId text check (vendorId <> ''),

  -- What the payment vendor gave back of its fee.
  feeRefundedCents bigint not null default 0 check (feeRefundedCents >= 0),
  refundedAt timestamptz not null default now(),

  -- True when the refunded units went back into stock.
  restocked boolean not null
);

create index if not exists refundsOrderId on storeOrders.refunds (orderId, refundedAt);

create unique index if not exists refundsVendorId
  on storeOrders.refunds (vendorId)
  where vendorId is not null;

create or replace trigger refundsTouchUpdatedAt
  before update on storeOrders.refunds
  for each row execute function storeOrders.touchUpdatedAt();

create table if not exists storeOrders.refundLines (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  refundId uuid not null references storeOrders.refunds (id) on delete cascade,
  lineId uuid not null references storeOrders.lines (id) on delete restrict,
  quantity integer not null check (quantity > 0),

  constraint refundLinesLine unique (refundId, lineId)
);

create index if not exists refundLinesLineId on storeOrders.refundLines (lineId);

create or replace trigger refundLinesTouchUpdatedAt
  before update on storeOrders.refundLines
  for each row execute function storeOrders.touchUpdatedAt();

-- The timeline of an order.
create table if not exists storeOrders.events (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  orderId uuid not null references storeOrders.orders (id) on delete cascade,
  kind storeOrders.orderEventKind not null,
  occurredAt timestamptz not null default now(),

  -- The id of the app's user who did it, such as an identity.users.id. Null
  -- for the customer and for the package.
  userId uuid,
  note text check (note <> '')
);

create index if not exists eventsOrderId on storeOrders.events (orderId, occurredAt, id);

create or replace trigger eventsTouchUpdatedAt
  before update on storeOrders.events
  for each row execute function storeOrders.touchUpdatedAt();

-- Refuses a fulfillment line of another order's line, and a quantity that
-- would ship more of a line than was ordered less what was refunded. It
-- locks the line, so two shipments of the last unit cannot both pass.
create or replace function storeOrders.checkFulfillmentLine()
returns trigger
language plpgsql
as $$
declare
  line record;
  shipment uuid;
  fulfilled bigint;
  refunded bigint;
begin
  select l.orderId, l.quantity, l.title
  into line
  from storeOrders.lines l
  where l.id = new.lineId
  for update;

  select f.orderId
  into shipment
  from storeOrders.fulfillments f
  where f.id = new.fulfillmentId;

  if line.orderId <> shipment then
    raise exception 'A fulfillment ships lines of its own order.'
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(fl.quantity), 0)
  into fulfilled
  from storeOrders.fulfillmentLines fl
  where fl.lineId = new.lineId;

  select coalesce(sum(rl.quantity), 0)
  into refunded
  from storeOrders.refundLines rl
  where rl.lineId = new.lineId;

  if fulfilled + refunded > line.quantity then
    raise exception 'More of % would be fulfilled than was ordered less refunded.', line.title
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

create or replace trigger fulfillmentLinesChecked
  after insert or update on storeOrders.fulfillmentLines
  for each row execute function storeOrders.checkFulfillmentLine();

-- Refuses a refund line of another order's line, and a quantity that would
-- refund more of a line than was ordered.
create or replace function storeOrders.checkRefundLine()
returns trigger
language plpgsql
as $$
declare
  line record;
  refundOrder uuid;
  refunded bigint;
begin
  select l.orderId, l.quantity, l.title
  into line
  from storeOrders.lines l
  where l.id = new.lineId
  for update;

  select r.orderId
  into refundOrder
  from storeOrders.refunds r
  where r.id = new.refundId;

  if line.orderId <> refundOrder then
    raise exception 'A refund names lines of its own order.'
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(rl.quantity), 0)
  into refunded
  from storeOrders.refundLines rl
  where rl.lineId = new.lineId;

  if refunded > line.quantity then
    raise exception 'More of % would be refunded than was ordered.', line.title
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

create or replace trigger refundLinesChecked
  after insert or update on storeOrders.refundLines
  for each row execute function storeOrders.checkRefundLine();

-- Refuses a refund of an unpaid order, and refunds that add up to more than
-- was paid. It locks the order, so two refunds at once cannot both pass.
create or replace function storeOrders.checkRefund()
returns trigger
language plpgsql
as $$
declare
  paid bigint;
  refunded bigint;
begin
  select o.paidCents
  into paid
  from storeOrders.orders o
  where o.id = new.orderId
  for update;

  if paid is null then
    raise exception 'An order that is not paid cannot be refunded.'
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(r.amountCents), 0)
  into refunded
  from storeOrders.refunds r
  where r.orderId = new.orderId;

  if refunded > paid then
    raise exception 'The refunds of an order cannot be more than was paid.'
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

create or replace trigger refundsChecked
  after insert or update on storeOrders.refunds
  for each row execute function storeOrders.checkRefund();

-- What shipping an order costs. A rate applies to an order whose country is
-- in countries, or to every country when countries is empty, and whose
-- subtotal is from minOrderCents up to and including maxOrderCents.
create table if not exists storeOrders.shippingRates (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null check (name <> ''),

  -- ISO 3166-1 alpha-2 codes. Empty means every country.
  countries text[] not null default '{}',
  minOrderCents bigint not null default 0 check (minOrderCents >= 0),

  -- Null for no upper limit.
  maxOrderCents bigint,
  priceCents bigint not null check (priceCents >= 0),
  position integer not null default 0,
  active boolean not null default true,

  constraint shippingRatesRange check (maxOrderCents is null or maxOrderCents >= minOrderCents)
);

create index if not exists shippingRatesPosition on storeOrders.shippingRates (position, name);

create or replace trigger shippingRatesTouchUpdatedAt
  before update on storeOrders.shippingRates
  for each row execute function storeOrders.touchUpdatedAt();

-- The sales tax of a place. A row with a null region is charged in the whole
-- country. A row with a region is charged in that region, in addition to the
-- country's row when there is one. Each is one tax line of an order.
create table if not exists storeOrders.taxRates (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  country text not null check (country ~ '^[A-Z]{2}$'),
  region text check (region <> ''),
  name text not null check (name <> ''),

  -- Hundredths of a percent: 725 is 7.25%.
  rateBasisPoints integer not null check (rateBasisPoints >= 0 and rateBasisPoints <= 10000),
  appliesToShipping boolean not null default false,

  constraint taxRatesPlace unique nulls not distinct (country, region)
);

create or replace trigger taxRatesTouchUpdatedAt
  before update on storeOrders.taxRates
  for each row execute function storeOrders.touchUpdatedAt();

-- What a shopper has typed into the checkout form of a cart, saved as they
-- move between fields, so a reload finds the form as they left it. One row
-- for a cart. Each field is kept as it was typed, complete or not, and is
-- null while it is empty. updatedAt is when the shopper last changed a
-- field: the checkout compares it with the placedAt of the cart's waiting
-- order and starts with the newer of the two. The row is deleted when the
-- cart's order is paid.
create table if not exists storeOrders.checkoutDrafts (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The token of the app's cart, which the app's checkout passes, as on
  -- storeOrders.orders.cartToken.
  cartToken text not null check (cartToken <> ''),
  email text check (email <> ''),
  name text check (name <> ''),
  line1 text check (line1 <> ''),
  line2 text check (line2 <> ''),
  city text check (city <> ''),
  region text check (region <> ''),
  postalCode text check (postalCode <> ''),
  country text check (country <> ''),

  -- The id of the shipping rate that was chosen, a storeOrders.shippingRates.id.
  -- It is not a foreign key: a rate that was removed since is one the first
  -- quote does not offer, and the draft's other fields are kept.
  shippingRateId uuid,

  constraint checkoutDraftsCartToken unique (cartToken)
);

create or replace trigger checkoutDraftsTouchUpdatedAt
  before update on storeOrders.checkoutDrafts
  for each row execute function storeOrders.touchUpdatedAt();

-- Every order with its totals and its two statuses, computed from its rows.
-- Every list, filter and page reads an order here, so they agree.
--
-- An order is fulfilled when it has shipped something and no unit is left
-- to ship: every unit of every line was shipped or refunded.
create or replace view storeOrders.orderTotals as
select
  o.id,
  o.number,
  o.token,
  o.userId,
  o.email,
  o.currency,
  o.placedAt,
  o.paidAt,
  o.canceledAt,
  o.shippingRateName,
  o.shippingCents,
  o.paidCents,
  o.processorFeeCents,
  o.vendor,
  o.vendorId,
  s.customerName,
  s.units,
  s.subtotalCents,
  s.taxCents,
  s.subtotalCents + o.shippingCents + s.taxCents as totalCents,
  s.refundedCents,
  (
    case
      when o.paidAt is null then 'pending'
      when s.refundedCents = 0 then 'paid'
      when s.refundedCents >= o.paidCents then 'refunded'
      else 'partiallyRefunded'
    end
  )::storeOrders.paymentStatus as paymentStatus,
  (
    case
      when s.fulfilledUnits = 0 then 'unfulfilled'
      when s.openUnits = 0 then 'fulfilled'
      else 'partial'
    end
  )::storeOrders.fulfillmentStatus as fulfillmentStatus
from storeOrders.orders o
cross join lateral (
  select
    (
      select a.name
      from storeOrders.addresses a
      where a.orderId = o.id
        and a.kind = 'shipping'
    ) as customerName,
    (
      select coalesce(sum(l.amountCents), 0)::bigint
      from storeOrders.lines l
      where l.orderId = o.id
    ) as subtotalCents,
    (
      select coalesce(sum(l.quantity), 0)::bigint
      from storeOrders.lines l
      where l.orderId = o.id
    ) as units,
    (
      select coalesce(sum(t.amountCents), 0)::bigint
      from storeOrders.taxLines t
      where t.orderId = o.id
    ) as taxCents,
    (
      select coalesce(sum(r.amountCents), 0)::bigint
      from storeOrders.refunds r
      where r.orderId = o.id
    ) as refundedCents,
    (
      select coalesce(sum(fl.quantity), 0)::bigint
      from storeOrders.fulfillments f
      join storeOrders.fulfillmentLines fl on fl.fulfillmentId = f.id
      where f.orderId = o.id
    ) as fulfilledUnits,
    (
      select coalesce(sum(greatest(
        l.quantity
          - (
            select coalesce(sum(fl.quantity), 0)
            from storeOrders.fulfillmentLines fl
            where fl.lineId = l.id
          )
          - (
            select coalesce(sum(rl.quantity), 0)
            from storeOrders.refundLines rl
            where rl.lineId = l.id
          ),
        0
      )), 0)::bigint
      from storeOrders.lines l
      where l.orderId = o.id
    ) as openUnits
) s;
