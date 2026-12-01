begin;

drop function if exists public.admin_set_store_monnify_subaccount(uuid, text);
revoke all on public.store_monnify_subaccounts from anon, authenticated;
drop policy if exists "Admins can view store Monnify subaccounts"
  on public.store_monnify_subaccounts;

create or replace function public.create_completed_order_payouts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.status = 'completed' and old.status is distinct from new.status
    and not new.payment_simulated then
    insert into public.marketplace_payouts (order_id, beneficiary_id, payout_type, amount)
    select new.id, store.owner_id, 'seller',
      greatest(0, round(sum(item.quantity * item.unit_price)
        - case when bool_or(store.id = new.promo_store_id) then new.promo_discount else 0 end, 2))
    from public.order_items item
    join public.products product on product.id = item.product_id
    join public.stores store on store.id = product.store_id
    where item.order_id = new.id
      and not exists (
        select 1
        from public.monnify_order_splits split
        where split.order_id = new.id and split.store_id = store.id
      )
    group by store.owner_id
    having greatest(0, round(sum(item.quantity * item.unit_price)
      - case when bool_or(store.id = new.promo_store_id) then new.promo_discount else 0 end, 2)) > 0
    on conflict (order_id, beneficiary_id, payout_type) do nothing;

    if new.assigned_delivery_id is not null then
      insert into public.marketplace_payouts (order_id, beneficiary_id, payout_type, amount)
      values (new.id, new.assigned_delivery_id, 'rider', 1500)
      on conflict (order_id, beneficiary_id, payout_type) do nothing;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.create_completed_order_payouts() from public, anon, authenticated;

commit;
