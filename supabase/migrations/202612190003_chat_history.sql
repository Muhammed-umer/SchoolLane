alter table public.classes add column chat_started_at timestamptz not null default now();
alter table public.students add column chat_joined_at timestamptz not null default now();
alter table public.guardians add column linked_at timestamptz not null default now();
alter table public.trips add column chat_assigned_at timestamptz not null default now();
alter table public.riders add column assigned_at timestamptz not null default now();

create function public.refresh_chat_assignment() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trips' then
    if new.vehicle_id is distinct from old.vehicle_id or new.driver_id is distinct from old.driver_id or new.attendant_id is distinct from old.attendant_id then
      new.chat_assigned_at := now();
    end if;
  elsif tg_table_name = 'classes' and new.teacher_id is distinct from old.teacher_id then
    new.chat_started_at := now();
  elsif tg_table_name = 'students' and new.class_id is distinct from old.class_id then
    new.chat_joined_at := now();
  end if;
  return new;
end $$;
create trigger trip_chat_assignment before update on public.trips for each row execute function public.refresh_chat_assignment();
create trigger teacher_chat_assignment before update on public.classes for each row execute function public.refresh_chat_assignment();
create trigger student_chat_assignment before update on public.students for each row execute function public.refresh_chat_assignment();

create function public.can_read_message(target_room uuid, message_time timestamptz) returns boolean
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
        and t.chat_assigned_at <= message_time and (auth.uid() in (t.driver_id,t.attendant_id)
          or exists(select 1 from public.riders r join public.guardians g on g.student_id = r.student_id
            where r.trip_id = t.id and r.status <> 'absent' and g.guardian_id = auth.uid() and greatest(r.assigned_at,g.linked_at) <= message_time))))))
$$;
drop policy messages_read on public.messages;
create policy messages_read on public.messages for select to authenticated using (public.can_read_message(room_id,created_at));
revoke execute on function public.refresh_chat_assignment(),public.can_read_message(uuid,timestamptz) from public,anon;
grant execute on function public.can_read_message(uuid,timestamptz) to authenticated;

-- Server timestamps establish group history boundaries. Clients may set ordinary input fields only.
revoke insert on public.classes,public.students,public.trips,public.riders from authenticated;
grant insert (school_id,name,teacher_id) on public.classes to authenticated;
grant insert (school_id,class_id,name) on public.students to authenticated;
grant insert (school_id,route_id,vehicle_id,driver_id,attendant_id,label,service_date,departure_time,next_stop_id) on public.trips to authenticated;
grant insert (school_id,trip_id,student_id,pickup_stop_id,dropoff_stop_id) on public.riders to authenticated;
