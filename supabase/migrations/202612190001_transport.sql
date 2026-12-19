create type public.school_role as enum ('management', 'teacher', 'attendant', 'driver', 'parent');
create type public.trip_status as enum ('scheduled', 'running', 'completed', 'cancelled');
create type public.rider_status as enum ('expected', 'boarded', 'dropped_off', 'absent');

create table public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 100),
  time_zone text not null default 'UTC'
);
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  school_id uuid not null references public.schools(id),
  name text not null check (char_length(trim(name)) between 1 and 100),
  email text not null check (email = lower(trim(email))),
  role public.school_role not null,
  setup_complete boolean not null default false,
  unique (school_id, id), unique (school_id, email)
);
create table public.classes (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  name text not null check (char_length(trim(name)) between 1 and 100), teacher_id uuid,
  unique (school_id, id), unique (school_id, name),
  foreign key (school_id, teacher_id) references public.profiles(school_id, id)
);
create table public.students (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  class_id uuid not null, name text not null check (char_length(trim(name)) between 1 and 100),
  unique (school_id, id), foreign key (school_id, class_id) references public.classes(school_id, id)
);
create table public.guardians (
  school_id uuid not null references public.schools(id), student_id uuid not null, guardian_id uuid not null,
  primary key (student_id, guardian_id),
  foreign key (school_id, student_id) references public.students(school_id, id) on delete cascade,
  foreign key (school_id, guardian_id) references public.profiles(school_id, id) on delete cascade
);
create table public.vehicles (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  label text not null check (char_length(trim(label)) between 1 and 60), plate text not null check (char_length(trim(plate)) between 1 and 40),
  seats integer not null check (seats between 1 and 100), available boolean not null default true,
  unique (school_id, id), unique (school_id, plate), unique (school_id, label)
);
create table public.routes (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  name text not null check (char_length(trim(name)) between 1 and 100), color text not null default '#335cde' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  unique (school_id, id), unique (school_id, name)
);
create table public.route_stops (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id), route_id uuid not null,
  name text not null check (char_length(trim(name)) between 1 and 100), sequence integer not null check (sequence between 1 and 250),
  lat double precision not null check (lat between -85 and 85), lng double precision not null check (lng between -180 and 180),
  unique (school_id, id), unique (route_id, sequence), unique (school_id, route_id, id),
  foreign key (school_id, route_id) references public.routes(school_id, id) on delete cascade
);
create table public.trips (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  route_id uuid not null, vehicle_id uuid not null, driver_id uuid, attendant_id uuid,
  label text not null check (char_length(trim(label)) between 1 and 100), service_date date not null, departure_time time not null,
  status public.trip_status not null default 'scheduled', next_stop_id uuid, eta_minutes integer check (eta_minutes between 0 and 240),
  unique (school_id, id),
  foreign key (school_id, route_id) references public.routes(school_id, id),
  foreign key (school_id, vehicle_id) references public.vehicles(school_id, id),
  foreign key (school_id, driver_id) references public.profiles(school_id, id),
  foreign key (school_id, attendant_id) references public.profiles(school_id, id),
  foreign key (school_id, route_id, next_stop_id) references public.route_stops(school_id, route_id, id)
);
create unique index one_active_trip_per_vehicle on public.trips(vehicle_id) where status = 'running';
create unique index one_active_trip_per_driver on public.trips(driver_id) where status = 'running' and driver_id is not null;
create unique index one_active_trip_per_attendant on public.trips(attendant_id) where status = 'running' and attendant_id is not null;
create index trips_school_date on public.trips(school_id, service_date);

