begin;

alter table public.order_delivery_fulfillments
  add column if not exists distance_meters bigint not null default 0
    check (distance_meters >= 0);

alter table public.payout_accounts
  add column if not exists bank_code text not null default '';

alter table public.marketplace_payouts
  add column if not exists monnify_transfer_status text not null default 'not_started'
    check (monnify_transfer_status in ('not_started', 'processing', 'failed', 'paid')),
  add column if not exists monnify_transfer_reference text,
  add column if not exists monnify_transfer_error text;

create unique index if not exists marketplace_payouts_monnify_transfer_reference_idx
  on public.marketplace_payouts (monnify_transfer_reference)
  where monnify_transfer_reference is not null;

create or replace function public.prevent_manual_rider_payout_during_monnify_transfer()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.payout_type = 'rider'
    and old.status = 'due'
    and new.status = 'paid'
    and old.monnify_transfer_status = 'processing'
    and new.monnify_transfer_status <> 'paid' then
    raise exception 'A Monnify rider transfer is still processing. Do not send a second payment.';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_manual_rider_payout_during_monnify_transfer
  on public.marketplace_payouts;
create trigger prevent_manual_rider_payout_during_monnify_transfer
  before update of status on public.marketplace_payouts
  for each row execute function public.prevent_manual_rider_payout_during_monnify_transfer();

create or replace function public.get_my_payout_account_details()
returns table (bank_name text, bank_code text, account_name text, account_number text)
language sql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select account.bank_name, account.bank_code, account.account_name, account.account_number
  from public.payout_accounts account
  where account.user_id = auth.uid()
    and exists (
      select 1 from public.profiles profile
      where profile.id = auth.uid() and profile.role in ('seller', 'delivery')
    );
$$;

create or replace function public.save_my_payout_account_with_code(
  p_bank_name text,
  p_bank_code text,
  p_account_name text,
  p_account_number text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  normalized_number text := regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g');
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles profile
    where profile.id = auth.uid() and profile.role in ('seller', 'delivery')
  ) then
    raise exception 'A signed-in seller or delivery partner account is required.';
  end if;
  if nullif(trim(p_bank_name), '') is null or length(trim(p_bank_name)) > 100 then
    raise exception 'Enter a valid bank name.';
  end if;
  if coalesce(trim(p_bank_code), '') !~ '^[0-9A-Za-z]{2,20}$' then
    raise exception 'Choose a valid Monnify bank code.';
  end if;
  if nullif(trim(p_account_name), '') is null or length(trim(p_account_name)) > 120 then
    raise exception 'Enter the account holder name.';
  end if;
  if normalized_number !~ '^[0-9]{10}$' then
    raise exception 'Enter a valid 10-digit Nigerian bank account number.';
  end if;

  insert into public.payout_accounts (
    user_id, bank_name, bank_code, account_name, account_number, updated_at
  )
  values (
    auth.uid(), trim(p_bank_name), trim(p_bank_code), trim(p_account_name), normalized_number, now()
  )
  on conflict (user_id) do update
  set bank_name = excluded.bank_name,
      bank_code = excluded.bank_code,
      account_name = excluded.account_name,
      account_number = excluded.account_number,
      updated_at = now();
end;
$$;

