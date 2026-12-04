begin;

alter table public.monnify_order_splits
  add column settlement_status text not null default 'not_applicable',
  add column settlement_reference text,
  add column settlement_confirmed_at timestamptz,
  add column settlement_confirmed_by uuid references public.profiles(id) on delete set null,
  add constraint monnify_order_splits_settlement_status_check
    check (settlement_status in ('not_applicable', 'awaiting_confirmation', 'settled')),
  add constraint monnify_order_splits_settlement_reference_length_check
    check (settlement_reference is null or length(trim(settlement_reference)) between 1 and 120),
  add constraint monnify_order_splits_settled_evidence_check
    check (
      settlement_status <> 'settled'
      or (settlement_reference is not null and settlement_confirmed_at is not null)
    );

update public.monnify_order_splits
set settlement_status = 'awaiting_confirmation'
where status = 'paid';

create or replace function public.record_monnify_order_splits_paid()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.payment_method = 'monnify'
    and new.payment_status = 'paid'
    and old.payment_status is distinct from new.payment_status then
    update public.monnify_order_splits
    set status = 'paid',
        paid_at = coalesce(paid_at, now()),
        settlement_status = 'awaiting_confirmation'
    where order_id = new.id
      and status = 'pending';
  elsif new.payment_method = 'monnify'
    and (new.payment_status = 'failed' or new.status = 'cancelled')
    and (old.payment_status is distinct from new.payment_status
      or old.status is distinct from new.status) then
    update public.monnify_order_splits
    set status = 'cancelled',
        settlement_status = 'not_applicable'
    where order_id = new.id
      and status = 'pending';
  end if;
  return new;
end;
$$;

revoke all on function public.record_monnify_order_splits_paid() from public, anon, authenticated;

