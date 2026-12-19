alter table public.profiles add column disabled_at timestamptz;
grant select (disabled_at) on public.profiles to authenticated;

create table public.staff_account_events (
  id bigint generated always as identity primary key,
  school_id uuid not null references public.schools(id),
  actor_id uuid not null references public.profiles(id),
  staff_id uuid not null references public.profiles(id),
  previous_role public.school_role not null,
  assigned_role public.school_role not null,
  access_enabled boolean not null,
  occurred_at timestamptz not null default now()
);
alter table public.staff_account_events enable row level security;
revoke all on public.staff_account_events from anon, authenticated;
grant select on public.staff_account_events to service_role;

create function public.manage_staff_account(target_staff uuid, next_role public.school_role, enable_access boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare staff public.profiles; changed_at timestamptz;
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  if next_role is null or next_role not in ('teacher','driver','attendant') or enable_access is null then
    raise exception 'Select a staff role and access status';
  end if;
  select * into staff from public.profiles where id = target_staff and school_id = public.my_school() for update;
  if not found or staff.role not in ('teacher','driver','attendant') then
    raise exception 'Select a staff account from your school';
  end if;
  if staff.role <> next_role and (
    exists(select 1 from public.classes where teacher_id = staff.id)
    or exists(select 1 from public.trips where staff.id in (driver_id,attendant_id) and status in ('scheduled','running'))
  ) then raise exception 'Reassign this staff member’s classes and open trips before changing roles'; end if;

  if staff.role = next_role and enable_access = (staff.disabled_at is null) then return; end if;
  changed_at := case when enable_access then null else coalesce(staff.disabled_at,now()) end;
  update public.profiles set role = next_role, disabled_at = changed_at where id = staff.id;
  if not enable_access then delete from public.push_subscriptions where user_id = staff.id; end if;
  insert into public.staff_account_events(school_id,actor_id,staff_id,previous_role,assigned_role,access_enabled)
    values(staff.school_id,auth.uid(),staff.id,staff.role,next_role,enable_access);
end $$;

create function public.set_class_teacher(target_class uuid, teacher uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  update public.classes set teacher_id = teacher where id = target_class and school_id = public.my_school();
  if not found then raise exception 'Select a class from your school'; end if;
end $$;

create function public.set_trip_crew(target_trip uuid, driver uuid, attendant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  update public.trips set driver_id = driver, attendant_id = attendant
    where id = target_trip and school_id = public.my_school() and status in ('scheduled','running');
  if not found then raise exception 'Select an open trip from your school'; end if;
end $$;

revoke execute on function public.manage_staff_account(uuid,public.school_role,boolean),
  public.set_class_teacher(uuid,uuid),public.set_trip_crew(uuid,uuid,uuid) from public,anon;
grant execute on function public.manage_staff_account(uuid,public.school_role,boolean),
  public.set_class_teacher(uuid,uuid),public.set_trip_crew(uuid,uuid,uuid) to authenticated;

create function public.check_staff_at_departure() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'running' and old.status <> 'running' and exists (
    select 1 from public.profiles where id in (new.driver_id,new.attendant_id) and (disabled_at is not null or not setup_complete)
  ) then raise exception 'Replace unavailable crew before starting this trip'; end if;
  return new;
end $$;
create trigger check_staff_at_departure before update of status on public.trips
  for each row execute function public.check_staff_at_departure();
revoke execute on function public.check_staff_at_departure() from public,anon,authenticated;

create or replace function public.my_school() returns uuid language sql stable security definer set search_path = '' as $$
  select p.school_id from public.profiles p where p.id = auth.uid() and p.setup_complete and p.disabled_at is null
$$;

create or replace function public.my_role() returns public.school_role language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.setup_complete and p.disabled_at is null
$$;

create or replace function public.room_member(user_id uuid, target_room uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.rooms h join public.profiles p on p.school_id = h.school_id
    join public.schools school on school.id = p.school_id where h.id = target_room and p.id = user_id and p.setup_complete and p.disabled_at is null and (
    p.role = 'management' or
    (h.kind = 'class' and (
      exists(select 1 from public.classes c where c.id = h.class_id and c.teacher_id = p.id)
      or exists(select 1 from public.students s join public.guardians g on g.student_id = s.id where s.class_id = h.class_id and g.guardian_id = p.id)))
    or (h.kind = 'vehicle' and exists(select 1 from public.trips t where t.vehicle_id = h.vehicle_id
      and t.status <> 'cancelled' and (t.status = 'running' or t.service_date >= (now() at time zone school.time_zone)::date) and (
        ((p.role = 'driver' and p.id = t.driver_id) or (p.role = 'attendant' and p.id = t.attendant_id)) or exists(select 1 from public.riders r join public.guardians g on g.student_id = r.student_id
          where r.trip_id = t.id and r.status <> 'absent' and g.guardian_id = p.id))))))
$$;

create or replace function public.complete_setup() returns public.profiles language plpgsql security definer set search_path = '' as $$
declare account public.profiles;
begin
  if not exists(select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null and length(coalesce(u.encrypted_password,'')) > 0) then
    raise exception 'Verify your invitation and set a password first';
  end if;
  update public.profiles set setup_complete = true where id = auth.uid() and disabled_at is null returning * into account;
  if account.id is null then raise exception 'No school invitation was found'; end if;
  return account;
end $$;

create or replace function public.dashboard_snapshot() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'vehicles', (select coalesce(jsonb_agg(to_jsonb(v) order by v.label),'[]') from public.vehicles v),
    'routes', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('stops',(select coalesce(jsonb_agg(to_jsonb(s) order by s.sequence),'[]') from public.route_stops s where s.route_id = r.id)) order by r.name),'[]') from public.routes r),
    'trips', (select coalesce(jsonb_agg(to_jsonb(t) order by t.service_date,t.departure_time),'[]') from (select * from public.trips where service_date >= current_date - 7 or status = 'running' order by service_date,departure_time limit 250) t),
    'positions', (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.trip_positions p),
    'students', (select coalesce(jsonb_agg(to_jsonb(s) order by s.name),'[]') from public.students s),
    'classes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.name),'[]') from public.classes c),
    'riders', (select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.riders r join public.trips t on t.id = r.trip_id where t.service_date >= current_date - 7 or t.status = 'running'),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'school_id',school_id,'name',name,'role',role,'setup_complete',setup_complete,'disabled_at',disabled_at) order by name),'[]') from public.profiles),
    'rooms', (select coalesce(jsonb_agg(to_jsonb(r) order by r.kind,r.name),'[]') from public.rooms r),
    'notices', (select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc),'[]') from (select * from public.notifications order by created_at desc limit 100) n)
  )