create or replace function public.admin_set_order_delivery_route_fees(
  p_order_id uuid,
  p_delivery_fees jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.orders%rowtype;
  fulfillment_count integer;
  updated_count integer;
  previous_delivery_total numeric(10, 2);
  route_delivery_total numeric(10, 2);
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to set road-route delivery fees.';
  end if;
  if jsonb_typeof(p_delivery_fees) <> 'array' or jsonb_array_length(p_delivery_fees) = 0 then
    raise exception 'At least one calculated delivery route is required.';
  end if;

  select * into order_row
  from public.orders
  where id = p_order_id
  for update;
  if not found or order_row.status <> 'pending' or order_row.payment_status <> 'pending' then
    raise exception 'Route fees can only be updated for an unpaid pending order.';
  end if;

  perform 1
  from public.order_delivery_fulfillments
  where order_id = p_order_id
  for update;
  select count(*), coalesce(sum(coalesce(offered_fee, recommended_fee)), 0)
  into fulfillment_count, previous_delivery_total
  from public.order_delivery_fulfillments
  where order_id = p_order_id;
  if fulfillment_count = 0 then
    raise exception 'The order has no delivery pickup locations.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_delivery_fees) as fee(
      market_area text,
      distance_meters bigint,
      amount numeric
    )
    where nullif(trim(fee.market_area), '') is null
      or fee.distance_meters is null or fee.distance_meters <= 0
      or fee.amount is null or fee.amount <= 0
  ) then
    raise exception 'One or more calculated delivery fees are invalid.';
  end if;
  if (
    select count(*) from jsonb_to_recordset(p_delivery_fees) as fee(
      market_area text,
      distance_meters bigint,
      amount numeric
    )
  ) <> (
    select count(distinct fee.market_area) from jsonb_to_recordset(p_delivery_fees) as fee(
      market_area text,
      distance_meters bigint,
      amount numeric
    )
  ) then
    raise exception 'A pickup area has more than one calculated delivery fee.';
  end if;

  update public.order_delivery_fulfillments fulfillment
  set recommended_fee = fee.amount,
      offered_fee = fee.amount,
      distance_meters = fee.distance_meters,
      status = 'approved',
      updated_at = now()
  from jsonb_to_recordset(p_delivery_fees) as fee(
    market_area text,
    distance_meters bigint,
    amount numeric
  )
  where fulfillment.order_id = p_order_id
    and fulfillment.market_area = fee.market_area;
  get diagnostics updated_count = row_count;
  if updated_count <> fulfillment_count then
    raise exception 'Calculated routes do not match every order pickup area.';
  end if;

  select coalesce(sum(offered_fee), 0)
  into route_delivery_total
  from public.order_delivery_fulfillments
  where order_id = p_order_id;

  update public.orders
  set total = total - previous_delivery_total + route_delivery_total,
      updated_at = now()
  where id = p_order_id;
end;
$$;

create or replace function public.admin_claim_monnify_rider_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  payout_row public.marketplace_payouts%rowtype;
  order_row public.orders%rowtype;
  account_row public.payout_accounts%rowtype;
  should_initiate boolean := false;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to initiate rider payouts.';
  end if;

  select * into payout_row
  from public.marketplace_payouts
  where id = p_payout_id and payout_type = 'rider'
  for update;
  if not found then raise exception 'Rider payout not found.'; end if;
  select * into order_row from public.orders where id = payout_row.order_id;
  if payout_row.status <> 'due'
    or order_row.status <> 'completed'
    or order_row.buyer_confirmed_at is null
    or order_row.payment_method <> 'monnify'
    or order_row.payment_status <> 'paid'
    or order_row.payment_simulated then
    raise exception 'Rider payout is not eligible until the buyer confirms receipt and Monnify payment is verified.';
  end if;

  select * into account_row
  from public.payout_accounts
  where user_id = payout_row.beneficiary_id;
  if not found or nullif(trim(account_row.bank_code), '') is null
    or nullif(trim(account_row.account_number), '') is null then
    raise exception 'The rider must save a bank account and Monnify bank code before payout.';
  end if;

  if payout_row.monnify_transfer_status = 'failed' then
    raise exception 'The previous Monnify transfer failed. Finance must review it before retrying.';
  end if;
  if payout_row.monnify_transfer_status = 'not_started' then
    payout_row.monnify_transfer_reference :=
      'GBRIDER-' || replace(payout_row.id::text, '-', '');
    payout_row.monnify_transfer_status := 'processing';
    payout_row.monnify_transfer_error := null;
    should_initiate := true;
    update public.marketplace_payouts
    set monnify_transfer_reference = payout_row.monnify_transfer_reference,
        monnify_transfer_status = 'processing',
        monnify_transfer_error = null
    where id = payout_row.id;
  end if;

  return jsonb_build_object(
    'payout_id', payout_row.id,
    'order_id', payout_row.order_id,
    'rider_id', payout_row.beneficiary_id,
    'amount', payout_row.amount,
    'payout_status', payout_row.status,
    'transfer_status', payout_row.monnify_transfer_status,
    'transfer_reference', payout_row.monnify_transfer_reference,
    'should_initiate', should_initiate,
    'bank_name', account_row.bank_name,
    'bank_code', account_row.bank_code,
    'account_name', account_row.account_name,
    'account_number', account_row.account_number
  );
end;
$$;

