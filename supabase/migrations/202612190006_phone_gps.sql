create function public.save_staff_gps(target_trip uuid, source_vehicle uuid, latitude float8, longitude float8,
  captured_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare run public.trips; actor public.profiles;
begin
  select * into run from public.trips where id = target_trip for update;
  select * into actor from public.profiles where id = auth.uid() for share;
  if actor.id is null or not actor.setup_complete or actor.disabled_at is not null
    or run.id is null or run.school_id is distinct from actor.school_id or run.status <> 'running'
    or run.vehicle_id is distinct from source_vehicle
    or not coalesce((actor.role = 'driver' and run.driver_id = actor.id)
      or (actor.role = 'attendant' and run.attendant_id = actor.id),false) then
    raise exception 'Only assigned staff can share GPS for this running trip';
  end if;
  if latitude is null or longitude is null or captured_at is null
    or not (latitude between -85 and 85 and longitude between -180 and 180)
    or captured_at < now() - interval '45 seconds' or captured_at > now() + interval '15 seconds' then return false; end if;
  if exists(select 1 from public.trip_positions where trip_id = run.id and recorded_at > captured_at - interval '6 seconds') then return false; end if;
  return public.save_gps(target_trip,source_vehicle,latitude,longitude,captured_at);
end $$;
revoke execute on function public.save_staff_gps(uuid,uuid,float8,float8,timestamptz) from public,anon;
grant execute on function public.save_staff_gps(uuid,uuid,float8,float8,timestamptz) to authenticated;
