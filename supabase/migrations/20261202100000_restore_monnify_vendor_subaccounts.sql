begin;

grant select on public.store_monnify_subaccounts to authenticated;

drop policy if exists "Admins can view store Monnify subaccounts"
  on public.store_monnify_subaccounts;
create policy "Admins can view store Monnify subaccounts"
  on public.store_monnify_subaccounts for select
  to authenticated
  using (public.is_admin());

create or replace function public.admin_set_store_monnify_subaccount(
  p_store_id uuid,
  p_sub_account_code text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  normalized_code text := nullif(trim(coalesce(p_sub_account_code, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Super administrator access is required.';
  end if;
  if not exists (select 1 from public.stores where id = p_store_id) then
    raise exception 'Store not found.';
  end if;
  if normalized_code is null then
    delete from public.store_monnify_subaccounts where store_id = p_store_id;
    return;
  end if;
  if length(normalized_code) > 120 then
    raise exception 'The Monnify subaccount code is too long.';
  end if;

  insert into public.store_monnify_subaccounts (
    store_id, sub_account_code, updated_at, updated_by
  )
  values (p_store_id, normalized_code, now(), auth.uid())
  on conflict (store_id) do update
  set sub_account_code = excluded.sub_account_code,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.admin_set_store_monnify_subaccount(uuid, text)
  from public, anon;
grant execute on function public.admin_set_store_monnify_subaccount(uuid, text)
  to authenticated;

commit;
