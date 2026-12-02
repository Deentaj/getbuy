begin;

drop function if exists public.admin_set_order_delivery_route_fees(uuid, jsonb);

alter table public.order_delivery_fulfillments
  drop column if exists distance_meters;

commit;
