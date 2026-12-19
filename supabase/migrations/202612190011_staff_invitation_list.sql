-- Management sees every staff invitation that has not been accepted yet,
-- including ones still waiting in the email queue.
create function public.my_staff_invitations()
returns table (id uuid, name text, email text, role public.school_role, status text, updated_at timestamptz, profile_id uuid)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.email, i.role, i.status, i.updated_at, p.id
  from public.staff_invitations i
  left join public.profiles p on p.school_id = i.school_id and p.email = i.email
  where public.my_role() = 'management' and i.school_id = public.my_school()
    and not coalesce(p.setup_complete, false)
$$;
revoke execute on function public.my_staff_invitations() from public, anon;
grant execute on function public.my_staff_invitations() to authenticated;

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
    'trackers', (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.my_trackers() t),
    'parent_status', (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.class_parent_status() p),
    'staff_invitations', (select coalesce(jsonb_agg(to_jsonb(i) order by i.updated_at desc),'[]') from public.my_staff_invitations() i)
  )
$$;