create table public.riders (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id), trip_id uuid not null,
  student_id uuid not null, pickup_stop_id uuid not null, dropoff_stop_id uuid not null,
  status public.rider_status not null default 'expected', updated_at timestamptz not null default now(), recorded_by uuid references public.profiles(id),
  unique (trip_id, student_id),
  foreign key (school_id, trip_id) references public.trips(school_id, id),
  foreign key (school_id, student_id) references public.students(school_id, id),
  foreign key (school_id, pickup_stop_id) references public.route_stops(school_id, id),
  foreign key (school_id, dropoff_stop_id) references public.route_stops(school_id, id)
);
create index riders_student on public.riders(student_id, trip_id);
create index guardians_guardian on public.guardians(guardian_id, student_id);
create table public.trip_positions (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  lat double precision not null check (lat between -85 and 85), lng double precision not null check (lng between -180 and 180),
  recorded_at timestamptz not null
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(), school_id uuid not null references public.schools(id),
  kind text not null check (kind in ('class','vehicle')), name text not null,
  class_id uuid unique, vehicle_id uuid unique, unique (school_id, id),
  check ((kind = 'class' and class_id is not null and vehicle_id is null) or (kind = 'vehicle' and vehicle_id is not null and class_id is null)),
  foreign key (school_id, class_id) references public.classes(school_id, id),
  foreign key (school_id, vehicle_id) references public.vehicles(school_id, id)
);
create table public.messages (
  id uuid primary key, room_id uuid not null references public.rooms(id), author_id uuid not null references public.profiles(id),
  author_name text not null, body text not null check (char_length(trim(body)) between 1 and 2000), created_at timestamptz not null default now()
);
create index messages_room_cursor on public.messages(room_id, created_at desc, id desc);

create table public.notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null, body text not null, kind text not null check (kind in ('chat','trip','rider')),
  event_key text not null, created_at timestamptz not null default now(), read_at timestamptz,
  unique (user_id, event_key)
);
create index notifications_inbox on public.notifications(user_id, created_at desc);
create table public.push_subscriptions (
  endpoint text primary key, user_id uuid not null references public.profiles(id) on delete cascade,
  subscription jsonb not null, created_at timestamptz not null default now()
);
create index subscriptions_user on public.push_subscriptions(user_id);
create table public.push_deliveries (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  endpoint text not null references public.push_subscriptions(endpoint) on delete cascade,
  available_at timestamptz not null default now(), lease_until timestamptz, lease_id uuid,
  attempts integer not null default 0, finished_at timestamptz,
  primary key (notification_id, endpoint)
);
create index push_delivery_work on public.push_deliveries(available_at) where finished_at is null;

create table public.parent_invites (
  school_id uuid not null references public.schools(id), email text not null, student_id uuid not null,
  request_id uuid not null, profile_id uuid references public.profiles(id), status text not null default 'pending' check (status in ('pending','prepared','sent')),
  created_at timestamptz not null default now(), primary key (school_id,email,student_id), unique (request_id),
  foreign key (school_id, student_id) references public.students(school_id,id)
);

create function public.my_school() returns uuid language sql stable security definer set search_path = '' as $$
  select p.school_id from public.profiles p where p.id = auth.uid() and p.setup_complete
$$;
create function public.my_role() returns public.school_role language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.setup_complete
$$;
create function public.can_see_student(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.students s where s.id = target and s.school_id = public.my_school() and (
    public.my_role() = 'management'
    or (public.my_role() = 'teacher' and exists(select 1 from public.classes c where c.id = s.class_id and c.teacher_id = auth.uid()))
    or exists(select 1 from public.guardians g where g.student_id = s.id and g.guardian_id = auth.uid())
    or exists(select 1 from public.riders r join public.trips t on t.id = r.trip_id
      where r.student_id = s.id and auth.uid() in (t.attendant_id,t.driver_id) and t.status in ('scheduled','running'))))
$$;
create function public.can_see_trip(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.trips t where t.id = target and t.school_id = public.my_school() and (
    public.my_role() in ('management','teacher') or auth.uid() in (t.driver_id,t.attendant_id)
    or (t.status <> 'cancelled' and exists(select 1 from public.riders r join public.guardians g on g.student_id = r.student_id
      where r.trip_id = t.id and g.guardian_id = auth.uid() and r.status <> 'absent'))))
