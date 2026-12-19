alter table public.riders add column home_confirmed_at timestamptz;
alter table public.riders add column home_confirmed_by uuid references public.profiles(id);

create function public.confirm_home_arrival(target_rider uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare entry public.riders; confirmation timestamptz;
begin
  select * into entry from public.riders where id = target_rider for update;
  if entry.id is null or entry.school_id is distinct from public.my_school() or public.my_role() is distinct from 'parent'
    or not exists(select 1 from public.guardians g where g.student_id = entry.student_id and g.guardian_id = auth.uid()) then
    raise exception 'Only a verified guardian can confirm home arrival'; end if;
  if entry.status <> 'dropped_off' then raise exception 'Record the student drop-off before confirming home arrival'; end if;
  if entry.home_confirmed_at is not null then return entry.home_confirmed_at; end if;
  confirmation := now();
  update public.riders set home_confirmed_at = confirmation, home_confirmed_by = auth.uid() where id = target_rider;
  insert into public.notifications(user_id,title,body,kind,event_key)
    select g.guardian_id,'Home arrival confirmed','A verified guardian confirmed home arrival.','rider','home:' || entry.id
    from public.guardians g join public.profiles p on p.id = g.guardian_id
    where g.student_id = entry.student_id and g.guardian_id <> auth.uid() and p.setup_complete
    on conflict(user_id,event_key) do nothing;
  return confirmation;
end $$;
revoke execute on function public.confirm_home_arrival(uuid) from public,anon;
grant execute on function public.confirm_home_arrival(uuid) to authenticated;

-- A gateway can attach a route ETA for the stop currently selected by dispatch.
create function public.save_gps(target_trip uuid, source_vehicle uuid, latitude float8, longitude float8,
  captured_at timestamptz, reported_stop uuid, reported_eta integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.save_gps(target_trip,source_vehicle,latitude,longitude,captured_at) then return false; end if;
  if reported_stop is not null and reported_eta between 0 and 240 then
    update public.trips set eta_minutes = reported_eta where id = target_trip and next_stop_id = reported_stop and eta_minutes is distinct from reported_eta;
  end if;
  return true;
end $$;
revoke execute on function public.save_gps(uuid,uuid,float8,float8,timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.save_gps(uuid,uuid,float8,float8,timestamptz,uuid,integer) to service_role;
