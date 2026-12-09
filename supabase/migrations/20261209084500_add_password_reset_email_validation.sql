begin;

alter table public.account_login_throttles
  drop constraint account_login_throttles_scope_check;

alter table public.account_login_throttles
  add constraint account_login_throttles_scope_check
  check (scope in ('account', 'ip', 'password_reset_ip'));

create or replace function public.password_reset_consume_ip_attempt(p_ip_hash text)
returns table (is_allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  throttle_row public.account_login_throttles%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Password reset protection service access is required.';
  end if;
  if p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid password reset protection identifier.';
  end if;

  delete from public.account_login_throttles
  where updated_at < now() - interval '1 day';

  insert into public.account_login_throttles (scope, identifier_hash)
  values ('password_reset_ip', p_ip_hash)
  on conflict (scope, identifier_hash) do nothing;

  select * into throttle_row
  from public.account_login_throttles
  where scope = 'password_reset_ip' and identifier_hash = p_ip_hash
  for update;

  if throttle_row.locked_until > now() then
    return query select false, greatest(1, ceil(extract(epoch from throttle_row.locked_until - now()))::integer);
    return;
  end if;

  if throttle_row.window_started_at <= now() - interval '15 minutes' then
    update public.account_login_throttles
    set window_started_at = now(), attempts = 0, locked_until = null, updated_at = now()
    where scope = 'password_reset_ip' and identifier_hash = p_ip_hash
    returning * into throttle_row;
  end if;

  if throttle_row.attempts >= 20 then
    update public.account_login_throttles
    set locked_until = now() + interval '15 minutes', updated_at = now()
    where scope = 'password_reset_ip' and identifier_hash = p_ip_hash
    returning * into throttle_row;
    return query select false, 900;
    return;
  end if;

  update public.account_login_throttles
  set attempts = attempts + 1, updated_at = now()
  where scope = 'password_reset_ip' and identifier_hash = p_ip_hash;

  return query select true, 0;
end;
$$;

create or replace function public.password_reset_email_exists(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select exists (
    select 1
    from auth.users as account_user
    where pg_catalog.lower(account_user.email) = pg_catalog.lower(pg_catalog.btrim(p_email))
  );
$$;

revoke all on function public.password_reset_consume_ip_attempt(text) from public, anon, authenticated;
revoke all on function public.password_reset_email_exists(text) from public, anon, authenticated;
grant execute on function public.password_reset_consume_ip_attempt(text) to service_role;
grant execute on function public.password_reset_email_exists(text) to service_role;

commit;