create or replace function public.get_my_monnify_seller_settlements()
returns table (
  split_id uuid,
  order_id uuid,
  store_name text,
  amount numeric,
  payment_reference text,
  buyer_paid_at timestamptz,
  split_status text,
  settlement_status text,
  settlement_reference text,
  settlement_confirmed_at timestamptz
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
    raise exception 'A signed-in seller account is required.';
  end if;

  return query
  select split.id,
         split.order_id,
         store.name,
         split.amount,
         order_row.payment_reference,
         split.paid_at,
         split.status,
         split.settlement_status,
         split.settlement_reference,
         split.settlement_confirmed_at
  from public.monnify_order_splits split
  join public.stores store on store.id = split.store_id
  join public.orders order_row on order_row.id = split.order_id
  where split.beneficiary_id = auth.uid()
    and split.status <> 'cancelled'
  order by coalesce(split.paid_at, split.created_at) desc
  limit 100;
end;
$$;

revoke all on function public.get_my_monnify_seller_settlements() from public, anon;
grant execute on function public.get_my_monnify_seller_settlements() to authenticated;

create or replace function public.get_admin_monnify_seller_settlement_queue()
returns table (
  split_id uuid,
  order_id uuid,
  seller_name text,
  seller_email text,
  store_name text,
  amount numeric,
  payment_reference text,
  buyer_paid_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth, pg_temp
set row_security = off
as $$
begin
  if not public.admin_has_permission('finance') then
    raise exception 'Finance access is required.';
  end if;

  return query
  select split.id,
         split.order_id,
         coalesce(profile.full_name, ''),
         coalesce(account_user.email, ''),
         store.name,
         split.amount,
         order_row.payment_reference,
         split.paid_at
  from public.monnify_order_splits split
  join public.orders order_row on order_row.id = split.order_id
  join public.stores store on store.id = split.store_id
  join public.profiles profile on profile.id = split.beneficiary_id
  join auth.users account_user on account_user.id = split.beneficiary_id
  where split.status = 'paid'
    and split.settlement_status = 'awaiting_confirmation'
  order by split.paid_at asc
  limit 500;
end;
$$;

revoke all on function public.get_admin_monnify_seller_settlement_queue() from public, anon;
grant execute on function public.get_admin_monnify_seller_settlement_queue() to authenticated;

create or replace function public.admin_confirm_monnify_seller_settlement(
  p_split_id uuid,
  p_settlement_reference text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  normalized_reference text := nullif(trim(coalesce(p_settlement_reference, '')), '');
begin
  if not public.admin_has_permission('finance') then
    raise exception 'Finance access is required.';
  end if;
  if normalized_reference is null or length(normalized_reference) > 120 then
    raise exception 'Enter the Monnify settlement or statement reference used to verify this settlement.';
  end if;

  update public.monnify_order_splits split
  set settlement_status = 'settled',
      settlement_reference = normalized_reference,
      settlement_confirmed_at = now(),
      settlement_confirmed_by = auth.uid()
  where split.id = p_split_id
    and split.status = 'paid'
    and split.settlement_status = 'awaiting_confirmation';

  if not found then
    if exists (
      select 1 from public.monnify_order_splits split
      where split.id = p_split_id
        and split.status = 'paid'
        and split.settlement_status = 'settled'
        and split.settlement_reference = normalized_reference
    ) then
      return;
    end if;
    raise exception 'This seller settlement is not awaiting confirmation.';
  end if;
end;
$$;

revoke all on function public.admin_confirm_monnify_seller_settlement(uuid, text) from public, anon;
grant execute on function public.admin_confirm_monnify_seller_settlement(uuid, text) to authenticated;

create or replace function public.get_admin_revenue_report(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.admin_has_permission('finance') then
    raise exception 'Finance access is required.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose a valid report period of no more than 367 days.';
  end if;

  with collected as (
    select order_row.id as order_id, order_row.created_at as occurred_at,
           order_row.total as amount, order_row.payment_method
    from public.orders order_row
    where order_row.created_at >= (p_from::timestamp at time zone 'Africa/Lagos')
      and order_row.created_at < ((p_to + 1)::timestamp at time zone 'Africa/Lagos')
      and not order_row.payment_simulated
      and (
        (order_row.payment_method = 'monnify' and order_row.payment_status = 'paid')
        or (
          order_row.payment_method = 'cash_on_delivery'
          and exists (
            select 1 from public.cod_remittances remittance
            where remittance.order_id = order_row.id and remittance.status = 'confirmed'
          )
        )
      )
  ),
  paid_refunds as (
    select refund.id, refund.order_id,
           coalesce(refund.reviewed_at, refund.created_at) as occurred_at,
           refund.amount, refund.status
    from public.order_refunds refund
    where refund.created_at < ((p_to + 1)::timestamp at time zone 'Africa/Lagos')
      and coalesce(refund.reviewed_at, refund.created_at) >= (p_from::timestamp at time zone 'Africa/Lagos')
  ),
  payout_rows as (
    select payout.id::text as id, payout.order_id,
           coalesce(payout.paid_at, payout.created_at) as occurred_at,
           payout.amount, payout.status, payout.payout_type,
           'marketplace_payout'::text as source
    from public.marketplace_payouts payout
    where coalesce(payout.paid_at, payout.created_at) >= (p_from::timestamp at time zone 'Africa/Lagos')
      and coalesce(payout.paid_at, payout.created_at) < ((p_to + 1)::timestamp at time zone 'Africa/Lagos')
    union all
    select split.id::text, split.order_id, split.settlement_confirmed_at,
           split.amount, 'paid'::text, 'seller'::text, 'monnify_split'::text
    from public.monnify_order_splits split
    where split.status = 'paid'
      and split.settlement_status = 'settled'
      and split.settlement_confirmed_at >= (p_from::timestamp at time zone 'Africa/Lagos')
      and split.settlement_confirmed_at < ((p_to + 1)::timestamp at time zone 'Africa/Lagos')
  ),
  totals as (
    select
      coalesce((select sum(amount) from collected), 0) as gross_collected,
      (select count(*) from collected) as collected_orders,
      coalesce((select sum(amount) from paid_refunds where status = 'refunded'), 0) as refunds_paid,
      coalesce((select sum(amount) from paid_refunds where status in ('pending_manual', 'processing')), 0) as refunds_pending,
      coalesce((select sum(amount) from payout_rows where status = 'paid' and payout_type = 'seller'), 0) as seller_paid,
      coalesce((select sum(amount) from payout_rows where status = 'paid' and payout_type = 'rider'), 0) as rider_paid,
      coalesce((select sum(amount) from payout_rows where status = 'due'), 0) as payouts_due
  ),
  transactions as (
    select collected.occurred_at, 'collection'::text as type, collected.order_id,
           collected.amount, 'verified'::text as status, collected.payment_method as description
    from collected
    union all
    select refund.occurred_at, 'refund', refund.order_id, -refund.amount, refund.status, 'Buyer refund'
    from paid_refunds refund
    union all
    select payout_rows.occurred_at,
           case when payout_rows.payout_type = 'seller' then 'seller_payout' else 'rider_payout' end,
           payout_rows.order_id, -payout_rows.amount, payout_rows.status, payout_rows.source
    from payout_rows
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'summary', jsonb_build_object(
      'gross_collected', totals.gross_collected,
      'collected_orders', totals.collected_orders,
      'refunds_paid', totals.refunds_paid,
      'refunds_pending', totals.refunds_pending,
      'net_after_refunds', totals.gross_collected - totals.refunds_paid,
      'seller_paid', totals.seller_paid,
      'rider_paid', totals.rider_paid,
      'payouts_due', totals.payouts_due
    ),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', transaction.occurred_at,
        'type', transaction.type,
        'order_id', transaction.order_id,
        'amount', transaction.amount,
        'status', transaction.status,
        'description', transaction.description
      ) order by transaction.occurred_at desc)
      from transactions transaction
    ), '[]'::jsonb)
  ) into result
  from totals;

  return result;
end;
$$;

commit;