$$;
create function public.can_see_vehicle(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.vehicles v where v.id = target and v.school_id = public.my_school() and (
    public.my_role() in ('management','teacher') or exists(select 1 from public.trips t where t.vehicle_id = target and public.can_see_trip(t.id))))
$$;
create function public.can_see_route(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.routes r where r.id = target and r.school_id = public.my_school() and (
    public.my_role() in ('management','teacher') or exists(select 1 from public.trips t where t.route_id = target and public.can_see_trip(t.id))))
$$;

-- Membership follows the current class or dated trip roster, including substitutions.
create function public.room_member(user_id uuid, target_room uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.rooms h join public.profiles p on p.school_id = h.school_id
    join public.schools school on school.id = p.school_id where h.id = target_room and p.id = user_id and p.setup_complete and (
    p.role = 'management' or
    (h.kind = 'class' and (
      exists(select 1 from public.classes c where c.id = h.class_id and c.teacher_id = p.id)
      or exists(select 1 from public.students s join public.guardians g on g.student_id = s.id where s.class_id = h.class_id and g.guardian_id = p.id)))
    or (h.kind = 'vehicle' and exists(select 1 from public.trips t where t.vehicle_id = h.vehicle_id
      and t.status <> 'cancelled' and (t.status = 'running' or t.service_date >= (now() at time zone school.time_zone)::date) and (
        p.id in (t.driver_id,t.attendant_id) or exists(select 1 from public.riders r join public.guardians g on g.student_id = r.student_id
          where r.trip_id = t.id and r.status <> 'absent' and g.guardian_id = p.id))))))
$$;
create function public.can_open_room(target_room uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select public.room_member(auth.uid(), target_room)
$$;

create function public.make_room() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'classes' then
    insert into public.rooms as h(school_id,kind,name,class_id) values(new.school_id,'class',new.name,new.id)
    on conflict(class_id) do update set name = excluded.name;
  else
    insert into public.rooms as h(school_id,kind,name,vehicle_id) values(new.school_id,'vehicle',new.label,new.id)
    on conflict(vehicle_id) do update set name = excluded.name;
  end if;
  return new;
end
$$;
create trigger class_room after insert or update of name on public.classes for each row execute function public.make_room();
create trigger vehicle_room after insert or update of label on public.vehicles for each row execute function public.make_room();

create function public.validate_trip() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.vehicles v where v.id = new.vehicle_id and v.school_id = new.school_id and v.available) then raise exception 'Select an available vehicle'; end if;
  if new.driver_id is not null and not exists(select 1 from public.profiles p where p.id = new.driver_id and p.school_id = new.school_id and p.role = 'driver') then raise exception 'Select a driver from this school'; end if;
  if new.attendant_id is not null and not exists(select 1 from public.profiles p where p.id = new.attendant_id and p.school_id = new.school_id and p.role = 'attendant') then raise exception 'Select an attendant from this school'; end if;
  if new.next_stop_id is null then
    select id into new.next_stop_id from public.route_stops where route_id = new.route_id order by sequence limit 1;
  end if;
  if new.next_stop_id is null then raise exception 'Add at least one stop to the route first'; end if;
  return new;
end $$;
create trigger validate_trip before insert or update of vehicle_id,driver_id,attendant_id,route_id on public.trips for each row execute function public.validate_trip();

create function public.validate_rider() returns trigger language plpgsql security definer set search_path = '' as $$
declare run public.trips; start_stop public.route_stops; end_stop public.route_stops; capacity integer;
begin
  select * into run from public.trips where id = new.trip_id for update;
  select * into start_stop from public.route_stops where id = new.pickup_stop_id;
  select * into end_stop from public.route_stops where id = new.dropoff_stop_id;
  if run.status <> 'scheduled' or new.status <> 'expected' then raise exception 'Roster assignments require a scheduled trip'; end if;
  if start_stop.route_id <> run.route_id or end_stop.route_id <> run.route_id or start_stop.sequence >= end_stop.sequence then raise exception 'Choose pickup and drop-off stops in route order'; end if;
  select seats into capacity from public.vehicles where id = run.vehicle_id;
  if (select count(*) from public.riders where trip_id = new.trip_id and status <> 'absent') >= capacity then raise exception 'The trip is at capacity'; end if;
  perform 1 from public.students where id = new.student_id for update;
  if exists(select 1 from public.riders r join public.trips t on t.id = r.trip_id where r.student_id = new.student_id and t.service_date = run.service_date and t.departure_time = run.departure_time and t.status <> 'cancelled' and r.status <> 'absent') then raise exception 'The student already has a trip at this date and time'; end if;
  return new;
