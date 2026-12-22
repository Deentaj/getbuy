begin;

alter table public.monnify_order_splits
  add column if not exists payout_status text not null default 'not_started'
    check (payout_status in ('not_started', 'processing', 'failed', 'paid')),
  add column if not exists payout_reference text,
  add column if not exists payout_error text,
  add column if not exists liability_at_payout numeric(12, 2) not null default 0,
  add column if not exists payout_attempted_at timestamptz,
  add column if not exists paid_to_vendor_at timestamptz;

create unique index if not exists monnify_order_splits_payout_reference_idx
  on public.monnify_order_splits(payout_reference)
  where payout_reference is not null;

create table if not exists public.vendor_refund_liabilities (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.profiles(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  refund_id uuid references public.order_refunds(id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0),
  remaining_amount numeric(12, 2) not null check (remaining_amount >= 0),
  status text not null check (status in ('outstanding', 'deducted', 'repayment_required', 'repaid')),
  repayment_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vendor_refund_liabilities_vendor_status_idx
  on public.vendor_refund_liabilities(vendor_id, status, created_at);
create unique index if not exists vendor_refund_liabilities_refund_idx
  on public.vendor_refund_liabilities(vendor_id, order_id, refund_id)
  where refund_id is not null;

alter table public.vendor_refund_liabilities enable row level security;
revoke all on public.vendor_refund_liabilities from anon, authenticated;
grant select on public.vendor_refund_liabilities to authenticated;

drop policy if exists "Sellers view their refund liabilities" on public.vendor_refund_liabilities;
create policy "Sellers view their refund liabilities"
  on public.vendor_refund_liabilities for select
  using (vendor_id = auth.uid());

create or replace function public.admin_claim_monnify_vendor_payout(p_split_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  split_row public.monnify_order_splits%rowtype;
  order_row public.orders%rowtype;
  account_row public.payout_accounts%rowtype;
  outstanding numeric(12, 2);
  payable numeric(12, 2);
  reference text;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to initiate vendor payouts.';
  end if;

  select * into split_row
  from public.monnify_order_splits
  where id = p_split_id
    and status = 'paid';
  if not found then
    raise exception 'Vendor payout is not eligible.';
  end if;

  select * into order_row
  from public.orders
  where id = split_row.order_id
    and payment_method = 'monnify'
    and payment_status = 'paid'
    and not payment_simulated;
  if not found or order_row.status not in ('ready', 'out_for_delivery', 'completed') then
    raise exception 'Vendor payout waits until the vendor accepts and packs the order.';
  end if;

  select * into account_row
  from public.payout_accounts
  where user_id = split_row.beneficiary_id;
  if not found
    or nullif(trim(account_row.bank_code), '') is null
    or nullif(trim(account_row.account_number), '') is null
    or nullif(trim(account_row.account_name), '') is null then
    raise exception 'The vendor must save verified bank account details before payout.';
  end if;

  select coalesce(sum(remaining_amount), 0)
  into outstanding
  from public.vendor_refund_liabilities
  where vendor_id = split_row.beneficiary_id
    and status = 'outstanding';

  payable := greatest(split_row.amount - outstanding, 0);

  if payable <= 0 and outstanding > 0 then
    update public.vendor_refund_liabilities
    set status = 'repayment_required',
        updated_at = now()
    where vendor_id = split_row.beneficiary_id
      and status = 'outstanding';
    raise exception 'Vendor refund liability exceeds this payout. Repayment is required before this vendor payout.';
  end if;

  if split_row.payout_status = 'paid' then
    return jsonb_build_object(
      'split_id', split_row.id,
      'payout_status', 'paid',
      'payable_amount', payable,
      'liability_at_payout', split_row.liability_at_payout
    );
  end if;

  if split_row.payout_status = 'failed' then
    raise exception 'The previous vendor payout failed. Finance must review it before retrying.';
  end if;

  if split_row.payout_status = 'not_started' then
    reference := 'GBSELLER-' || replace(split_row.id::text, '-', '');
    update public.monnify_order_splits
    set payout_status = 'processing',
        payout_reference = reference,
        payout_error = null,
        payout_attempted_at = now(),
        liability_at_payout = outstanding
    where id = split_row.id;
  else
    reference := split_row.payout_reference;
  end if;

  return jsonb_build_object(
    'split_id', split_row.id,
    'payout_status', 'processing',
    'payout_reference', reference,
    'amount', payable,
    'gross_amount', split_row.amount,
    'liability_at_payout', outstanding,
    'bank_name', account_row.bank_name,
    'bank_code', account_row.bank_code,
    'account_name', account_row.account_name,
    'account_number', account_row.account_number
  );
end;
$$;

create or replace function public.admin_update_monnify_vendor_payout(
  p_split_id uuid,
  p_status text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  split_row public.monnify_order_splits%rowtype;
  liability_row record;
  deductible numeric(12, 2);
  paid_amount numeric(12, 2);
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to update vendor payouts.';
  end if;
  if p_status not in ('processing', 'failed', 'paid') then
    raise exception 'Invalid Monnify vendor payout status.';
  end if;

  select * into split_row
  from public.monnify_order_splits
  where id = p_split_id;
  if not found then raise exception 'Vendor payout not found.'; end if;

  update public.monnify_order_splits
  set payout_status = p_status,
      payout_error = left(p_error, 500),
      paid_to_vendor_at = case when p_status = 'paid' then coalesce(paid_to_vendor_at, now()) else paid_to_vendor_at end,
      settlement_status = case when p_status = 'paid' then 'awaiting_confirmation' else settlement_status end
  where id = p_split_id;

  if p_status = 'paid' then
    paid_amount := greatest(split_row.amount - split_row.liability_at_payout, 0);
    for liability_row in
      select * from public.vendor_refund_liabilities
      where vendor_id = split_row.beneficiary_id
        and status = 'outstanding'
      order by created_at
      for update
    loop
      exit when paid_amount <= 0;
      deductible := least(paid_amount, liability_row.remaining_amount);
      update public.vendor_refund_liabilities
      set remaining_amount = remaining_amount - deductible,
          status = case
            when remaining_amount - deductible <= 0 then 'deducted'
            else 'outstanding'
          end,
          updated_at = now()
      where id = liability_row.id;
      paid_amount := paid_amount - deductible;
    end loop;
  end if;
end;
$$;

create or replace function public.record_vendor_refund_liability()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  vendor_record record;
begin
  if new.status not in ('pending_manual', 'processing', 'refunded') then
    return new;
  end if;

  for vendor_record in
    select distinct store.owner_id as vendor_id,
           split.amount as store_split_amount
    from public.order_items item
    join public.products product on product.id = item.product_id
    join public.stores store on store.id = product.store_id
    join public.monnify_order_splits split
      on split.order_id = new.order_id and split.store_id = store.id
    where item.order_id = new.order_id
  loop
    if vendor_record.store_split_amount > 0 then
      insert into public.vendor_refund_liabilities(
        vendor_id, order_id, refund_id, amount, remaining_amount, status
      )
      values (
        vendor_record.vendor_id,
        new.order_id,
        new.id,
        vendor_record.store_split_amount,
        vendor_record.store_split_amount,
        'outstanding'
      )
      on conflict do nothing;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists record_vendor_refund_liability on public.order_refunds;
create trigger record_vendor_refund_liability
  after insert or update of status on public.order_refunds
  for each row execute function public.record_vendor_refund_liability();

revoke all on function public.admin_claim_monnify_vendor_payout(uuid) from public, anon, authenticated;
grant execute on function public.admin_claim_monnify_vendor_payout(uuid) to service_role;
revoke all on function public.admin_update_monnify_vendor_payout(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_update_monnify_vendor_payout(uuid, text, text) to service_role;

commit;
