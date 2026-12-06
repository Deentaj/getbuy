begin;

alter table public.products
  add column if not exists price_updated_at timestamptz;

update public.products
set price_updated_at = coalesce(created_at, now())
where price_updated_at is null;

alter table public.products
  alter column price_updated_at set default now(),
  alter column price_updated_at set not null;

create or replace function public.track_product_price_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.price is distinct from old.price then
    new.price_updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists track_product_price_update on public.products;
create trigger track_product_price_update
  before update of price on public.products
  for each row execute function public.track_product_price_update();

alter table public.marketplace_alerts
  drop constraint if exists marketplace_alerts_alert_type_check;
alter table public.marketplace_alerts
  add constraint marketplace_alerts_alert_type_check
  check (alert_type in ('back_in_stock', 'low_stock', 'price_changed'));

create or replace function public.notify_product_price_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.price is distinct from old.price then
    insert into public.marketplace_alerts (user_id, product_id, alert_type, message)
    select favorite.buyer_id, new.id, 'price_changed',
      new.name || ' at ' || store.name || ' changed from NGN ' ||
      old.price::text || ' to NGN ' || new.price::text || '.'
    from public.product_favorites favorite
    join public.stores store on store.id = new.store_id
    where favorite.product_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_product_price_changes on public.products;
create trigger notify_product_price_changes
  after update of price on public.products
  for each row execute function public.notify_product_price_changes();

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  review text not null default '' check (char_length(review) <= 1000),
  created_at timestamptz not null default now(),
  unique (order_item_id)
);

create index if not exists product_reviews_product_created_at_idx
  on public.product_reviews(product_id, created_at desc);

alter table public.product_reviews enable row level security;
revoke all on public.product_reviews from anon, authenticated;
grant select on public.product_reviews to authenticated;

drop policy if exists "Buyers and admins view product reviews" on public.product_reviews;
create policy "Buyers and admins view product reviews"
  on public.product_reviews for select to authenticated
  using (buyer_id = auth.uid() or public.is_admin());