end $$;
create trigger validate_new_rider before insert on public.riders for each row execute function public.validate_rider();

create function public.enqueue_push() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.push_deliveries(notification_id,endpoint)
    select new.id, s.endpoint from public.push_subscriptions s where s.user_id = new.user_id;
  return new;
end $$;
create trigger enqueue_push after insert on public.notifications for each row execute function public.enqueue_push();

create function public.send_message(target_room uuid, message_body text, message_id uuid) returns public.messages
language plpgsql security definer set search_path = '' as $$
declare sent public.messages; group_info public.rooms; author public.profiles;
begin
  if not public.can_open_room(target_room) then raise exception 'This group is unavailable'; end if;
  select * into group_info from public.rooms where id = target_room;
  select * into author from public.profiles where id = auth.uid() for update;
  if author.role = 'driver' and exists(select 1 from public.trips where driver_id = author.id and status = 'running') then
    raise exception 'Your attendant can handle messages during the active trip';
  end if;
  select * into sent from public.messages where id = message_id and author_id = author.id and room_id = target_room;
  if found then return sent; end if;
  if (select count(*) from public.messages where author_id = author.id and created_at > now() - interval '1 minute') >= 20 then raise exception 'Please wait before sending more messages'; end if;
  insert into public.messages(id,room_id,author_id,author_name,body) values(message_id, target_room, author.id, author.name, trim(message_body)) returning * into sent;
  insert into public.notifications(user_id,title,body,kind,event_key)
  select p.id,'New group message','Open Messages to view the update.','chat','message:' || sent.id
  from public.profiles p where p.school_id = group_info.school_id and p.id <> author.id and public.room_member(p.id,target_room);
  return sent;
end $$;
create index messages_author_rate on public.messages(author_id,created_at desc);

create function public.record_rider_status(target_rider uuid, next_status public.rider_status) returns void language plpgsql security definer set search_path = '' as $$
declare entry public.riders; run public.trips; title_text text;
begin
  select * into run from public.trips where id = (select trip_id from public.riders where id = target_rider) for update;
  select * into entry from public.riders where id = target_rider for update;
  if entry.id is null or run.school_id is distinct from public.my_school() or not coalesce(public.my_role() = 'management'
    or (public.my_role() = 'attendant' and run.attendant_id = auth.uid())
    or (public.my_role() = 'teacher' and public.can_see_student(entry.student_id) and next_status in ('boarded','absent')),false) then
    raise exception 'You cannot update this rider'; end if;
  if entry.status = next_status then return; end if;
  if run.status not in ('running','scheduled') or not ((entry.status = 'expected' and next_status in ('boarded','absent'))
    or (entry.status = 'boarded' and next_status = 'dropped_off' and run.status = 'running')) then raise exception 'This rider status change is unavailable'; end if;
  update public.riders set status = next_status, updated_at = now(), recorded_by = auth.uid() where id = entry.id;
  if next_status not in ('boarded','dropped_off') then return; end if;
  title_text := case when next_status = 'boarded' then 'Boarding recorded' else 'Drop-off confirmed' end;
  insert into public.notifications(user_id,title,body,kind,event_key)
    select g.guardian_id,title_text,'Open your trip to view the update.','rider','rider:' || entry.id || ':' || next_status
    from public.guardians g join public.profiles p on p.id = g.guardian_id where g.student_id = entry.student_id and p.setup_complete
    on conflict(user_id,event_key) do nothing;
end $$;

