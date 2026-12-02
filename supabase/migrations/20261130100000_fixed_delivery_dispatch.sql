begin;

create table if not exists public.order_seller_fulfillments (
  order_id uuid not null references public.orders(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'preparing', 'ready')),
  updated_at timestamptz not null default now(),
  primary key (order_id, seller_id)
);

create index if not exists order_seller_fulfillments_seller_status_idx
  on public.order_seller_fulfillments(seller_id, status);

alter table public.order_seller_fulfillments enable row level security;
revoke all on public.order_seller_fulfillments from public, anon, authenticated;

create or replace function public.rider_covers_order(p_rider_id uuid, p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select exists (
    select 1
    from public.order_delivery_fulfillments fulfillment
    where fulfillment.order_id = p_order_id
  )
  and not exists (
    select 1
    from public.order_delivery_fulfillments fulfillment
    where fulfillment.order_id = p_order_id
      and not exists (
        select 1
        from public.profiles rider_profile
        where rider_profile.id = p_rider_id
          and rider_profile.role = 'delivery'
          and (
            regexp_replace(lower(btrim(coalesce(
              nullif(btrim(rider_profile.area), ''),
              nullif(btrim(rider_profile.location), ''),
              ''
            ))), '\s+', ' ', 'g')
              = regexp_replace(lower(btrim(fulfillment.market_area)), '\s+', ' ', 'g')
            or exists (
              select 1
              from regexp_split_to_table(
                coalesce(
                  nullif(btrim(rider_profile.area), ''),
                  nullif(btrim(rider_profile.location), ''),
                  ''
                ),
                '[,;·]'
              ) as service_area(value)
              where regexp_replace(lower(btrim(service_area.value)), '\s+', ' ', 'g')
                = regexp_replace(lower(btrim(fulfillment.market_area)), '\s+', ' ', 'g')
            )
          )
      )
  );
$$;

revoke all on function public.rider_covers_order(uuid, uuid) from public, anon, authenticated;

create or replace function public.create_order_delivery_fulfillments()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  insert into public.order_seller_fulfillments (order_id, seller_id, status)
  select distinct inserted_item.order_id, store.owner_id, 'pending'
  from inserted_items inserted_item
  join public.orders order_row on order_row.id = inserted_item.order_id
  join public.order_items item on item.order_id = inserted_item.order_id
  join public.products product on product.id = item.product_id
  join public.stores store on store.id = product.store_id
  where order_row.payment_status = 'pending'
  on conflict (order_id, seller_id) do nothing;

  insert into public.order_delivery_fulfillments (
    order_id, market_area, pickup_details, recommended_fee, offered_fee, status
  )
  select
    order_row.id,
    lower(trim(coalesce(nullif(store.market_area, ''), 'Unspecified market'))),
    coalesce(string_agg(distinct nullif(trim(store.pickup_details), ''), ' · '), ''),
    case when lower(trim(order_row.delivery_address)) like '%kubwa%' then 1000 else 2000 end,
    case when lower(trim(order_row.delivery_address)) like '%kubwa%' then 1000 else 2000 end,
    'approved'
  from inserted_items inserted_item
  join public.orders order_row on order_row.id = inserted_item.order_id
  join public.products product on product.id = inserted_item.product_id
  join public.stores store on store.id = product.store_id
  where order_row.payment_status = 'pending'
  group by order_row.id, lower(trim(coalesce(nullif(store.market_area, ''), 'Unspecified market')))
  on conflict (order_id, market_area) do nothing;

  with inserted_orders as (
    select distinct order_id from inserted_items
  ),
  fixed_fees as (
    select fulfillment.order_id, sum(fulfillment.recommended_fee) as delivery_total
    from public.order_delivery_fulfillments fulfillment
    join inserted_orders on inserted_orders.order_id = fulfillment.order_id
    group by fulfillment.order_id
  )
  update public.orders order_row
  set total = order_row.total
    - case when lower(trim(order_row.delivery_address)) like '%kubwa%' then 1000 else 2000 end
    + fixed_fees.delivery_total,
    updated_at = now()
  from fixed_fees
  where order_row.id = fixed_fees.order_id
    and order_row.payment_status = 'pending';

  return null;
end;
$$;

revoke all on function public.create_order_delivery_fulfillments() from public, anon, authenticated;

insert into public.order_seller_fulfillments (order_id, seller_id, status)
select distinct order_row.id, store.owner_id,
  case
    when order_row.status in ('accepted', 'preparing', 'ready') then order_row.status::text
    else 'pending'
  end
from public.orders order_row
join public.order_items item on item.order_id = order_row.id
join public.products product on product.id = item.product_id
join public.stores store on store.id = product.store_id
on conflict (order_id, seller_id) do nothing;

with pending_order_fees as (
  select
    fulfillment.order_id,
    sum(fulfillment.recommended_fee) as fixed_delivery_total,
    coalesce(sum(fulfillment.offered_fee) filter (where fulfillment.status = 'approved'), 0) as approved_delivery_total,
    bool_and(fulfillment.status = 'approved') as all_fees_approved
  from public.order_delivery_fulfillments fulfillment
  join public.orders order_row on order_row.id = fulfillment.order_id
  where order_row.status = 'pending'
    and order_row.payment_status = 'pending'
  group by fulfillment.order_id
)
update public.orders order_row
set total = case
      when pending_order_fees.all_fees_approved then
        order_row.total - pending_order_fees.approved_delivery_total + pending_order_fees.fixed_delivery_total
      else
        order_row.total
          - case when lower(trim(order_row.delivery_address)) like '%kubwa%' then 1000 else 2000 end
          + pending_order_fees.fixed_delivery_total
    end,
    assigned_delivery_id = null,
    updated_at = now()
from pending_order_fees
where order_row.id = pending_order_fees.order_id;

update public.order_delivery_fulfillments fulfillment
set rider_id = null,
    offered_fee = recommended_fee,
    status = 'approved',
    updated_at = now()
from public.orders order_row
where order_row.id = fulfillment.order_id
  and order_row.status = 'pending'
  and order_row.payment_status = 'pending';

drop trigger if exists notify_riders_delivery_fee_request on public.order_delivery_fulfillments;

create or replace function public.get_available_delivery_fee_offers()
returns table (
  fulfillment_id uuid,
  order_id uuid,
  market_area text,
  pickup_details text,
  delivery_address text,
  recommended_fee numeric,
  items_summary text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles profile
    join public.delivery_partners partner on partner.id = profile.id
    join public.rider_verifications verification on verification.rider_id = profile.id
    where profile.id = auth.uid()
      and profile.role = 'delivery'
      and partner.is_available
      and verification.status = 'verified'
  ) then
    raise exception 'A verified, available delivery account is required to view delivery jobs.';
  end if;

  return;
end;
$$;

create or replace function public.submit_delivery_fee_offer(
  p_fulfillment_id uuid,
  p_offered_fee numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  raise exception 'Rider fee offers are no longer used. Fixed delivery fees are set at checkout.';
end;
$$;

create or replace function public.approve_order_delivery_fees(p_order_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.orders%rowtype;
  fulfillment_count integer;
  all_fees_approved boolean;
begin
  select * into order_row
  from public.orders
  where id = p_order_id and buyer_id = auth.uid()
  for update;
  if not found then
    raise exception 'This order was not found for your account.';
  end if;
  if order_row.payment_status <> 'pending' or order_row.status <> 'pending' then
    raise exception 'Payment can only be started for an unpaid order.';
  end if;

  select count(*), coalesce(bool_and(status = 'approved'), false)
  into fulfillment_count, all_fees_approved
  from public.order_delivery_fulfillments
  where order_id = p_order_id;
  if fulfillment_count = 0 or not all_fees_approved then
    raise exception 'Fixed delivery fees are not ready for payment.';
  end if;

  return order_row.total;
end;
$$;

create or replace function public.get_seller_dashboard_orders()
returns table (
  order_id uuid,
  status public.order_status,
  delivery_address text,
  total numeric,
  assigned_delivery_id uuid,
  items_summary text
)
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles profile
    where profile.id = auth.uid() and profile.role = 'seller'
  ) then
    raise exception 'A seller account is required.';
  end if;

  return query
  select
    order_row.id,
    coalesce(seller_fulfillment.status, order_row.status::text)::public.order_status,
    order_row.delivery_address,
    sum(item.quantity * item.unit_price),
    order_row.assigned_delivery_id,
    string_agg(format('%s × %s %s', item.quantity, product.name, product.unit), E'\n' order by product.name)
  from public.orders order_row
  join public.order_items item on item.order_id = order_row.id
  join public.products product on product.id = item.product_id
  join public.stores store on store.id = product.store_id
  left join public.order_seller_fulfillments seller_fulfillment
    on seller_fulfillment.order_id = order_row.id
    and seller_fulfillment.seller_id = auth.uid()
  where store.owner_id = auth.uid()
    and (order_row.payment_method <> 'monnify' or order_row.payment_status = 'paid')
    and coalesce(seller_fulfillment.status, order_row.status::text)
      in ('pending', 'accepted', 'preparing', 'ready')
  group by order_row.id, seller_fulfillment.status
  order by order_row.created_at desc
  limit 10;
end;
$$;

create or replace function public.advance_seller_order(
  p_order_id uuid,
  p_expected_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.orders%rowtype;
  seller_fulfillment public.order_seller_fulfillments%rowtype;
  next_seller_status text;
  all_sellers_ready boolean;
  any_seller_preparing boolean;
  any_seller_accepted boolean;
  overall_status public.order_status;
  order_status_changed boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles profile
    where profile.id = auth.uid() and profile.role = 'seller'
  ) then
    raise exception 'A seller account is required.';
  end if;

  select * into order_row
  from public.orders
  where id = p_order_id
  for update;
  if not found
    or order_row.status not in ('pending', 'accepted', 'preparing', 'ready')
    or (order_row.payment_method = 'monnify' and order_row.payment_status <> 'paid') then
    raise exception 'This order is no longer available for seller updates.';
  end if;

  select * into seller_fulfillment
  from public.order_seller_fulfillments
  where order_id = p_order_id and seller_id = auth.uid()
  for update;
  if not found or p_expected_status is null or seller_fulfillment.status <> p_expected_status then
    raise exception 'This order changed before your update. Refresh the dashboard and try again.';
  end if;

  next_seller_status := case seller_fulfillment.status
    when 'pending' then 'accepted'
    when 'accepted' then 'preparing'
    when 'preparing' then 'ready'
    else null
  end;
  if next_seller_status is null then
    raise exception 'This seller order is already ready.';
  end if;

  if next_seller_status = 'ready' and exists (
    select 1
    from public.order_items item
    join public.order_item_substitutions substitution
      on substitution.order_item_id = item.id
    join public.products product on product.id = item.product_id
    join public.stores store on store.id = product.store_id
    where item.order_id = p_order_id
      and store.owner_id = auth.uid()
      and substitution.status = 'pending'
  ) then
    raise exception 'Wait for the buyer to approve or decline all substitutions before marking your items ready.';
  end if;

  update public.order_seller_fulfillments
  set status = next_seller_status, updated_at = now()
  where order_id = p_order_id and seller_id = auth.uid();

  select
    bool_and(status = 'ready'),
    bool_or(status in ('preparing', 'ready')),
    bool_or(status in ('accepted', 'preparing', 'ready'))
  into all_sellers_ready, any_seller_preparing, any_seller_accepted
  from public.order_seller_fulfillments
  where order_id = p_order_id;

  overall_status := case
    when all_sellers_ready then 'ready'::public.order_status
    when any_seller_preparing then 'preparing'::public.order_status
    when any_seller_accepted then 'accepted'::public.order_status
    else 'pending'::public.order_status
  end;

  order_status_changed := order_row.status is distinct from overall_status;
  if order_status_changed then
    perform set_config('getbuy.seller_order_update', 'true', true);
    update public.orders
    set status = overall_status, updated_at = now()
    where id = p_order_id;
  end if;

  return jsonb_build_object(
    'overall_status', overall_status,
    'order_status_changed', order_status_changed
  );
end;
$$;

revoke all on function public.advance_seller_order(uuid, text) from public, anon, authenticated;
grant execute on function public.advance_seller_order(uuid, text) to authenticated;

create or replace function public.prevent_direct_seller_order_status_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if auth.uid() is not null
    and new.status is distinct from old.status
    and exists (
      select 1 from public.profiles profile
      where profile.id = auth.uid() and profile.role = 'seller'
    )
    and current_setting('getbuy.seller_order_update', true) is distinct from 'true' then
    raise exception 'Use the seller order workflow to update order preparation status.';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_direct_seller_order_status_update() from public, anon, authenticated;
drop trigger if exists prevent_direct_seller_order_status_update on public.orders;
create trigger prevent_direct_seller_order_status_update
  before update of status on public.orders
  for each row execute function public.prevent_direct_seller_order_status_update();

create or replace function public.get_delivery_dashboard()
returns table (
  id uuid,
  status public.order_status,
  delivery_address text,
  total numeric,
  assigned_delivery_id uuid,
  buyer_name text,
  buyer_directions text,
  pickup_details text,
  items_summary text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles profile
    where profile.id = auth.uid() and profile.role = 'delivery'
  ) then
    raise exception 'A delivery partner account is required.';
  end if;

  return query
  select
    order_row.id,
    order_row.status,
    order_row.delivery_address,
    order_row.total,
    order_row.assigned_delivery_id,
    coalesce(buyer.full_name, ''),
    coalesce(buyer.directions, ''),
    coalesce(
      string_agg(distinct nullif(concat_ws(' · ', nullif(store.name, ''), nullif(store.market_area, ''), nullif(store.pickup_details, '')), ''), ' | '),
      'Pickup details unavailable'
    ),
    coalesce(string_agg(format('%s %s %s', item.quantity, product.unit, product.name), ' + ' order by product.name), 'Order items unavailable'),
    order_row.updated_at
  from public.orders order_row
  left join public.profiles buyer on buyer.id = order_row.buyer_id
  left join public.order_items item on item.order_id = order_row.id
  left join public.products product on product.id = item.product_id
  left join public.stores store on store.id = product.store_id
  where (order_row.payment_method <> 'monnify' or order_row.payment_status = 'paid')
    and (
      (
        order_row.assigned_delivery_id = auth.uid()
        and (
          order_row.status in ('ready', 'out_for_delivery')
          or (order_row.status = 'completed' and order_row.updated_at >= date_trunc('day', now()))
        )
      )
      or (
        order_row.status = 'ready'
        and order_row.assigned_delivery_id is null
        and exists (
          select 1
          from public.delivery_partners partner
          join public.rider_verifications verification
            on verification.rider_id = partner.id and verification.status = 'verified'
          where partner.id = auth.uid()
            and partner.is_available
            and public.rider_covers_order(auth.uid(), order_row.id)
        )
      )
    )
  group by order_row.id, buyer.full_name, buyer.directions
  order by order_row.updated_at desc;
end;
$$;

create or replace function public.claim_delivery_order(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  claimed_order_id uuid;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles profile
    join public.delivery_partners partner on partner.id = profile.id
    join public.rider_verifications verification on verification.rider_id = profile.id
    where profile.id = auth.uid()
      and profile.role = 'delivery'
      and partner.is_available
      and verification.status = 'verified'
  ) then
    raise exception 'A verified, available delivery partner account is required.';
  end if;

  update public.orders order_row
  set assigned_delivery_id = auth.uid(), updated_at = now()
  where order_row.id = p_order_id
    and order_row.status = 'ready'
    and order_row.assigned_delivery_id is null
    and (order_row.payment_method <> 'monnify' or order_row.payment_status = 'paid')
    and public.rider_covers_order(auth.uid(), order_row.id)
  returning order_row.id into claimed_order_id;
  if claimed_order_id is null then return false; end if;

  update public.order_delivery_fulfillments
  set rider_id = auth.uid(),
      offered_fee = coalesce(offered_fee, recommended_fee),
      status = 'ready',
      updated_at = now()
  where order_id = claimed_order_id and rider_id is null;
  return true;
end;
$$;

create or replace function public.notify_riders_when_order_ready()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'ready'
    and old.status is distinct from new.status
    and new.assigned_delivery_id is null
    and (new.payment_method <> 'monnify' or new.payment_status = 'paid') then
    insert into public.user_notifications (
      user_id, order_id, event_type, event_key, title, body, payload
    )
    select partner.id, new.id, 'order_ready',
      'order_ready:' || new.id::text,
      'Delivery pickup available',
      'Order #' || left(new.id::text, 6) || ' is ready for pickup in ' ||
        coalesce(nullif(string_agg(distinct fulfillment.market_area, ', '), ''), 'your service area') || '.',
      jsonb_build_object('order_id', new.id, 'status', new.status)
    from public.delivery_partners partner
    join public.profiles profile on profile.id = partner.id and profile.role = 'delivery'
    join public.rider_verifications verification
      on verification.rider_id = partner.id and verification.status = 'verified'
    join public.order_delivery_fulfillments fulfillment on fulfillment.order_id = new.id
    where partner.is_available
      and public.rider_covers_order(partner.id, new.id)
    group by partner.id
    on conflict (user_id, event_key) do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.notify_riders_when_order_claimed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if old.assigned_delivery_id is not null
    or new.assigned_delivery_id is null
    or new.status <> 'ready' then
    return new;
  end if;

  insert into public.user_notifications (
    user_id, order_id, event_type, event_key, title, body, payload
  )
  select partner.id, new.id, 'order_progress',
    'delivery_claimed:' || new.id::text || ':' || new.assigned_delivery_id::text,
    'Delivery already claimed',
    'Another rider accepted order #' || left(new.id::text, 6) || '.',
    jsonb_build_object('order_id', new.id, 'status', 'claimed')
  from public.delivery_partners partner
  join public.profiles profile on profile.id = partner.id and profile.role = 'delivery'
  join public.rider_verifications verification
    on verification.rider_id = partner.id and verification.status = 'verified'
  where partner.is_available
    and partner.id <> new.assigned_delivery_id
    and public.rider_covers_order(partner.id, new.id)
  on conflict (user_id, event_key) do nothing;

  return new;
end;
$$;

revoke all on function public.notify_riders_when_order_claimed() from public, anon, authenticated;
drop trigger if exists notify_riders_after_order_claimed on public.orders;
create trigger notify_riders_after_order_claimed
  after update of assigned_delivery_id on public.orders
  for each row execute function public.notify_riders_when_order_claimed();

commit;
