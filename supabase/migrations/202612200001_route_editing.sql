-- Editing and removing routes and stops from the management screen.
--
-- Routes and stops could only be added before. Management can now rename or recolour a route,
-- delete it, and rename, move, reorder, insert or delete stops. Rules that keep the rest of the
-- data consistent:
--   * Nothing that changes a route's shape is allowed while a trip on it is running.
--   * Students keep a pickup before their drop-off; an edit that would break that is refused.
--   * Deleting a stop that students or trips use needs a stop to move them to.
--   * Deleting a route with trip history archives it (history keeps its route), otherwise it is
--     removed outright. Upcoming trips and weekly schedules on it are removed either way.

-- Stop order is renumbered in one statement, so the order constraint is checked per statement.
alter table public.route_stops drop constraint route_stops_route_id_sequence_key;
alter table public.route_stops add constraint route_stops_route_id_sequence_key
  unique (route_id, sequence) deferrable initially immediate;

alter table public.routes add column archived_at timestamptz;

-- Renaming a stop keeps the road geometry; only moving, adding, removing or reordering stops clears it.
create or replace function public.clear_route_path() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (old.lat, old.lng, old.sequence, old.route_id) is not distinct from (new.lat, new.lng, new.sequence, new.route_id) then
    return null;
  end if;
  if tg_op <> 'INSERT' then
    update public.routes set path = null, path_updated_at = null where id = old.route_id and path is not null;
  end if;
  if tg_op <> 'DELETE' then
    update public.routes set path = null, path_updated_at = null where id = new.route_id and path is not null;
  end if;
  return null;
end $$;

create function public.route_running(target_route uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.trips where route_id = target_route and status = 'running')
$$;

-- The route a management user may change: same school, not archived. Locks it for the edit.
create function public.editable_route(target_route uuid) returns public.routes
language plpgsql security definer set search_path = '' as $$
declare item public.routes;
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  select * into item from public.routes where id = target_route and school_id = public.my_school() for update;
  if item.id is null then raise exception 'This route no longer exists'; end if;
  if item.archived_at is not null then raise exception 'This route was deleted'; end if;
  return item;
end $$;