create function public.change_trip_status(target_trip uuid, next_status public.trip_status) returns void language plpgsql security definer set search_path = '' as $$
declare run public.trips;
begin
  select * into run from public.trips where id = target_trip for update;
  if run.id is null or run.school_id is distinct from public.my_school() or not coalesce(public.my_role() = 'management'
    or (public.my_role() = 'attendant' and run.attendant_id = auth.uid()),false) then raise exception 'You cannot update this trip'; end if;
  if run.status = next_status then return; end if;
  if not ((run.status = 'scheduled' and next_status in ('running','cancelled')) or (run.status = 'running' and next_status = 'completed')) then raise exception 'This trip status change is unavailable'; end if;
  if next_status = 'completed' and exists(select 1 from public.riders where trip_id = run.id and status = 'boarded') then raise exception 'Record the remaining drop-offs before completing this trip'; end if;
  if next_status = 'running' and run.service_date <> (select (now() at time zone time_zone)::date from public.schools where id = run.school_id) then raise exception 'Start this trip on its scheduled school date'; end if;
  if next_status = 'running' and not exists(select 1 from public.vehicles where id = run.vehicle_id and available) then raise exception 'Assign an available vehicle'; end if;
  update public.trips set status = next_status where id = run.id;
  if next_status not in ('running','cancelled') then return; end if;
  insert into public.notifications(user_id,title,body,kind,event_key)
  select distinct g.guardian_id, case when next_status = 'running' then 'School bus departed' else 'School trip cancelled' end,
    'Open your trip to view the update.','trip','trip:' || run.id || ':' || next_status
  from public.riders r join public.guardians g on g.student_id = r.student_id join public.profiles p on p.id = g.guardian_id
  where r.trip_id = run.id and p.setup_complete and (r.status = 'boarded' or (next_status = 'cancelled' and r.status = 'expected'))
  on conflict(user_id,event_key) do nothing;
end $$;

create function public.replace_vehicle(target_trip uuid, replacement_vehicle uuid) returns void language plpgsql security definer set search_path = '' as $$
declare run public.trips; vehicle public.vehicles;
begin
  select * into run from public.trips where id = target_trip for update;
  if run.id is null or run.school_id is distinct from public.my_school() or public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
  if run.status not in ('scheduled','running') then raise exception 'Only open trips can change vehicles'; end if;
  if run.vehicle_id = replacement_vehicle then return; end if;
  select * into vehicle from public.vehicles where id = replacement_vehicle and school_id = run.school_id and available;
  if vehicle.id is null then raise exception 'Select an available vehicle at your school'; end if;
  if vehicle.seats < (select count(*) from public.riders where trip_id = run.id and status <> 'absent') then raise exception 'The vehicle does not have enough seats'; end if;
  update public.trips set vehicle_id = vehicle.id where id = run.id;
  delete from public.trip_positions where trip_id = run.id;
  insert into public.notifications(user_id,title,body,kind,event_key)
  select distinct g.guardian_id,'Your vehicle has changed','Open your trip to view the current vehicle.','trip','replace:' || run.id || ':' || transaction_timestamp()
    from public.riders r join public.guardians g on g.student_id = r.student_id join public.profiles p on p.id = g.guardian_id
    where r.trip_id = run.id and r.status in ('expected','boarded') and p.setup_complete;
end $$;

