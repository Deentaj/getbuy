begin;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'role';
begin
  insert into public.profiles (id, full_name, role, phone_number)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case
      when requested_role in ('seller', 'delivery') then requested_role::public.user_role
      else 'buyer'::public.user_role
    end,
    coalesce(new.raw_user_meta_data ->> 'phone_number', '')
  )
  on conflict (id) do nothing;

  if requested_role in ('seller', 'delivery') then
    insert into public.nin_verifications (user_id, status, requested_role)
    values (new.id, 'unverified', requested_role)
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

create or replace function public.invalidate_nin_verification_on_profile_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.full_name is distinct from old.full_name then
    update public.nin_verifications
    set status = 'unverified',
        consented_at = null,
        verified_at = null,
        updated_at = now()
    where user_id = old.id;
  elsif new.role is distinct from old.role and not exists (
    select 1
    from public.nin_verifications
    where user_id = old.id
      and requested_role = new.role::text
      and status in ('pending', 'verified')
  ) then
    update public.nin_verifications
    set status = 'unverified',
        consented_at = null,
        verified_at = null,
        updated_at = now()
    where user_id = old.id;
  end if;
  return new;
end;
$$;

create or replace function public.activate_requested_role()
returns public.user_role
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  account_role public.user_role;
  verification_row public.nin_verifications%rowtype;
  previous_role_change_setting text := current_setting('app.allow_nin_role_change', true);
begin
  if auth.uid() is null then
    raise exception 'Sign in before activating an account role.';
  end if;

  select role into account_role
  from public.profiles
  where id = auth.uid()
  for update;
  if not found then
    raise exception 'The account profile could not be found.';
  end if;

  select * into verification_row
  from public.nin_verifications
  where user_id = auth.uid()
  for update;
  if not found or verification_row.requested_role is null then
    return account_role;
  end if;
  if verification_row.requested_role not in ('seller', 'delivery') then
    raise exception 'The requested account role is invalid.';
  end if;
  if account_role::text = verification_row.requested_role then
    return account_role;
  end if;
  if account_role <> 'buyer'::public.user_role then
    raise exception 'The account already has a different role.';
  end if;
  if exists (select 1 from public.stores where owner_id = auth.uid())
    or exists (select 1 from public.delivery_partners where id = auth.uid())
    or exists (select 1 from public.orders where buyer_id = auth.uid()) then
    raise exception 'This existing account cannot change its account type.';
  end if;

  perform set_config('app.allow_nin_role_change', 'on', true);
  update public.profiles
  set role = verification_row.requested_role::public.user_role
  where id = auth.uid();
  perform set_config('app.allow_nin_role_change', coalesce(previous_role_change_setting, ''), true);

  return verification_row.requested_role::public.user_role;
end;
$$;

create or replace function public.set_oauth_signup_role(p_role text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  current_role public.user_role;
begin
  if auth.uid() is null then
    raise exception 'Sign in before selecting an account type.';
  end if;
  if p_role is null or p_role not in ('seller', 'delivery') then
    raise exception 'This account type cannot be selected here.';
  end if;
  if auth.jwt() -> 'app_metadata' ->> 'provider' not in ('google', 'facebook', 'apple') then
    raise exception 'Choose an account type during social account registration.';
  end if;

  select role into current_role
  from public.profiles
  where id = auth.uid()
  for update;
  if current_role is distinct from 'buyer'::public.user_role then
    raise exception 'This account already has an account type.';
  end if;
  if exists (select 1 from public.stores where owner_id = auth.uid())
    or exists (select 1 from public.delivery_partners where id = auth.uid())
    or exists (select 1 from public.orders where buyer_id = auth.uid()) then
    raise exception 'This existing account cannot change its account type.';
  end if;

  insert into public.nin_verifications (user_id, status, requested_role)
  values (auth.uid(), 'unverified', p_role)
  on conflict (user_id) do update
    set status = 'unverified',
        requested_role = excluded.requested_role,
        consented_at = null,
        verified_at = null,
        updated_at = now()
    where public.nin_verifications.status <> 'verified';

  if not found then
    raise exception 'This account already has a verified identity.';
  end if;

  perform public.activate_requested_role();
end;
$$;

revoke all on function public.activate_requested_role() from public, anon;
grant execute on function public.activate_requested_role() to authenticated;
revoke all on function public.set_oauth_signup_role(text) from public, anon;
grant execute on function public.set_oauth_signup_role(text) to authenticated;

commit;