-- Students whose pickup would no longer come before their drop-off on this route.
create function public.route_order_problems(target_route uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (
    select count(*) from public.schedule_riders r
      join public.trip_schedules s on s.id = r.schedule_id
      join public.route_stops a on a.id = r.pickup_stop_id
      join public.route_stops b on b.id = r.dropoff_stop_id
      where s.route_id = target_route and a.sequence >= b.sequence)
  + (
    select count(*) from public.riders r
      join public.trips t on t.id = r.trip_id
      join public.route_stops a on a.id = r.pickup_stop_id
      join public.route_stops b on b.id = r.dropoff_stop_id
      where t.route_id = target_route and t.status = 'scheduled' and a.sequence >= b.sequence)::integer
$$;

-- After the stops change: number them 1..n and point upcoming trips at the new first stop.
create function public.tidy_route(target_route uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare problems integer;
begin
  update public.route_stops s set sequence = ordered.position
    from (select id, row_number() over (order by sequence) as position from public.route_stops where route_id = target_route) ordered
    where s.id = ordered.id and s.sequence <> ordered.position;
  update public.trips set next_stop_id = (select id from public.route_stops where route_id = target_route order by sequence limit 1)
    where route_id = target_route and status = 'scheduled';
  problems := public.route_order_problems(target_route);
  if problems > 0 then
    raise exception '% student(s) would be picked up after their drop-off stop. Change their stops first', problems;
  end if;
end $$;

create function public.update_route(target_route uuid, new_name text, new_color text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.editable_route(target_route);
  if char_length(trim(coalesce(new_name, ''))) not between 1 and 100 then raise exception 'Enter a route name'; end if;
  if coalesce(new_color, '') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Choose a route colour'; end if;
  update public.routes set name = trim(new_name), color = new_color where id = target_route;
exception when unique_violation then
  raise exception 'Another route already has this name';
end $$;

create function public.update_stop(target_stop uuid, new_name text, new_lat float8, new_lng float8) returns void
language plpgsql security definer set search_path = '' as $$
declare item public.route_stops;
begin
  select * into item from public.route_stops where id = target_stop and school_id = public.my_school();
  if item.id is null then raise exception 'This stop no longer exists'; end if;
  perform public.editable_route(item.route_id);
  if char_length(trim(coalesce(new_name, ''))) not between 1 and 100 then raise exception 'Enter a stop name'; end if;
  if new_lat is null or new_lng is null or new_lat not between -85 and 85 or new_lng not between -180 and 180 then
    raise exception 'Choose the stop location'; end if;
  if (abs(new_lat - item.lat) > 1e-7 or abs(new_lng - item.lng) > 1e-7) and public.route_running(item.route_id) then
    raise exception 'A bus is running this route. Move the stop after the trip ends'; end if;
  update public.route_stops set name = trim(new_name), lat = new_lat, lng = new_lng where id = target_stop;
end $$;

-- Moves a stop to position new_position (1 = first) and renumbers the route.
create function public.move_stop(target_stop uuid, new_position integer) returns void
language plpgsql security definer set search_path = '' as $$
declare item public.route_stops; others uuid[];
begin
  select * into item from public.route_stops where id = target_stop and school_id = public.my_school();
  if item.id is null then raise exception 'This stop no longer exists'; end if;
  perform public.editable_route(item.route_id);
  if public.route_running(item.route_id) then raise exception 'A bus is running this route. Reorder stops after the trip ends'; end if;
  others := array(select id from public.route_stops where route_id = item.route_id and id <> target_stop order by sequence);
  new_position := greatest(1, least(coalesce(new_position, 1), coalesce(cardinality(others), 0) + 1));
  others := others[1:new_position - 1] || target_stop || others[new_position:];
  update public.route_stops s set sequence = ordered.position
    from unnest(others) with ordinality as ordered(id, position)
    where s.id = ordered.id and s.sequence <> ordered.position;
  perform public.tidy_route(item.route_id);
end $$;

-- Deletes a stop. Students, upcoming trips and past trip records that use it move to
-- replacement_stop. Returns how many students were moved.
create function public.delete_stop(target_stop uuid, replacement_stop uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare item public.route_stops; uses integer; moved integer;
begin
  select * into item from public.route_stops where id = target_stop and school_id = public.my_school();
  if item.id is null then raise exception 'This stop no longer exists'; end if;
  perform public.editable_route(item.route_id);
  if public.route_running(item.route_id) then raise exception 'A bus is running this route. Delete the stop after the trip ends'; end if;
  if (select count(*) from public.route_stops where route_id = item.route_id) = 1 and (
    exists(select 1 from public.trip_schedules where route_id = item.route_id)
    or exists(select 1 from public.trips where route_id = item.route_id)) then
    raise exception 'This route is in use and needs at least one stop. Delete the route instead';
  end if;
  select count(distinct student_id) into moved from public.schedule_riders
    where pickup_stop_id = target_stop or dropoff_stop_id = target_stop;
  select (select count(*) from public.schedule_riders where pickup_stop_id = target_stop or dropoff_stop_id = target_stop)
       + (select count(*) from public.riders where pickup_stop_id = target_stop or dropoff_stop_id = target_stop)
    into uses;
  if uses > 0 then
    if replacement_stop is null then
      raise exception 'Students use this stop. Choose a stop to move them to'; end if;
    if replacement_stop = target_stop or not exists(
      select 1 from public.route_stops where id = replacement_stop and route_id = item.route_id) then
      raise exception 'Choose another stop on the same route'; end if;
    update public.schedule_riders set pickup_stop_id = replacement_stop where pickup_stop_id = target_stop;
    update public.schedule_riders set dropoff_stop_id = replacement_stop where dropoff_stop_id = target_stop;
    update public.riders set pickup_stop_id = replacement_stop where pickup_stop_id = target_stop;
    update public.riders set dropoff_stop_id = replacement_stop where dropoff_stop_id = target_stop;
  end if;
  -- Finished trips forget the stop; upcoming trips are pointed at the new first stop by tidy_route.
  update public.trips set next_stop_id = null where next_stop_id = target_stop and status <> 'scheduled';
  update public.trips set next_stop_id = (
      select id from public.route_stops where route_id = item.route_id and id <> target_stop order by sequence limit 1)
    where next_stop_id = target_stop;
  delete from public.route_stops where id = target_stop;
  perform public.tidy_route(item.route_id);
  return moved;
end $$;

-- Deletes a route. Returns 'archived' when finished trips keep it for history, else 'deleted'.
create function public.delete_route(target_route uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare item public.routes;
begin
  item := public.editable_route(target_route);
  if public.route_running(target_route) then raise exception 'A bus is running this route. Delete it after the trip ends'; end if;
  delete from public.riders where trip_id in (select id from public.trips where route_id = target_route and status = 'scheduled');
  delete from public.trips where route_id = target_route and status = 'scheduled';
  update public.trips set schedule_id = null
    where schedule_id in (select id from public.trip_schedules where route_id = target_route);
  delete from public.trip_schedules where route_id = target_route;
  if exists(select 1 from public.trips where route_id = target_route) then
    -- Free the name for a new route; past trips still show what they ran on.
    update public.routes set archived_at = now(), path = null,
      name = left(item.name, 70) || ' (deleted ' || left(item.id::text, 6) || ')'
      where id = target_route;
    return 'archived';
  end if;
  delete from public.routes where id = target_route;
  return 'deleted';
end $$;

-- New stops: an order that is already taken pushes the later stops down; a route being driven
-- or deleted takes no new stops.
create function public.place_new_stop() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.routes where id = new.route_id and archived_at is not null) then
    raise exception 'This route was deleted'; end if;
  if public.route_running(new.route_id) then raise exception 'A bus is running this route. Add the stop after the trip ends'; end if;
  new.sequence := least(new.sequence, coalesce((select max(sequence) from public.route_stops where route_id = new.route_id), 0) + 1);
  update public.route_stops set sequence = sequence + 1 where route_id = new.route_id and sequence >= new.sequence;
  return new;
end $$;
create trigger place_new_stop before insert on public.route_stops for each row execute function public.place_new_stop();

create function public.after_new_stop() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.trips set next_stop_id = (select id from public.route_stops where route_id = new.route_id order by sequence limit 1)
    where route_id = new.route_id and status = 'scheduled';
  return null;
end $$;
create trigger after_new_stop after insert on public.route_stops for each row execute function public.after_new_stop();

-- Deleted (archived) routes take no new trips or schedules.
create function public.refuse_archived_route() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.routes where id = new.route_id and archived_at is not null) then
    raise exception 'This route was deleted'; end if;
  return new;
end $$;
create trigger refuse_archived_trip before insert or update of route_id on public.trips
  for each row execute function public.refuse_archived_route();
create trigger refuse_archived_schedule before insert or update of route_id, active on public.trip_schedules
  for each row execute function public.refuse_archived_route();

revoke execute on function public.route_running(uuid), public.editable_route(uuid), public.route_order_problems(uuid),
  public.tidy_route(uuid), public.place_new_stop(), public.after_new_stop(), public.refuse_archived_route()
  from public, anon, authenticated;
revoke execute on function public.update_route(uuid,text,text), public.update_stop(uuid,text,float8,float8),
  public.move_stop(uuid,integer), public.delete_stop(uuid,uuid), public.delete_route(uuid) from public, anon;
grant execute on function public.update_route(uuid,text,text), public.update_stop(uuid,text,float8,float8),
  public.move_stop(uuid,integer), public.delete_stop(uuid,uuid), public.delete_route(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- A fixed bus for each route
-- ---------------------------------------------------------------------------
-- Most routes are driven by the same bus every day. The route's bus is used for new weekly
-- schedules on it, and changing it moves the route's schedules and upcoming trips to the new
-- bus in one step. A single day can still be changed with Replace a vehicle.
alter table public.routes add column vehicle_id uuid;
alter table public.routes add constraint routes_vehicle_fk foreign key (school_id, vehicle_id)
  references public.vehicles(school_id, id) on delete set null (vehicle_id);

-- Returns how many schedules and upcoming trips moved to the bus.
create function public.set_route_bus(target_route uuid, target_vehicle uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare item public.routes; bus public.vehicles; clash text; crowded text; schedules integer; trips integer;
begin
  item := public.editable_route(target_route);
  if target_vehicle is null then
    update public.routes set vehicle_id = null where id = target_route;
    return 0;
  end if;
  select * into bus from public.vehicles where id = target_vehicle and school_id = item.school_id;
  if bus.id is null then raise exception 'Select a bus from this school'; end if;
  if not bus.available then raise exception '% is marked unavailable', bus.label; end if;
  -- The bus cannot run another route's schedule at the same time on the same day.
  select other.label into clash from public.trip_schedules mine
    join public.trip_schedules other on other.vehicle_id = target_vehicle and other.route_id <> target_route
      and other.active and other.departure_time = mine.departure_time and other.weekdays && mine.weekdays
    where mine.route_id = target_route and mine.active limit 1;
  if clash is not null then raise exception '% already runs % at the same time', bus.label, clash; end if;
  select plan.label into crowded from public.trip_schedules plan
    where plan.route_id = target_route
      and (select count(*) from public.schedule_riders r where r.schedule_id = plan.id) > bus.seats limit 1;
  if crowded is not null then raise exception '% has % seats, fewer than the students on %', bus.label, bus.seats, crowded; end if;
  update public.routes set vehicle_id = target_vehicle where id = target_route;
  update public.trip_schedules set vehicle_id = target_vehicle where route_id = target_route and vehicle_id <> target_vehicle;
  get diagnostics schedules = row_count;
  update public.trips set vehicle_id = target_vehicle
    where route_id = target_route and status = 'scheduled' and vehicle_id <> target_vehicle;
  get diagnostics trips = row_count;
  return schedules + trips;
end $$;

-- A new weekly schedule without a bus takes its route's fixed bus. Runs before the schedule
-- checks (triggers run in name order) and before the not-null check.
create function public.route_bus_default() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.vehicle_id is null then
    select vehicle_id into new.vehicle_id from public.routes where id = new.route_id;
    if new.vehicle_id is null then raise exception 'Choose a bus, or set a fixed bus for this route first'; end if;
  end if;
  return new;
end $$;
create trigger a_route_bus_default before insert on public.trip_schedules
  for each row execute function public.route_bus_default();

revoke execute on function public.route_bus_default() from public, anon, authenticated;
revoke execute on function public.set_route_bus(uuid,uuid) from public, anon;
grant execute on function public.set_route_bus(uuid,uuid) to authenticated;

-- Routes that already have exactly one bus on their schedules start with that bus fixed.
update public.routes r set vehicle_id = only_bus.vehicle_id
  from (select route_id, min(vehicle_id::text)::uuid as vehicle_id from public.trip_schedules
        group by route_id having count(distinct vehicle_id) = 1) only_bus
  where r.id = only_bus.route_id and r.vehicle_id is null;