create function public.save_gps(target_trip uuid, source_vehicle uuid, latitude float8, longitude float8, captured_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare run public.trips; changed integer;
begin
  select * into run from public.trips where id = target_trip for update;
  if run.id is null or run.status <> 'running' or run.vehicle_id is distinct from source_vehicle then return false; end if;
  if captured_at > now() + interval '20 seconds' or captured_at < now() - interval '10 minutes' then return false; end if;
  insert into public.trip_positions as saved(trip_id,lat,lng,recorded_at) values(target_trip,latitude,longitude,captured_at)
    on conflict(trip_id) do update set lat = excluded.lat,lng = excluded.lng,recorded_at = excluded.recorded_at
    where saved.recorded_at < excluded.recorded_at;
  get diagnostics changed = row_count;
  return changed = 1;
end $$;

create function public.mark_notifications_read(notification_id uuid default null) returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (notification_id is null or id = notification_id)
$$;

create function public.complete_setup() returns public.profiles language plpgsql security definer set search_path = '' as $$
declare account public.profiles;
begin
  if not exists(select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null and length(coalesce(u.encrypted_password,'')) > 0) then
    raise exception 'Verify your invitation and set a password first';
  end if;
  update public.profiles set setup_complete = true where id = auth.uid() returning * into account;
  if account.id is null then raise exception 'No school invitation was found'; end if;
  return account;
end $$;

create function public.claim_push_deliveries(batch_size integer default 40) returns table (
  notification_id uuid, endpoint text, subscription jsonb, kind text, created_at timestamptz, lease_id uuid, attempts integer
) language sql security definer set search_path = '' as $$
  with todo as (
    select d.notification_id,d.endpoint from public.push_deliveries d
    where d.finished_at is null and d.available_at <= now() and (d.lease_until is null or d.lease_until < now())
    order by d.available_at for update skip locked limit greatest(1,least(batch_size,50))
  ), leased as (
    update public.push_deliveries d set lease_until = now() + interval '2 minutes', lease_id = gen_random_uuid(), attempts = d.attempts + 1
    from todo where d.notification_id = todo.notification_id and d.endpoint = todo.endpoint returning d.*
  )
  select l.notification_id,l.endpoint,s.subscription,n.kind,n.created_at,l.lease_id,l.attempts
    from leased l join public.push_subscriptions s on s.endpoint = l.endpoint join public.notifications n on n.id = l.notification_id
    where n.user_id = s.user_id
$$;

alter table public.schools enable row level security;
alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.guardians enable row level security;
alter table public.vehicles enable row level security;
alter table public.routes enable row level security;
alter table public.route_stops enable row level security;
alter table public.trips enable row level security;
alter table public.riders enable row level security;
alter table public.trip_positions enable row level security;
alter table public.rooms enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_deliveries enable row level security;
alter table public.parent_invites enable row level security;

create policy profile_read on public.profiles for select to authenticated using (id = auth.uid() or (school_id = (select public.my_school()) and (select public.my_role()) = 'management'));
create policy classes_read on public.classes for select to authenticated using (school_id = (select public.my_school()) and ((select public.my_role()) = 'management' or teacher_id = auth.uid()));
create policy students_read on public.students for select to authenticated using (public.can_see_student(id));
create policy vehicle_read on public.vehicles for select to authenticated using (public.can_see_vehicle(id));
create policy route_read on public.routes for select to authenticated using (public.can_see_route(id));
create policy stop_read on public.route_stops for select to authenticated using (public.can_see_route(route_id));
create policy trip_read on public.trips for select to authenticated using (public.can_see_trip(id));
create policy rider_read on public.riders for select to authenticated using (public.can_see_trip(trip_id) and public.can_see_student(student_id));
create policy position_read on public.trip_positions for select to authenticated using (public.can_see_trip(trip_id) and exists(select 1 from public.trips t where t.id = trip_id and t.status = 'running'));
create policy room_read on public.rooms for select to authenticated using (public.can_open_room(id));
create policy messages_read on public.messages for select to authenticated using (public.can_open_room(room_id));
create policy notification_read on public.notifications for select to authenticated using (user_id = auth.uid() and (select public.my_school()) is not null);

create policy classes_manage on public.classes for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy students_manage on public.students for insert to authenticated with check (school_id = (select public.my_school()) and ((select public.my_role()) = 'management' or ((select public.my_role()) = 'teacher' and exists(select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()))));
create policy vehicle_manage on public.vehicles for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy route_manage on public.routes for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy stop_manage on public.route_stops for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management');
create policy trip_manage on public.trips for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management' and status = 'scheduled' and eta_minutes is null);
create policy rider_manage on public.riders for insert to authenticated with check (school_id = (select public.my_school()) and (select public.my_role()) = 'management' and recorded_by is null);

revoke all on public.schools, public.profiles, public.classes, public.students, public.guardians, public.vehicles, public.routes,
  public.route_stops, public.trips, public.riders, public.trip_positions, public.rooms, public.messages, public.notifications,
  public.push_subscriptions, public.push_deliveries, public.parent_invites from anon, authenticated;
grant select (id,school_id,name,role,setup_complete) on public.profiles to authenticated;
grant select on public.classes,public.students,public.vehicles,public.routes,public.route_stops,public.trips,public.riders,
  public.trip_positions,public.rooms,public.messages,public.notifications to authenticated;
grant insert on public.classes,public.students,public.vehicles,public.routes,public.route_stops,public.trips,public.riders to authenticated;
grant all on public.schools,public.profiles,public.classes,public.students,public.guardians,public.vehicles,public.routes,public.route_stops,
  public.trips,public.riders,public.trip_positions,public.rooms,public.messages,public.notifications,public.push_subscriptions,public.push_deliveries,public.parent_invites to service_role;

create function public.dashboard_snapshot() returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'vehicles', (select coalesce(jsonb_agg(to_jsonb(v) order by v.label),'[]') from public.vehicles v),
    'routes', (select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('stops',(select coalesce(jsonb_agg(to_jsonb(s) order by s.sequence),'[]') from public.route_stops s where s.route_id = r.id)) order by r.name),'[]') from public.routes r),
    'trips', (select coalesce(jsonb_agg(to_jsonb(t) order by t.service_date,t.departure_time),'[]') from (select * from public.trips where service_date >= current_date - 7 or status = 'running' order by service_date,departure_time limit 250) t),
    'positions', (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.trip_positions p),
    'students', (select coalesce(jsonb_agg(to_jsonb(s) order by s.name),'[]') from public.students s),
    'classes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.name),'[]') from public.classes c),
    'riders', (select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.riders r join public.trips t on t.id = r.trip_id where t.service_date >= current_date - 7 or t.status = 'running'),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'school_id',school_id,'name',name,'role',role,'setup_complete',setup_complete) order by name),'[]') from public.profiles),
    'rooms', (select coalesce(jsonb_agg(to_jsonb(r) order by r.kind,r.name),'[]') from public.rooms r),
    'notices', (select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc),'[]') from (select * from public.notifications order by created_at desc limit 100) n)
  )
