-- Stop check: the attendant confirms a whole stop in one step, and parents can
-- report in advance that a child is not travelling.

alter table public.riders add column absence_reported_by uuid references public.profiles(id);
alter table public.riders add column absence_reported_at timestamptz;

-- True once the bus has gone past this stop (or the trip is over).
create function public.stop_passed(run public.trips, target_stop uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select run.status in ('completed','cancelled') or (run.status = 'running' and (run.next_stop_id is null or
    (select sequence from public.route_stops where id = run.next_stop_id) > (select sequence from public.route_stops where id = target_stop)));
$$;
revoke execute on function public.stop_passed(public.trips,uuid) from public,anon,authenticated;

-- Records every rider at one stop. Riders listed in "held" are the exceptions:
-- at pickup they are marked absent, at drop-off they stay on board.
create function public.record_stop(target_trip uuid, target_stop uuid, held uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare run public.trips; stop_seq integer; next_seq integer; following uuid;
  boarded_count integer; absent_count integer; dropped_count integer; kept_count integer;
begin
  select * into run from public.trips where id = target_trip for update;
  if run.id is null or run.school_id is distinct from public.my_school() or not coalesce(public.my_role() = 'management'
    or (public.my_role() = 'attendant' and run.attendant_id = auth.uid()),false) then raise exception 'You cannot update stops for this trip'; end if;
  if run.status <> 'running' then raise exception 'Start the trip before checking stops'; end if;
  select sequence into stop_seq from public.route_stops where id = target_stop and route_id = run.route_id;
  if stop_seq is null then raise exception 'This stop is not on the trip route'; end if;
  held := coalesce(held, '{}');
  perform 1 from public.riders where trip_id = run.id for update;

  with changed as (
    update public.riders set status = 'boarded', updated_at = now(), recorded_by = auth.uid()
    where trip_id = run.id and pickup_stop_id = target_stop and status = 'expected' and not (id = any(held))
    returning id, student_id
  ), sent as (
    insert into public.notifications(user_id,title,body,kind,event_key)
    select g.guardian_id,'Boarding recorded','Open your trip to view the update.','rider','rider:' || c.id || ':boarded'
    from changed c join public.guardians g on g.student_id = c.student_id join public.profiles p on p.id = g.guardian_id
    where p.setup_complete on conflict(user_id,event_key) do nothing
  ) select count(*) into boarded_count from changed;

  update public.riders set status = 'absent', updated_at = now(), recorded_by = auth.uid()
  where trip_id = run.id and pickup_stop_id = target_stop and status = 'expected' and id = any(held);
  get diagnostics absent_count = row_count;

  with changed as (
    update public.riders set status = 'dropped_off', updated_at = now(), recorded_by = auth.uid()
    where trip_id = run.id and dropoff_stop_id = target_stop and status = 'boarded' and not (id = any(held))
    returning id, student_id
  ), sent as (
    insert into public.notifications(user_id,title,body,kind,event_key)
    select g.guardian_id,'Drop-off confirmed','Open your trip to view the update.','rider','rider:' || c.id || ':dropped_off'
    from changed c join public.guardians g on g.student_id = c.student_id join public.profiles p on p.id = g.guardian_id
    where p.setup_complete on conflict(user_id,event_key) do nothing
  ) select count(*) into dropped_count from changed;

  select count(*) into kept_count from public.riders
  where trip_id = run.id and dropoff_stop_id = target_stop and status = 'boarded';

  -- Move the trip on to the stop after this one, unless it is already further along.
  select sequence into next_seq from public.route_stops where id = run.next_stop_id;
  if run.next_stop_id is not null and next_seq <= stop_seq then
    select id into following from public.route_stops where route_id = run.route_id and sequence > stop_seq order by sequence limit 1;
    update public.trips set next_stop_id = following, eta_minutes = null, eta_updated_at = null where id = run.id;
  end if;

  return jsonb_build_object('boarded', boarded_count, 'absent', absent_count, 'dropped', dropped_count,
    'held_on_board', kept_count,
    'on_board', (select count(*) from public.riders where trip_id = run.id and status = 'boarded'));
end $$;
revoke execute on function public.record_stop(uuid,uuid,uuid[]) from public,anon;
grant execute on function public.record_stop(uuid,uuid,uuid[]) to authenticated;

-- A parent reports that their child is not travelling on a trip (or takes it back),
-- as long as the bus has not yet reached the child's pickup stop.
create function public.set_rider_absence(target_rider uuid, not_travelling boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare entry public.riders; run public.trips; child text;
begin
  select * into run from public.trips where id = (select trip_id from public.riders where id = target_rider) for update;
  select * into entry from public.riders where id = target_rider for update;
  if entry.id is null or run.school_id is distinct from public.my_school() or public.my_role() is distinct from 'parent'
    or not exists(select 1 from public.guardians where guardian_id = auth.uid() and student_id = entry.student_id) then
    raise exception 'You cannot update this ride'; end if;
  if public.stop_passed(run, entry.pickup_stop_id) then raise exception 'The bus has already passed this pickup stop'; end if;

  if not_travelling then
    if entry.status = 'absent' then return; end if;
    if entry.status <> 'expected' then raise exception 'This ride has already started for your child'; end if;
    update public.riders set status = 'absent', updated_at = now(), recorded_by = auth.uid(),
      absence_reported_by = auth.uid(), absence_reported_at = now() where id = entry.id;
  else
    if entry.status = 'expected' then return; end if;
    if entry.status <> 'absent' or entry.absence_reported_by is null then
      raise exception 'Only an absence reported by a parent can be withdrawn'; end if;
    update public.riders set status = 'expected', updated_at = now(), recorded_by = auth.uid(),
      absence_reported_by = null, absence_reported_at = null where id = entry.id;
  end if;

  select name into child from public.students where id = entry.student_id;
  insert into public.notifications(user_id,title,body,kind,event_key)
  select p.id, case when not_travelling then 'Student not travelling' else 'Student travelling again' end,
    coalesce(child, 'A student') || case when not_travelling then ' will not ride on ' else ' will ride on ' end || run.label || '.',
    'rider', 'absence:' || entry.id || ':' || extract(epoch from clock_timestamp())::bigint || ':' || not_travelling
  from public.profiles p where p.id in (run.attendant_id, run.driver_id) and p.setup_complete
  on conflict(user_id,event_key) do nothing;
end $$;
revoke execute on function public.set_rider_absence(uuid,boolean) from public,anon;
grant execute on function public.set_rider_absence(uuid,boolean) to authenticated;
