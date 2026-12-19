-- Recurring trip schedules, school closures, stop approach alerts, road-following route
-- geometry, provider ETAs, and background tracker devices.

-- ---------------------------------------------------------------------------
-- Recurring schedules
-- ---------------------------------------------------------------------------
create table public.trip_schedules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id),
  route_id uuid not null, vehicle_id uuid not null, driver_id uuid, attendant_id uuid,
  label text not null check (char_length(trim(label)) between 1 and 100),
  departure_time time not null,
  weekdays smallint[] not null check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  starts_on date not null, ends_on date, active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on),
  unique (school_id, id),
  foreign key (school_id, route_id) references public.routes(school_id, id),
  foreign key (school_id, vehicle_id) references public.vehicles(school_id, id),
  foreign key (school_id, driver_id) references public.profiles(school_id, id),
  foreign key (school_id, attendant_id) references public.profiles(school_id, id)
);
create table public.schedule_riders (
  school_id uuid not null references public.schools(id),
  schedule_id uuid not null, student_id uuid not null, pickup_stop_id uuid not null, dropoff_stop_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (schedule_id, student_id),
  foreign key (school_id, schedule_id) references public.trip_schedules(school_id, id) on delete cascade,
  foreign key (school_id, student_id) references public.students(school_id, id) on delete cascade,
  foreign key (school_id, pickup_stop_id) references public.route_stops(school_id, id),
  foreign key (school_id, dropoff_stop_id) references public.route_stops(school_id, id)
);
create table public.school_closures (
  school_id uuid not null references public.schools(id),
  closed_on date not null,
  reason text not null default 'School closed' check (char_length(trim(reason)) between 1 and 100),
  primary key (school_id, closed_on)
);

alter table public.trips add column schedule_id uuid;
alter table public.trips add constraint trips_schedule_fk foreign key (school_id, schedule_id)
  references public.trip_schedules(school_id, id);
create unique index trips_schedule_date on public.trips(schedule_id, service_date) where schedule_id is not null;

create function public.validate_schedule() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.vehicles v where v.id = new.vehicle_id and v.school_id = new.school_id) then raise exception 'Select a vehicle from this school'; end if;
  if new.driver_id is not null and not exists(select 1 from public.profiles p where p.id = new.driver_id and p.school_id = new.school_id and p.role = 'driver' and p.disabled_at is null) then raise exception 'Select a driver from this school'; end if;
  if new.attendant_id is not null and not exists(select 1 from public.profiles p where p.id = new.attendant_id and p.school_id = new.school_id and p.role = 'attendant' and p.disabled_at is null) then raise exception 'Select an attendant from this school'; end if;
  if not exists(select 1 from public.route_stops where route_id = new.route_id) then raise exception 'Add at least one stop to the route first'; end if;
  return new;
end $$;
create trigger validate_schedule before insert or update of vehicle_id,driver_id,attendant_id,route_id on public.trip_schedules
  for each row execute function public.validate_schedule();

create function public.validate_schedule_rider() returns trigger language plpgsql security definer set search_path = '' as $$
declare plan public.trip_schedules; start_stop public.route_stops; end_stop public.route_stops;
begin
  select * into plan from public.trip_schedules where id = new.schedule_id;
  select * into start_stop from public.route_stops where id = new.pickup_stop_id;
  select * into end_stop from public.route_stops where id = new.dropoff_stop_id;
  if start_stop.route_id is distinct from plan.route_id or end_stop.route_id is distinct from plan.route_id or start_stop.sequence >= end_stop.sequence then
    raise exception 'Choose pickup and drop-off stops in route order'; end if;
  if (select count(*) from public.schedule_riders where schedule_id = new.schedule_id) >= (select seats from public.vehicles where id = plan.vehicle_id) then
    raise exception 'The scheduled vehicle is at capacity'; end if;
  return new;
end $$;
create trigger validate_schedule_rider before insert on public.schedule_riders
  for each row execute function public.validate_schedule_rider();

-- Creates dated trips (and their rosters) for each active schedule within the horizon.
-- Idempotent: existing (schedule, date) trips are kept and only missing riders are added.
create function public.generate_school_trips(target_school uuid, horizon_days integer default 14)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare zone text; first_day date; last_day date; local_time time; plan public.trip_schedules; day date;
  run_id uuid; run_status public.trip_status; entry public.schedule_riders; created integer := 0; skipped integer := 0; seated integer := 0;
