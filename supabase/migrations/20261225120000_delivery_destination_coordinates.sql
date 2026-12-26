alter table public.profiles
  add column if not exists location_latitude double precision,
  add column if not exists location_longitude double precision;

alter table public.orders
  add column if not exists delivery_latitude double precision,
  add column if not exists delivery_longitude double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_location_coordinates_valid'
  ) then
    alter table public.profiles
      add constraint profiles_location_coordinates_valid
      check (
        (location_latitude is null and location_longitude is null)
        or (
          location_latitude between -90 and 90
          and location_longitude between -180 and 180
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_delivery_coordinates_valid'
  ) then
    alter table public.orders
      add constraint orders_delivery_coordinates_valid
      check (
        (delivery_latitude is null and delivery_longitude is null)
        or (
          delivery_latitude between -90 and 90
          and delivery_longitude between -180 and 180
        )
      );
  end if;
end;
$$;