create or replace function public.submit_product_review(
  p_order_id uuid,
  p_order_item_id uuid,
  p_rating smallint,
  p_review text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.orders%rowtype;
  item_row public.order_items%rowtype;
begin
  if auth.uid() is null or p_rating is null or p_rating not between 1 and 5
    or char_length(coalesce(p_review, '')) > 1000 then
    raise exception 'Provide a product rating from 1 to 5 and a review under 1000 characters.';
  end if;

  select * into order_row
  from public.orders
  where id = p_order_id and buyer_id = auth.uid()
  for update;
  if not found or order_row.status <> 'completed'
    or order_row.buyer_confirmed_at is null
    or (order_row.payment_method = 'monnify' and order_row.payment_status <> 'paid') then
    raise exception 'You can review a product after confirming receipt of a completed order.';
  end if;

  select * into item_row
  from public.order_items
  where id = p_order_item_id and order_id = p_order_id;
  if not found then
    raise exception 'This product is not part of the selected order.';
  end if;

  insert into public.product_reviews (
    order_id, order_item_id, product_id, buyer_id, rating, review
  ) values (
    p_order_id, p_order_item_id, item_row.product_id, auth.uid(),
    p_rating, trim(coalesce(p_review, ''))
  )
  on conflict (order_item_id) do update
  set rating = excluded.rating, review = excluded.review, created_at = now();
end;
$$;

revoke all on function public.submit_product_review(uuid, uuid, smallint, text) from public, anon;
grant execute on function public.submit_product_review(uuid, uuid, smallint, text) to authenticated;

create or replace function public.get_public_product_rating_summaries(p_product_ids uuid[])
returns table (
  product_id uuid,
  average_rating numeric,
  review_count bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select review.product_id, round(avg(review.rating)::numeric, 1), count(*)::bigint
  from public.product_reviews review
  where review.product_id = any(coalesce(p_product_ids, '{}'::uuid[]))
  group by review.product_id;
$$;

revoke all on function public.get_public_product_rating_summaries(uuid[]) from public, anon, authenticated;
grant execute on function public.get_public_product_rating_summaries(uuid[]) to anon, authenticated;

create or replace function public.get_public_product_reviews(p_product_id uuid)
returns table (
  rating smallint,
  review text,
  created_at timestamptz,
  buyer_label text
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select product_review.rating, product_review.review, product_review.created_at,
    'Verified buyer'::text
  from public.product_reviews product_review
  where product_review.product_id = p_product_id
  order by product_review.created_at desc
  limit 20;
$$;

revoke all on function public.get_public_product_reviews(uuid) from public, anon, authenticated;
grant execute on function public.get_public_product_reviews(uuid) to anon, authenticated;

alter table public.order_item_substitutions
  drop constraint if exists order_item_substitutions_status_check;
alter table public.order_item_substitutions
  add column if not exists proposed_quantity numeric(10, 2),
  add column if not exists proposed_unit_price numeric(10, 2),
  add column if not exists price_difference numeric(10, 2) not null default 0,
  add column if not exists adjustment_payment_id uuid;
alter table public.order_item_substitutions
  add constraint order_item_substitutions_status_check
  check (status in ('pending', 'pending_payment', 'refund_pending', 'accepted', 'declined'));

create table if not exists public.order_adjustment_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete restrict,
  amount numeric(10, 2) not null check (amount > 0),
  payment_reference text not null unique,
  status text not null default 'pending' check (status in ('pending', 'paid')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists order_adjustment_payments_order_item_idx
  on public.order_adjustment_payments(order_item_id, created_at desc);
alter table public.order_adjustment_payments enable row level security;
revoke all on public.order_adjustment_payments from anon, authenticated;
grant select on public.order_adjustment_payments to authenticated;

drop policy if exists "Buyers view their adjustment payments" on public.order_adjustment_payments;
create policy "Buyers view their adjustment payments"
  on public.order_adjustment_payments for select to authenticated
  using (buyer_id = auth.uid());

create or replace function public.prevent_ready_with_pending_substitution()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'ready' and old.status is distinct from new.status and exists (
    select 1
    from public.order_items item
    join public.order_item_substitutions offer on offer.order_item_id = item.id
    where item.order_id = new.id
      and offer.status in ('pending', 'pending_payment', 'refund_pending')
  ) then
    raise exception 'Wait for the buyer decision and any price adjustment or refund to finish before marking this order ready.';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_ready_with_pending_substitution on public.orders;
create trigger prevent_ready_with_pending_substitution
  before update of status on public.orders
  for each row execute function public.prevent_ready_with_pending_substitution();

drop function if exists public.offer_order_item_substitution(uuid, uuid);
create or replace function public.offer_order_item_substitution(
  p_order_item_id uuid,
  p_substitute_product_id uuid,
  p_proposed_quantity numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  item_row public.order_items%rowtype;
  order_row public.orders%rowtype;
  original_product public.products%rowtype;
  substitute_product public.products%rowtype;
  existing_offer public.order_item_substitutions%rowtype;
  proposed_difference numeric(10, 2);
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'seller'
  ) then
    raise exception 'A signed-in seller is required.';
  end if;
  if p_proposed_quantity is null or p_proposed_quantity <= 0
    or round(p_proposed_quantity, 2) <> p_proposed_quantity then
    raise exception 'Enter a quantity greater than zero with no more than two decimal places.';
  end if;

  select * into item_row
  from public.order_items
  where id = p_order_item_id
  for update;
  if not found or item_row.variant_id is not null then
    raise exception 'This item cannot be changed through the substitution workflow.';
  end if;

  select * into order_row
  from public.orders
  where id = item_row.order_id
  for update;
  if order_row.status not in ('pending', 'accepted', 'preparing')
    or (order_row.payment_method = 'monnify' and order_row.payment_status <> 'paid') then
    raise exception 'Substitutions can only be offered while the order is being prepared.';
  end if;

  select * into original_product from public.products where id = item_row.product_id for update;
  select * into substitute_product from public.products where id = p_substitute_product_id for update;
  if not found
    or substitute_product.store_id <> original_product.store_id
    or substitute_product.unit <> coalesce(item_row.unit_snapshot, original_product.unit)
    or (substitute_product.id <> original_product.id and substitute_product.is_available is not true)
    or (item_row.blending_requested and substitute_product.blending_available is not true)
    or (substitute_product.id = original_product.id
      and substitute_product.stock_quantity + item_row.quantity < p_proposed_quantity)
    or (substitute_product.id <> original_product.id
      and substitute_product.stock_quantity < p_proposed_quantity) then
    raise exception 'Choose an available product from your store with a compatible unit, preparation option, and enough stock.';
  end if;

  if not exists (
    select 1 from public.stores
    where id = original_product.store_id and owner_id = auth.uid()
  ) then
    raise exception 'You can only substitute products in your own store.';
  end if;

  select * into existing_offer
  from public.order_item_substitutions
  where order_item_id = item_row.id
  for update;
  if found and existing_offer.status = 'accepted' then
    raise exception 'This order item already has an approved replacement or quantity change.';
  end if;
  if found and existing_offer.status in ('pending', 'pending_payment', 'refund_pending') then
    raise exception 'This order item already has an unresolved substitution.';
  end if;

  proposed_difference := round(
    p_proposed_quantity * (
      substitute_product.price
      + case when item_row.blending_requested then substitute_product.blending_fee else 0 end
    )
    - item_row.quantity * (
      item_row.unit_price
      + case when item_row.blending_requested then item_row.blending_fee else 0 end
    ),
    2
  );

  if substitute_product.id = original_product.id then
    update public.products
    set stock_quantity = stock_quantity + item_row.quantity - p_proposed_quantity,
        is_available = stock_quantity + item_row.quantity - p_proposed_quantity > 0
          or exists (
            select 1 from jsonb_array_elements(coalesce(variant_options, '[]'::jsonb)) as option(value)
            where coalesce((option.value ->> 'stock')::numeric, 0) > 0
          ),
        updated_at = now()
    where id = substitute_product.id;
  else
    update public.products
    set stock_quantity = stock_quantity - p_proposed_quantity,
        is_available = stock_quantity - p_proposed_quantity > 0
          or exists (
            select 1 from jsonb_array_elements(coalesce(variant_options, '[]'::jsonb)) as option(value)
            where coalesce((option.value ->> 'stock')::numeric, 0) > 0
          ),
        updated_at = now()
    where id = substitute_product.id;
  end if;

  insert into public.order_item_substitutions (
    order_item_id, seller_id, substitute_product_id, status,
    proposed_quantity, proposed_unit_price, price_difference,
    created_at, responded_at, adjustment_payment_id
  ) values (
    item_row.id, auth.uid(), substitute_product.id, 'pending',
    p_proposed_quantity, substitute_product.price, proposed_difference,
    now(), null, null
  )
  on conflict (order_item_id) do update
  set seller_id = excluded.seller_id,
      substitute_product_id = excluded.substitute_product_id,
      status = 'pending',
      proposed_quantity = excluded.proposed_quantity,
      proposed_unit_price = excluded.proposed_unit_price,
      price_difference = excluded.price_difference,
      created_at = now(),
      responded_at = null,
      adjustment_payment_id = null;

  return jsonb_build_object(
    'status', 'pending',
    'proposed_quantity', p_proposed_quantity,
    'proposed_unit_price', substitute_product.price,
    'price_difference', proposed_difference
  );
end;
$$;

drop function if exists public.respond_to_order_item_substitution(uuid, boolean);
create or replace function public.respond_to_order_item_substitution(
  p_order_item_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  item_row public.order_items%rowtype;
  order_row public.orders%rowtype;
  offer_row public.order_item_substitutions%rowtype;
  original_product public.products%rowtype;
  substitute_product public.products%rowtype;
  new_payment_id uuid;
  new_payment_reference text;
  difference_amount numeric(10, 2);
begin
  if auth.uid() is null or p_accept is null then
    raise exception 'Sign in to respond to a substitution.';
  end if;

  select * into item_row
  from public.order_items
  where id = p_order_item_id
  for update;
  if not found then
    raise exception 'This order item is no longer available.';
  end if;
  select * into order_row from public.orders where id = item_row.order_id for update;
  if order_row.buyer_id <> auth.uid() or order_row.status not in ('pending', 'accepted', 'preparing')
    or (order_row.payment_method = 'monnify' and order_row.payment_status <> 'paid') then
    raise exception 'This order is not awaiting a substitution decision.';
  end if;

  select * into offer_row
  from public.order_item_substitutions
  where order_item_id = item_row.id and status = 'pending'
  for update;
  if not found then
    raise exception 'There is no pending substitution offer for this item.';
  end if;

  select * into original_product from public.products where id = item_row.product_id for update;
  select * into substitute_product from public.products where id = offer_row.substitute_product_id for update;
  if not found or substitute_product.price <> offer_row.proposed_unit_price then
    raise exception 'The offered price changed. Ask the seller to send an updated offer before approving.';
  end if;

  if not p_accept then
    if substitute_product.id = original_product.id then
      update public.products
      set stock_quantity = stock_quantity + offer_row.proposed_quantity - item_row.quantity,
          is_available = stock_quantity + offer_row.proposed_quantity - item_row.quantity > 0
            or exists (
              select 1 from jsonb_array_elements(coalesce(variant_options, '[]'::jsonb)) as option(value)
              where coalesce((option.value ->> 'stock')::numeric, 0) > 0
            ),
          updated_at = now()
      where id = substitute_product.id;
    else
      update public.products
      set stock_quantity = stock_quantity + offer_row.proposed_quantity,
          is_available = true,
          updated_at = now()
      where id = substitute_product.id;
    end if;
    update public.order_item_substitutions
    set status = 'declined', responded_at = now()
    where order_item_id = item_row.id;
    return jsonb_build_object('status', 'declined', 'price_difference', offer_row.price_difference);
  end if;

  difference_amount := round(
    offer_row.proposed_quantity * (
      substitute_product.price
      + case when item_row.blending_requested then substitute_product.blending_fee else 0 end
    )
    - item_row.quantity * (
      item_row.unit_price
      + case when item_row.blending_requested then item_row.blending_fee else 0 end
    ),
    2
  );
  if difference_amount <> offer_row.price_difference then
    raise exception 'The offered amount changed. Ask the seller to send an updated offer before approving.';
  end if;
  if difference_amount < 0 and exists (
    select 1 from public.order_refunds
    where order_id = order_row.id and status in ('pending_manual', 'processing')
  ) then
    raise exception 'A refund is already being processed for this order. Wait for support to finish it before approving another price reduction.';
  end if;
  if order_row.total + difference_amount < 0 then
    raise exception 'This adjustment would make the order total invalid.';
  end if;

  if substitute_product.id <> original_product.id then
    update public.products
    set stock_quantity = stock_quantity + item_row.quantity,
        is_available = is_available or stock_quantity = 0,
        updated_at = now()
    where id = original_product.id;
  end if;

  update public.order_items
  set product_id = substitute_product.id,
      quantity = offer_row.proposed_quantity,
      unit_price = substitute_product.price,
      unit_snapshot = substitute_product.unit,
      variant_id = null,
      variant_label = null,
      blending_fee = case when item_row.blending_requested then substitute_product.blending_fee else 0 end
  where id = item_row.id;

  update public.orders
  set total = round(total + difference_amount, 2),
      updated_at = now()
  where id = order_row.id;

  if difference_amount > 0 and order_row.payment_method = 'monnify'
    and not coalesce(order_row.payment_simulated, false) then
    new_payment_reference := 'GBADJ-' || replace(gen_random_uuid()::text, '-', '');
    insert into public.order_adjustment_payments (
      order_id, order_item_id, buyer_id, store_id, amount, payment_reference
    ) values (
      order_row.id, item_row.id, auth.uid(), substitute_product.store_id,
      difference_amount, new_payment_reference
    )
    returning id into new_payment_id;
    update public.order_item_substitutions
    set status = 'pending_payment',
        price_difference = difference_amount,
        adjustment_payment_id = new_payment_id,
        responded_at = now()
    where order_item_id = item_row.id;
    return jsonb_build_object(
      'status', 'pending_payment',
      'price_difference', difference_amount,
      'payment_id', new_payment_id
    );
  elsif difference_amount < 0 and order_row.payment_method = 'monnify'
    and not coalesce(order_row.payment_simulated, false) then
    insert into public.order_refunds (order_id, buyer_id, amount, admin_note)
    values (
      order_row.id, auth.uid(), abs(difference_amount),
      'Manual refund required for an approved substitution or quantity adjustment.'
    )
    on conflict (order_id) do update
    set amount = case
          when public.order_refunds.status in ('refunded', 'rejected') then excluded.amount
          else public.order_refunds.amount + excluded.amount
        end,
        status = 'pending_manual',
        provider_reference = null,
        admin_note = 'Manual refund required for an approved substitution or quantity adjustment.',
        reviewed_by = null,
        reviewed_at = null,
        created_at = now();
    update public.order_item_substitutions
    set status = 'refund_pending',
        price_difference = difference_amount,
        responded_at = now()
    where order_item_id = item_row.id;
    return jsonb_build_object('status', 'refund_pending', 'price_difference', difference_amount);
  end if;

  update public.order_item_substitutions
  set status = 'accepted', price_difference = difference_amount, responded_at = now()
  where order_item_id = item_row.id;
  return jsonb_build_object('status', 'accepted', 'price_difference', difference_amount);
end;
$$;

create or replace function public.admin_record_monnify_adjustment_payment(
  p_payment_id uuid,
  p_payment_reference text,
  p_amount_paid numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  payment_row public.order_adjustment_payments%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'This payment confirmation can only be recorded by the trusted payment service.';
  end if;
  select * into payment_row
  from public.order_adjustment_payments
  where id = p_payment_id
  for update;
  if not found then raise exception 'The order adjustment payment was not found.'; end if;
  if payment_row.payment_reference <> p_payment_reference
    or abs(payment_row.amount - p_amount_paid) > 0.01 then
    raise exception 'The verified payment does not match the saved order adjustment.';
  end if;
  if payment_row.status = 'paid' then return; end if;

  update public.order_adjustment_payments
  set status = 'paid', paid_at = now()
  where id = payment_row.id;
  update public.order_item_substitutions
  set status = 'accepted', responded_at = now()
  where order_item_id = payment_row.order_item_id
    and adjustment_payment_id = payment_row.id
    and status = 'pending_payment';
end;
$$;

revoke all on function public.admin_record_monnify_adjustment_payment(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.admin_record_monnify_adjustment_payment(uuid, text, numeric) to service_role;

revoke all on function public.offer_order_item_substitution(uuid, uuid, numeric) from public, anon;
revoke all on function public.respond_to_order_item_substitution(uuid, boolean) from public, anon;
grant execute on function public.offer_order_item_substitution(uuid, uuid, numeric) to authenticated;
grant execute on function public.respond_to_order_item_substitution(uuid, boolean) to authenticated;

create or replace function public.finish_substitution_after_refund()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  outstanding_amount numeric(10, 2);
begin
  if new.status = 'refunded' and old.status is distinct from new.status then
    select coalesce(sum(abs(offer.price_difference)), 0)
    into outstanding_amount
    from public.order_item_substitutions offer
    join public.order_items item on item.id = offer.order_item_id
    where item.order_id = new.order_id and offer.status = 'refund_pending';
    if outstanding_amount > new.amount then
      raise exception 'The recorded refund is smaller than the approved substitution refunds.';
    end if;
    update public.order_item_substitutions offer
    set status = 'accepted'
    from public.order_items item
    where item.id = offer.order_item_id
      and item.order_id = new.order_id
      and offer.status = 'refund_pending';
  end if;
  return new;
end;
$$;

drop trigger if exists finish_substitution_after_refund on public.order_refunds;
create trigger finish_substitution_after_refund
  before update of status on public.order_refunds
  for each row execute function public.finish_substitution_after_refund();

create table if not exists public.order_delivery_otps (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  fulfillment_id uuid references public.order_delivery_fulfillments(id) on delete cascade,
  code text not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists order_delivery_otps_fulfillment_unique_idx
  on public.order_delivery_otps(fulfillment_id) where fulfillment_id is not null;
create unique index if not exists order_delivery_otps_legacy_order_unique_idx
  on public.order_delivery_otps(order_id) where fulfillment_id is null;
alter table public.order_delivery_otps enable row level security;
revoke all on public.order_delivery_otps from public, anon, authenticated;

create or replace function public.issue_delivery_fulfillment_otp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'out_for_delivery' and old.status is distinct from new.status then
    insert into public.order_delivery_otps (order_id, fulfillment_id, code, expires_at)
    values (
      new.order_id, new.id,
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
      now() + interval '24 hours'
    )
    on conflict (fulfillment_id) where fulfillment_id is not null do update
    set code = excluded.code, attempts = 0, expires_at = excluded.expires_at,
        consumed_at = null, created_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists issue_delivery_fulfillment_otp on public.order_delivery_fulfillments;
create trigger issue_delivery_fulfillment_otp
  after update of status on public.order_delivery_fulfillments
  for each row execute function public.issue_delivery_fulfillment_otp();

create or replace function public.issue_legacy_order_delivery_otp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'out_for_delivery' and old.status is distinct from new.status
    and new.assigned_delivery_id is not null
    and not exists (
      select 1 from public.order_delivery_fulfillments
      where order_id = new.id
    ) then
    insert into public.order_delivery_otps (order_id, code, expires_at)
    values (
      new.id,
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
      now() + interval '24 hours'
    )
    on conflict (order_id) where fulfillment_id is null do update
    set code = excluded.code, attempts = 0, expires_at = excluded.expires_at,
        consumed_at = null, created_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists issue_legacy_order_delivery_otp on public.orders;
create trigger issue_legacy_order_delivery_otp
  after update of status on public.orders
  for each row execute function public.issue_legacy_order_delivery_otp();

insert into public.order_delivery_otps (order_id, fulfillment_id, code, expires_at)
select fulfillment.order_id, fulfillment.id,
  upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  now() + interval '24 hours'
from public.order_delivery_fulfillments fulfillment
join public.orders order_row on order_row.id = fulfillment.order_id
where fulfillment.status = 'out_for_delivery'
  and order_row.status = 'out_for_delivery'
on conflict (fulfillment_id) where fulfillment_id is not null do nothing;

insert into public.order_delivery_otps (order_id, code, expires_at)
select order_row.id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  now() + interval '24 hours'
from public.orders order_row
where order_row.status = 'out_for_delivery'
  and order_row.assigned_delivery_id is not null
  and not exists (
    select 1 from public.order_delivery_fulfillments fulfillment
    where fulfillment.order_id = order_row.id
  )
on conflict (order_id) where fulfillment_id is null do nothing;

create or replace function public.get_buyer_delivery_otp(
  p_order_id uuid,
  p_fulfillment_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  otp_row public.order_delivery_otps%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.orders
    where id = p_order_id
      and buyer_id = auth.uid()
      and status = 'out_for_delivery'
      and (payment_method <> 'monnify' or payment_status = 'paid')
  ) then
    raise exception 'The handoff code is available only to the buyer during an active, paid delivery.';
  end if;
  if p_fulfillment_id is not null and not exists (
    select 1 from public.order_delivery_fulfillments
    where id = p_fulfillment_id and order_id = p_order_id and status = 'out_for_delivery'
  ) then
    raise exception 'This pickup is not currently out for delivery.';
  end if;
  if p_fulfillment_id is null and exists (
    select 1 from public.order_delivery_fulfillments where order_id = p_order_id
  ) then
    raise exception 'Select an active pickup to view its handoff code.';
  end if;

  select * into otp_row
  from public.order_delivery_otps
  where order_id = p_order_id
    and fulfillment_id is not distinct from p_fulfillment_id
  for update;
  if not found or otp_row.consumed_at is not null or otp_row.attempts >= 5 then
    raise exception 'This handoff code is no longer available. Contact GetBuy support.';
  end if;
  if otp_row.expires_at <= now() then
    update public.order_delivery_otps
    set code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
        attempts = 0,
        expires_at = now() + interval '24 hours',
        created_at = now()
    where id = otp_row.id
    returning * into otp_row;
  end if;
  return otp_row.code;
end;
$$;

revoke all on function public.get_buyer_delivery_otp(uuid, uuid) from public, anon;
grant execute on function public.get_buyer_delivery_otp(uuid, uuid) to authenticated;

create or replace function public.prevent_order_completion_without_delivery_otp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'completed' and old.status is distinct from new.status then
    if exists (
      select 1 from public.order_delivery_fulfillments
      where order_id = new.id
    ) then
      if exists (
        select 1
        from public.order_delivery_fulfillments fulfillment
        left join public.order_delivery_otps otp on otp.fulfillment_id = fulfillment.id
        where fulfillment.order_id = new.id
          and (otp.id is null or otp.consumed_at is null)
      ) then
        raise exception 'Every delivery handoff must be confirmed with its buyer code.';
      end if;
    elsif not exists (
      select 1 from public.order_delivery_otps otp
      where otp.order_id = new.id
        and otp.fulfillment_id is null
        and otp.consumed_at is not null
    ) then
      raise exception 'Confirm the buyer handoff code before completing this delivery.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_order_completion_without_delivery_otp on public.orders;
create trigger prevent_order_completion_without_delivery_otp
  before update of status on public.orders
  for each row execute function public.prevent_order_completion_without_delivery_otp();

drop function if exists public.complete_delivery_fulfillment_with_proof(uuid, text);
create or replace function public.complete_delivery_fulfillment_with_proof(
  p_fulfillment_id uuid,
  p_delivery_proof_path text,
  p_otp_code text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  fulfillment public.order_delivery_fulfillments%rowtype;
  order_row public.orders%rowtype;
  otp_row public.order_delivery_otps%rowtype;
  all_completed boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'delivery'
  ) then
    raise exception 'A signed-in delivery partner is required.';
  end if;
  select * into fulfillment
  from public.order_delivery_fulfillments
  where id = p_fulfillment_id
    and rider_id = auth.uid()
    and status = 'out_for_delivery'
  for update;
  if not found then
    raise exception 'This assigned delivery is not awaiting completion.';
  end if;
  select * into order_row from public.orders
  where id = fulfillment.order_id
    and status = 'out_for_delivery'
    and (payment_method <> 'monnify' or payment_status = 'paid')
  for update;
  if not found then raise exception 'This order is not eligible for delivery completion.'; end if;
  if p_delivery_proof_path is null
    or (storage.foldername(p_delivery_proof_path))[1] <> fulfillment.order_id::text
    or (storage.foldername(p_delivery_proof_path))[2] <> auth.uid()::text
    or not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'delivery-proofs' and object.name = p_delivery_proof_path
    ) then
    raise exception 'Upload a valid delivery photo before completing this delivery.';
  end if;

  select * into otp_row
  from public.order_delivery_otps
  where order_id = fulfillment.order_id and fulfillment_id = fulfillment.id
  for update;
  if not found or otp_row.consumed_at is not null or otp_row.expires_at <= now() then
    return 'expired';
  end if;
  if otp_row.attempts >= 5 then return 'locked'; end if;
  if p_otp_code is null or upper(trim(p_otp_code)) !~ '^[0-9A-F]{8}$'
    or upper(trim(p_otp_code)) <> otp_row.code then
    update public.order_delivery_otps
    set attempts = least(attempts + 1, 5)
    where id = otp_row.id;
    if otp_row.attempts + 1 >= 5 then return 'locked'; end if;
    return 'invalid_code';
  end if;

  update public.order_delivery_otps set consumed_at = now() where id = otp_row.id;
  update public.order_delivery_fulfillments
  set status = 'completed', delivery_proof_path = p_delivery_proof_path, updated_at = now()
  where id = fulfillment.id;
  select bool_and(status = 'completed') into all_completed
  from public.order_delivery_fulfillments
  where order_id = fulfillment.order_id;
  if all_completed then
    update public.orders
    set status = 'completed', delivery_proof_path = p_delivery_proof_path, updated_at = now()
    where id = fulfillment.order_id and status = 'out_for_delivery';
    return 'order_completed';
  end if;
  return 'fulfillment_completed';
end;
$$;

drop function if exists public.complete_delivery_with_proof(uuid, text);
create or replace function public.complete_delivery_with_proof(
  p_order_id uuid,
  p_delivery_proof_path text,
  p_otp_code text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.orders%rowtype;
  otp_row public.order_delivery_otps%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'delivery'
  ) then
    raise exception 'A signed-in delivery partner is required.';
  end if;
  select * into order_row
  from public.orders
  where id = p_order_id
    and assigned_delivery_id = auth.uid()
    and status = 'out_for_delivery'
    and (payment_method <> 'monnify' or payment_status = 'paid')
    and not exists (
      select 1 from public.order_delivery_fulfillments where order_id = p_order_id
    )
  for update;
  if not found then
    raise exception 'This assigned order is not awaiting delivery completion.';
  end if;
  if p_delivery_proof_path is null
    or (storage.foldername(p_delivery_proof_path))[1] <> p_order_id::text
    or (storage.foldername(p_delivery_proof_path))[2] <> auth.uid()::text
    or not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'delivery-proofs' and object.name = p_delivery_proof_path
    ) then
    raise exception 'Upload a valid delivery photo before completing this order.';
  end if;

  select * into otp_row
  from public.order_delivery_otps
  where order_id = p_order_id and fulfillment_id is null
  for update;
  if not found or otp_row.consumed_at is not null or otp_row.expires_at <= now() then
    return 'expired';
  end if;
  if otp_row.attempts >= 5 then return 'locked'; end if;
  if p_otp_code is null or upper(trim(p_otp_code)) !~ '^[0-9A-F]{8}$'
    or upper(trim(p_otp_code)) <> otp_row.code then
    update public.order_delivery_otps
    set attempts = least(attempts + 1, 5)
    where id = otp_row.id;
    if otp_row.attempts + 1 >= 5 then return 'locked'; end if;
    return 'invalid_code';
  end if;

  update public.order_delivery_otps set consumed_at = now() where id = otp_row.id;
  update public.orders
  set status = 'completed', delivery_proof_path = p_delivery_proof_path, updated_at = now()
  where id = p_order_id;
  return 'order_completed';
end;
$$;

revoke all on function public.complete_delivery_fulfillment_with_proof(uuid, text, text) from public, anon;
revoke all on function public.complete_delivery_with_proof(uuid, text, text) from public, anon;
grant execute on function public.complete_delivery_fulfillment_with_proof(uuid, text, text) to authenticated;
grant execute on function public.complete_delivery_with_proof(uuid, text, text) to authenticated;

revoke all on function public.issue_delivery_fulfillment_otp() from public, anon, authenticated;
revoke all on function public.issue_legacy_order_delivery_otp() from public, anon, authenticated;
revoke all on function public.prevent_order_completion_without_delivery_otp() from public, anon, authenticated;
revoke all on function public.finish_substitution_after_refund() from public, anon, authenticated;
revoke all on function public.notify_product_price_changes() from public, anon, authenticated;
revoke all on function public.track_product_price_update() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