create or replace function public.admin_update_monnify_rider_payout(
  p_payout_id uuid,
  p_transfer_reference text,
  p_transfer_status text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to update rider payouts.';
  end if;
  if p_transfer_status not in ('processing', 'failed', 'paid') then
    raise exception 'Invalid Monnify rider transfer status.';
  end if;

  update public.marketplace_payouts payout
  set monnify_transfer_status = p_transfer_status,
      monnify_transfer_reference = p_transfer_reference,
      monnify_transfer_error = left(p_error, 500),
      status = case when p_transfer_status = 'paid' then 'paid' else payout.status end,
      paid_at = case when p_transfer_status = 'paid' then coalesce(payout.paid_at, now()) else payout.paid_at end,
      paid_by = null
  from public.orders order_row
  where payout.order_id = order_row.id
    and payout.id = p_payout_id
    and payout.payout_type = 'rider'
    and payout.status = 'due'
    and payout.monnify_transfer_reference = p_transfer_reference
    and order_row.status = 'completed'
    and order_row.buyer_confirmed_at is not null
    and order_row.payment_method = 'monnify'
    and order_row.payment_status = 'paid'
    and not order_row.payment_simulated;
  if not found then raise exception 'Eligible rider payout not found for this transfer.'; end if;
end;
$$;

drop function if exists public.get_my_rider_payout_summary();
create function public.get_my_rider_payout_summary()
returns table (
  earned_today numeric,
  awaiting_reconciliation numeric,
  ready_for_payout numeric,
  paid_to_date numeric,
  transfer_processing numeric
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
    raise exception 'A signed-in delivery partner account is required.';
  end if;
  return query
  select
    coalesce(sum(payout.amount) filter (
      where payout.created_at >= date_trunc('day', now())
    ), 0)::numeric,
    coalesce(sum(payout.amount) filter (
      where payout.status = 'due'
        and payout.monnify_transfer_status <> 'processing'
        and (
          payout.monnify_transfer_status = 'failed'
          or not (
          order_row.buyer_confirmed_at is not null
          and (
            (order_row.payment_method = 'monnify' and order_row.payment_status = 'paid')
            or (order_row.payment_method = 'cash_on_delivery' and remittance.status = 'confirmed')
          )
          )
        )
    ), 0)::numeric,
    coalesce(sum(payout.amount) filter (
      where payout.status = 'due'
        and payout.monnify_transfer_status = 'not_started'
        and order_row.buyer_confirmed_at is not null
        and (
          (order_row.payment_method = 'monnify' and order_row.payment_status = 'paid')
          or (order_row.payment_method = 'cash_on_delivery' and remittance.status = 'confirmed')
        )
    ), 0)::numeric,
    coalesce(sum(payout.amount) filter (where payout.status = 'paid'), 0)::numeric,
    coalesce(sum(payout.amount) filter (
      where payout.status = 'due'
        and payout.monnify_transfer_status = 'processing'
    ), 0)::numeric
  from public.marketplace_payouts payout
  join public.orders order_row on order_row.id = payout.order_id
  left join public.cod_remittances remittance on remittance.order_id = payout.order_id
  where payout.beneficiary_id = auth.uid()
    and payout.payout_type = 'rider';
end;
$$;

create or replace function public.get_admin_monnify_rider_transfers()
returns table (
  payout_id uuid,
  transfer_status text,
  transfer_reference text,
  transfer_error text
)
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if not public.admin_has_permission('finance') then
    raise exception 'Finance access is required.';
  end if;
  return query
  select payout.id, payout.monnify_transfer_status,
    payout.monnify_transfer_reference, payout.monnify_transfer_error
  from public.marketplace_payouts payout
  where payout.payout_type = 'rider'
    and payout.status = 'due'
    and payout.monnify_transfer_status <> 'not_started';
end;
$$;

revoke all on function public.admin_set_order_delivery_route_fees(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.admin_set_order_delivery_route_fees(uuid, jsonb)
  to service_role;
revoke all on function public.admin_claim_monnify_rider_payout(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_claim_monnify_rider_payout(uuid)
  to service_role;
revoke all on function public.admin_update_monnify_rider_payout(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_update_monnify_rider_payout(uuid, text, text, text)
  to service_role;
revoke all on function public.get_admin_monnify_rider_transfers()
  from public, anon, authenticated;
grant execute on function public.get_admin_monnify_rider_transfers()
  to authenticated;
revoke all on function public.get_my_rider_payout_summary()
  from public, anon;
grant execute on function public.get_my_rider_payout_summary()
  to authenticated;
revoke all on function public.get_my_payout_account_details()
  from public, anon;
grant execute on function public.get_my_payout_account_details()
  to authenticated;
revoke all on function public.save_my_payout_account_with_code(text, text, text, text)
  from public, anon;
grant execute on function public.save_my_payout_account_with_code(text, text, text, text)
  to authenticated;

commit;
