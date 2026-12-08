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
         coalesce(profile.full_name, '')::text,
         coalesce(account_user.email, '')::text,
         store.name::text,
         split.amount,
         order_row.payment_reference::text,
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