$$;

revoke execute on function public.room_member(uuid,uuid),public.make_room(),public.validate_trip(),public.validate_rider(),public.enqueue_push(),
  public.save_gps(uuid,uuid,float8,float8,timestamptz),public.claim_push_deliveries(integer) from public,anon,authenticated;
grant execute on function public.save_gps(uuid,uuid,float8,float8,timestamptz),public.claim_push_deliveries(integer) to service_role;
revoke execute on function public.my_school(),public.my_role(),public.can_see_student(uuid),public.can_see_trip(uuid),public.can_see_vehicle(uuid),public.can_see_route(uuid),public.can_open_room(uuid),
  public.send_message(uuid,text,uuid),public.record_rider_status(uuid,public.rider_status),public.change_trip_status(uuid,public.trip_status),public.replace_vehicle(uuid,uuid),
  public.mark_notifications_read(uuid),public.complete_setup(),public.dashboard_snapshot() from public,anon;
grant execute on function public.my_school(),public.my_role(),public.can_see_student(uuid),public.can_see_trip(uuid),public.can_see_vehicle(uuid),public.can_see_route(uuid),public.can_open_room(uuid),
  public.send_message(uuid,text,uuid),public.record_rider_status(uuid,public.rider_status),public.change_trip_status(uuid,public.trip_status),public.replace_vehicle(uuid,uuid),
  public.mark_notifications_read(uuid),public.complete_setup(),public.dashboard_snapshot() to authenticated;

alter publication supabase_realtime add table public.messages,public.notifications,public.trip_positions,public.trips,public.riders;