begin
  select time_zone into zone from public.schools where id = target_school;
  if zone is null then raise exception 'School not found'; end if;
  first_day := (now() at time zone zone)::date;
  local_time := (now() at time zone zone)::time;
  last_day := first_day + least(greatest(coalesce(horizon_days, 14), 0), 60);
  for plan in select * from public.trip_schedules where school_id = target_school and active
    and starts_on <= last_day and (ends_on is null or ends_on >= first_day) order by created_at loop
    for day in select d::date from generate_series(greatest(first_day, plan.starts_on)::timestamp,
      least(last_day, coalesce(plan.ends_on, last_day))::timestamp, interval '1 day') d loop
      continue when not (extract(isodow from day)::smallint = any(plan.weekdays));
      continue when exists(select 1 from public.school_closures where school_id = target_school and closed_on = day);
      select id, status into run_id, run_status from public.trips where schedule_id = plan.id and service_date = day;
      if run_id is null then
        continue when day = first_day and plan.departure_time < local_time;
        begin
          insert into public.trips(school_id,route_id,vehicle_id,driver_id,attendant_id,label,service_date,departure_time,schedule_id)
            values(plan.school_id,plan.route_id,plan.vehicle_id,plan.driver_id,plan.attendant_id,plan.label,day,plan.departure_time,plan.id)
            returning id, status into run_id, run_status;
          created := created + 1;
        exception when others then
          skipped := skipped + 1;
          continue;
        end;
      end if;
      continue when run_status <> 'scheduled';
      for entry in select * from public.schedule_riders where schedule_id = plan.id
        and not exists(select 1 from public.riders r where r.trip_id = run_id and r.student_id = schedule_riders.student_id) loop
        begin
          insert into public.riders(school_id,trip_id,student_id,pickup_stop_id,dropoff_stop_id)
            values(entry.school_id,run_id,entry.student_id,entry.pickup_stop_id,entry.dropoff_stop_id);
          seated := seated + 1;
        exception when others then null;
        end;
      end loop;
    end loop;
  end loop;
  return jsonb_build_object('trips', created, 'skipped', skipped, 'riders', seated);
end $$;

create function public.generate_my_trips(horizon_days integer default 14) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  return public.generate_school_trips(public.my_school(), horizon_days);
end $$;