$$;

create or replace function public.guard_class_teacher() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.teacher_id is not null and not exists(select 1 from public.profiles p where p.id = new.teacher_id and p.school_id = new.school_id and p.role = 'teacher' and p.disabled_at is null for share) then
    raise exception 'Select a class teacher from this school';
  end if;
  return new;
end $$;

create or replace function public.validate_trip() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.vehicles v where v.id = new.vehicle_id and v.school_id = new.school_id and v.available) then raise exception 'Select an available vehicle'; end if;
  if new.driver_id is not null and not exists(select 1 from public.profiles p where p.id = new.driver_id and p.school_id = new.school_id and p.role = 'driver' and p.disabled_at is null for share) then raise exception 'Select a driver from this school'; end if;
  if new.attendant_id is not null and not exists(select 1 from public.profiles p where p.id = new.attendant_id and p.school_id = new.school_id and p.role = 'attendant' and p.disabled_at is null for share) then raise exception 'Select an attendant from this school'; end if;
  if new.next_stop_id is null and (tg_op = 'INSERT' or new.route_id is distinct from old.route_id) then
    select id into new.next_stop_id from public.route_stops where route_id = new.route_id order by sequence limit 1;
    if new.next_stop_id is null then raise exception 'Add at least one stop to the route first'; end if;
  end if;
  return new;
end $$;

create or replace function public.register_push_subscription(target_user uuid, target_endpoint text, target_subscription jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id = target_user and setup_complete and disabled_at is null for share;
  if not found then raise exception 'Account access is unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_endpoint,0));
  delete from public.push_subscriptions where endpoint = target_endpoint and user_id <> target_user;
  insert into public.push_subscriptions(endpoint,user_id,subscription) values(target_endpoint,target_user,target_subscription)
    on conflict(endpoint) do update set subscription = excluded.subscription;
end $$;

create or replace function public.can_read_message(target_room uuid, message_time timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_open_room(target_room) and exists(
    select 1 from public.rooms h join public.schools school on school.id = h.school_id where h.id = target_room and (
      public.my_role() = 'management' or
      (h.kind = 'class' and (
        exists(select 1 from public.classes c where c.id = h.class_id and c.teacher_id = auth.uid() and c.chat_started_at <= message_time)
        or exists(select 1 from public.students s join public.guardians g on g.student_id = s.id
          where s.class_id = h.class_id and g.guardian_id = auth.uid() and greatest(s.chat_joined_at,g.linked_at) <= message_time)))
      or (h.kind = 'vehicle' and exists(select 1 from public.trips t where t.vehicle_id = h.vehicle_id and t.status <> 'cancelled'
        and (t.status = 'running' or t.service_date >= (now() at time zone school.time_zone)::date)
        and t.chat_assigned_at <= message_time and (((public.my_role() = 'driver' and auth.uid() = t.driver_id) or (public.my_role() = 'attendant' and auth.uid() = t.attendant_id))
          or exists(select 1 from public.riders r join public.guardians g on g.student_id = r.student_id
            where r.trip_id = t.id and r.status <> 'absent' and g.guardian_id = auth.uid() and greatest(r.assigned_at,g.linked_at) <= message_time))))))
$$;
