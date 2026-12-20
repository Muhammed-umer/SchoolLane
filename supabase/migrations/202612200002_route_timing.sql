-- Planned timing for routes, used for the arrival times parents see.
--
--   routes.journey_minutes      how long the bus normally takes from the first stop to the last.
--   route_stops.planned_minutes optional: minutes after departure the bus reaches this stop.
--
-- Stops without their own minutes are spaced between the known times by distance along the
-- route (see lib/eta.ts). With a running trip, the live ETA to the next stop (GPS) is added to
-- the planned gap between that stop and the parent's stop.

alter table public.routes add column journey_minutes integer
  check (journey_minutes is null or journey_minutes between 1 and 240);
alter table public.route_stops add column planned_minutes integer
  check (planned_minutes is null or planned_minutes between 0 and 240);

-- Sets (or clears, with null) a route's usual journey time.
create function public.set_route_journey(target_route uuid, minutes integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.editable_route(target_route);
  if minutes is not null and minutes not between 1 and 240 then
    raise exception 'Journey time must be between 1 and 240 minutes'; end if;
  update public.routes set journey_minutes = minutes where id = target_route;
end $$;

-- Sets (or clears, with null) the minutes after departure that the bus reaches one stop.
create function public.set_stop_minutes(target_stop uuid, minutes integer) returns void
language plpgsql security definer set search_path = '' as $$
declare item public.route_stops;
begin
  select * into item from public.route_stops where id = target_stop and school_id = public.my_school();
  if item.id is null then raise exception 'This stop no longer exists'; end if;
  perform public.editable_route(item.route_id);
  if minutes is not null and minutes not between 0 and 240 then
    raise exception 'Minutes after departure must be between 0 and 240'; end if;
  update public.route_stops set planned_minutes = minutes where id = target_stop;
end $$;

revoke execute on function public.set_route_journey(uuid, integer) from public, anon;
revoke execute on function public.set_stop_minutes(uuid, integer) from public, anon;
grant execute on function public.set_route_journey(uuid, integer) to authenticated;
grant execute on function public.set_stop_minutes(uuid, integer) to authenticated;