create function public.set_schedule_active(target_schedule uuid, enable boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  update public.trip_schedules set active = coalesce(enable, false) where id = target_schedule and school_id = public.my_school();
  if not found then raise exception 'Select a schedule from your school'; end if;
end $$;

-- Records a closure and cancels the schedule-generated trips that have not started that day.
create function public.add_school_closure(closure_date date, closure_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare cancelled integer := 0; run record;
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  if closure_date is null then raise exception 'Choose a closure date'; end if;
  insert into public.school_closures(school_id,closed_on,reason)
    values(public.my_school(), closure_date, coalesce(nullif(trim(closure_reason),''),'School closed'))
    on conflict(school_id,closed_on) do update set reason = excluded.reason;
  for run in select id from public.trips where school_id = public.my_school() and service_date = closure_date
    and schedule_id is not null and status = 'scheduled' loop
    perform public.change_trip_status(run.id, 'cancelled');
    cancelled := cancelled + 1;
  end loop;
  return cancelled;
end $$;

alter table public.trip_schedules enable row level security;
alter table public.schedule_riders enable row level security;
alter table public.school_closures enable row level security;
create policy schedule_read on public.trip_schedules for select to authenticated using (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy schedule_manage on public.trip_schedules for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management' and active);
create policy schedule_rider_read on public.schedule_riders for select to authenticated using (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy schedule_rider_manage on public.schedule_riders for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy schedule_rider_remove on public.schedule_riders for delete to authenticated using (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy closure_read on public.school_closures for select to authenticated using (school_id = (select public.my_school()));
create policy closure_remove on public.school_closures for delete to authenticated using (school_id = (select public.my_school()) and (select public.my_role()) = 'management');

revoke all on public.trip_schedules, public.schedule_riders, public.school_closures from anon, authenticated;
grant select on public.trip_schedules, public.schedule_riders, public.school_closures to authenticated;
grant insert (school_id,route_id,vehicle_id,driver_id,attendant_id,label,departure_time,weekdays,starts_on,ends_on) on public.trip_schedules to authenticated;
grant insert (school_id,schedule_id,student_id,pickup_stop_id,dropoff_stop_id) on public.schedule_riders to authenticated;
grant delete on public.schedule_riders, public.school_closures to authenticated;
grant all on public.trip_schedules, public.schedule_riders, public.school_closures to service_role;

-- ---------------------------------------------------------------------------
-- Stop approach alerts (geofence)
-- ---------------------------------------------------------------------------
alter table public.schools add column approach_radius_m integer not null default 700 check (approach_radius_m between 100 and 5000);

create function public.distance_m(a_lat float8, a_lng float8, b_lat float8, b_lng float8) returns float8
language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$$;

-- Notifies guardians once per trip and stop when the vehicle enters the school's approach radius.
create function public.notify_stop_approach() returns trigger language plpgsql security definer set search_path = '' as $$
declare run public.trips; target public.route_stops; first_stop uuid; radius integer;
begin
  select * into run from public.trips where id = new.trip_id;
  if run.id is null or run.status <> 'running' or run.next_stop_id is null then return new; end if;
  select * into target from public.route_stops where id = run.next_stop_id;
  select approach_radius_m into radius from public.schools where id = run.school_id;
  if target.id is null or public.distance_m(new.lat, new.lng, target.lat, target.lng) > radius then return new; end if;
  select id into first_stop from public.route_stops where route_id = run.route_id order by sequence limit 1;
  insert into public.notifications(user_id,title,body,kind,event_key)
    select distinct g.guardian_id, 'Bus approaching ' || target.name,
      'The bus is approaching ' || target.name || '. Open your trip for the live position.', 'trip',
      'approach:' || run.id || ':' || target.id
    from public.riders r join public.guardians g on g.student_id = r.student_id join public.profiles p on p.id = g.guardian_id
    where r.trip_id = run.id and p.setup_complete and p.disabled_at is null and (
      (r.status = 'expected' and r.pickup_stop_id = target.id and target.id <> first_stop)
      or (r.status = 'boarded' and r.dropoff_stop_id = target.id))
    on conflict(user_id,event_key) do nothing;
  return new;
end $$;
create trigger notify_stop_approach after insert or update on public.trip_positions
  for each row execute function public.notify_stop_approach();

-- ---------------------------------------------------------------------------
-- Road-following geometry and ETAs supplied by the routing integration
-- ---------------------------------------------------------------------------
alter table public.routes add column path jsonb check (path is null or jsonb_typeof(path) = 'array');
alter table public.routes add column path_updated_at timestamptz;
alter table public.trips add column eta_updated_at timestamptz;

create function public.clear_route_path() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    update public.routes set path = null, path_updated_at = null where id = old.route_id and path is not null;
  end if;
  if tg_op <> 'DELETE' then
    update public.routes set path = null, path_updated_at = null where id = new.route_id and path is not null;
  end if;
  return null;
end $$;
create trigger clear_route_path after insert or update or delete on public.route_stops
  for each row execute function public.clear_route_path();

create function public.save_route_path(target_route uuid, route_path jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if route_path is null or jsonb_typeof(route_path) <> 'array' or jsonb_array_length(route_path) < 2 then return false; end if;
  update public.routes set path = route_path, path_updated_at = now() where id = target_route;
  return found;
end $$;

create function public.record_eta(target_trip uuid, reported_stop uuid, minutes integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if minutes is null or minutes not between 0 and 240 then return false; end if;
  update public.trips set eta_minutes = minutes, eta_updated_at = now()
    where id = target_trip and status = 'running' and next_stop_id = reported_stop;
  return found;
end $$;

create or replace function public.save_gps(target_trip uuid, source_vehicle uuid, latitude float8, longitude float8,
  captured_at timestamptz, reported_stop uuid, reported_eta integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.save_gps(target_trip,source_vehicle,latitude,longitude,captured_at) then return false; end if;
  if reported_stop is not null and reported_eta between 0 and 240 then
    update public.trips set eta_minutes = reported_eta, eta_updated_at = now() where id = target_trip and next_stop_id = reported_stop;
  end if;
  return true;
end $$;

create or replace function public.advance_stop(target_trip uuid, observed_stop uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare run public.trips; next_stop uuid;
begin
  select * into run from public.trips where id = target_trip for update;
  if run.id is null or run.school_id is distinct from public.my_school() or not coalesce(public.my_role() = 'management'
    or (public.my_role() = 'attendant' and run.attendant_id = auth.uid()),false) then raise exception 'You cannot update stops for this trip'; end if;
  if run.status <> 'running' or run.next_stop_id is distinct from observed_stop or observed_stop is null then raise exception 'This stop is no longer next on the trip'; end if;
  select following.id into next_stop from public.route_stops current_stop join public.route_stops following
    on following.route_id = current_stop.route_id and following.sequence > current_stop.sequence
    where current_stop.id = observed_stop order by following.sequence limit 1;
  update public.trips set next_stop_id = next_stop, eta_minutes = null, eta_updated_at = null where id = run.id;
end $$;

-- ---------------------------------------------------------------------------
-- Background tracker devices (for example Traccar Client on the bus phone)
-- ---------------------------------------------------------------------------
create table public.vehicle_trackers (
  vehicle_id uuid primary key references public.vehicles(id) on delete cascade,
  school_id uuid not null references public.schools(id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
alter table public.vehicle_trackers enable row level security;
revoke all on public.vehicle_trackers from anon, authenticated;
grant all on public.vehicle_trackers to service_role;

-- Accepts a tracker position only while the tracker's vehicle has a running trip.
create function public.save_tracker_gps(device_hash text, latitude float8, longitude float8, captured_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare device public.vehicle_trackers; run uuid; saved boolean;
begin
  select * into device from public.vehicle_trackers where token_hash = device_hash for update;
  if device.vehicle_id is null then return jsonb_build_object('known', false); end if;
  update public.vehicle_trackers set last_seen_at = now() where vehicle_id = device.vehicle_id;
  select id into run from public.trips where vehicle_id = device.vehicle_id and status = 'running';
  if run is null or latitude is null or longitude is null or captured_at is null
    or not (latitude between -85 and 85 and longitude between -180 and 180) then
    return jsonb_build_object('known', true, 'accepted', false);
  end if;
  saved := public.save_gps(run, device.vehicle_id, latitude, longitude, captured_at);
  return jsonb_build_object('known', true, 'accepted', saved, 'trip', run);
end $$;

create function public.my_trackers() returns table (vehicle_id uuid, created_at timestamptz, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.vehicle_id, t.created_at, t.last_seen_at from public.vehicle_trackers t
  where t.school_id = public.my_school() and public.my_role() = 'management'
$$;

-- ---------------------------------------------------------------------------
-- Snapshot and grants
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_snapshot() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'vehicles', (select coalesce(jsonb_agg(to_jsonb(v) order by v.label),'[]') from public.vehicles v),
    'routes', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('stops',(select coalesce(jsonb_agg(to_jsonb(s) order by s.sequence),'[]') from public.route_stops s where s.route_id = r.id)) order by r.name),'[]') from public.routes r),
    'trips', (select coalesce(jsonb_agg(to_jsonb(t) order by t.service_date,t.departure_time),'[]') from (select * from public.trips where (service_date between current_date - 7 and current_date + 21) or status = 'running' order by service_date,departure_time limit 400) t),
    'positions', (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.trip_positions p),
    'students', (select coalesce(jsonb_agg(to_jsonb(s) order by s.name),'[]') from public.students s),
    'classes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.name),'[]') from public.classes c),
    'riders', (select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.riders r join public.trips t on t.id = r.trip_id where (t.service_date between current_date - 7 and current_date + 21) or t.status = 'running'),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'school_id',school_id,'name',name,'role',role,'setup_complete',setup_complete,'disabled_at',disabled_at) order by name),'[]') from public.profiles),
    'rooms', (select coalesce(jsonb_agg(to_jsonb(r) order by r.kind,r.name),'[]') from public.rooms r),
    'notices', (select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc),'[]') from (select * from public.notifications order by created_at desc limit 100) n),
    'schedules', (select coalesce(jsonb_agg(to_jsonb(s) order by s.departure_time, s.label),'[]') from public.trip_schedules s),
    'schedule_riders', (select coalesce(jsonb_agg(to_jsonb(s)),'[]') from public.schedule_riders s),
    'closures', (select coalesce(jsonb_agg(to_jsonb(c) order by c.closed_on),'[]') from public.school_closures c where c.closed_on >= current_date - 7),
    'trackers', (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.my_trackers() t)
  )
$$;

revoke execute on function public.validate_schedule(), public.validate_schedule_rider(), public.notify_stop_approach(), public.clear_route_path(),
  public.generate_school_trips(uuid,integer), public.save_route_path(uuid,jsonb), public.record_eta(uuid,uuid,integer),
  public.save_tracker_gps(text,float8,float8,timestamptz) from public, anon, authenticated;
grant execute on function public.generate_school_trips(uuid,integer), public.save_route_path(uuid,jsonb), public.record_eta(uuid,uuid,integer),
  public.save_tracker_gps(text,float8,float8,timestamptz) to service_role;
revoke execute on function public.generate_my_trips(integer), public.set_schedule_active(uuid,boolean), public.add_school_closure(date,text),
  public.my_trackers() from public, anon;
grant execute on function public.generate_my_trips(integer), public.set_schedule_active(uuid,boolean), public.add_school_closure(date,text),
  public.my_trackers(), public.distance_m(float8,float8,float8,float8) to authenticated;
