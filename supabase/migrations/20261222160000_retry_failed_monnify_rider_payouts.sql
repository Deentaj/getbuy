begin;

create or replace function public.admin_retry_monnify_rider_payout(p_payout_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  payout_row public.marketplace_payouts%rowtype;
  order_row public.orders%rowtype;
  account_row public.payout_accounts%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service access is required to retry rider payouts.';
  end if;

  select * into payout_row
  from public.marketplace_payouts
  where id = p_payout_id
    and payout_type = 'rider'
    and status = 'due'
    and monnify_transfer_status = 'failed';
  if not found then
    return;
  end if;

  select * into order_row
  from public.orders
  where id = payout_row.order_id
    and status = 'completed'
    and buyer_confirmed_at is not null
    and payment_method = 'monnify'
    and payment_status = 'paid'
    and not payment_simulated;
  if not found then
    raise exception 'This rider payout is no longer eligible for retry.';
  end if;

  select * into account_row
  from public.payout_accounts
  where user_id = payout_row.beneficiary_id;
  if not found
    or nullif(trim(account_row.bank_code), '') is null
    or nullif(trim(account_row.account_number), '') is null
    or nullif(trim(account_row.account_name), '') is null then
    raise exception 'The rider must save verified bank account details before retrying payout.';
  end if;

  update public.marketplace_payouts
  set monnify_transfer_status = 'not_started',
      monnify_transfer_reference = null,
      monnify_transfer_error = null
  where id = payout_row.id;
end;
$$;

revoke all on function public.admin_retry_monnify_rider_payout(uuid) from public, anon, authenticated;
grant execute on function public.admin_retry_monnify_rider_payout(uuid) to service_role;

commit;
