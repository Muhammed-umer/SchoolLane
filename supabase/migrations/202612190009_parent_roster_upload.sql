-- Parent onboarding from a class roster file uploaded by the class teacher or management.
-- Replaces the Google Sheet workflow: rows are queued here and Apps Script sends the emails.

alter table public.students add column roll_number text check (roll_number is null or char_length(trim(roll_number)) between 1 and 20);
create unique index students_class_roll on public.students(class_id, lower(roll_number)) where roll_number is not null;
grant insert (school_id,class_id,name,roll_number) on public.students to authenticated;

create table public.parent_invitations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id),
  email text not null check (email = lower(trim(email)) and char_length(email) between 3 and 254),
  parent_name text check (parent_name is null or char_length(trim(parent_name)) between 1 and 100),
  requested_by uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','processing','sent','needs_review')),
  claim_id uuid,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (school_id, email),
  unique (school_id, id)
);
-- Children waiting to be linked when a new parent account is created at delivery.
create table public.parent_invitation_students (
  invitation_id uuid not null,
  school_id uuid not null,
  student_id uuid not null,
  primary key (invitation_id, student_id),
  foreign key (school_id, invitation_id) references public.parent_invitations(school_id, id) on delete cascade,
  foreign key (school_id, student_id) references public.students(school_id, id) on delete cascade
);
alter table public.parent_invitations enable row level security;
alter table public.parent_invitation_students enable row level security;
revoke all on public.parent_invitations, public.parent_invitation_students from anon, authenticated;
grant all on public.parent_invitations, public.parent_invitation_students to service_role;

-- Queues (or re-queues) one parent email for a student. A delivery in progress, or a code
-- sent in the last 24 hours, is left alone so re-uploading a file does not spam families.
create function public.queue_parent_invitation(target_school uuid, parent_email text, guardian_name text,
  target_student uuid, requester uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare job public.parent_invitations;
begin
  insert into public.parent_invitations as existing(school_id,email,parent_name,requested_by)
    values(target_school, parent_email, nullif(trim(guardian_name),''), requester)
    on conflict(school_id,email) do update set
      parent_name = coalesce(excluded.parent_name, existing.parent_name),
      requested_by = excluded.requested_by,
      status = case when existing.status = 'processing' and existing.updated_at > now() - interval '5 minutes' then existing.status
        when existing.status = 'sent' and existing.sent_at > now() - interval '24 hours' then existing.status
        else 'pending' end,
      claim_id = case when existing.status = 'processing' and existing.updated_at > now() - interval '5 minutes' then existing.claim_id else null end,
      updated_at = now()
    returning * into job;
  if target_student is not null then
    insert into public.parent_invitation_students(invitation_id,school_id,student_id)
      values(job.id, target_school, target_student) on conflict do nothing;
  end if;
  return job.status;
end $$;

create function public.claim_parent_invitation(target_school uuid)
returns setof public.parent_invitations language sql security definer set search_path = '' as $$
  with candidate as (
    select id from public.parent_invitations where school_id = target_school and status = 'pending'
    order by updated_at for update skip locked limit 1
  )
  update public.parent_invitations j set status = 'processing', claim_id = gen_random_uuid(), updated_at = now()
  from candidate where j.id = candidate.id returning j.*
$$;

-- Parent onboarding status for the classes the caller manages (teacher: own classes).
create function public.class_parent_status() returns table (student_id uuid, email text, state text)
language sql stable security definer set search_path = '' as $$
  select g.student_id, p.email, case when p.setup_complete then 'active'
      else coalesce((select i.status from public.parent_invitations i where i.school_id = p.school_id and i.email = p.email), 'invited') end
    from public.guardians g join public.profiles p on p.id = g.guardian_id
    join public.students s on s.id = g.student_id
    where s.school_id = public.my_school() and (public.my_role() = 'management'
      or (public.my_role() = 'teacher' and exists(select 1 from public.classes c where c.id = s.class_id and c.teacher_id = auth.uid())))
  union all
  select ps.student_id, i.email, i.status
    from public.parent_invitation_students ps join public.parent_invitations i on i.id = ps.invitation_id
    join public.students s on s.id = ps.student_id
    where s.school_id = public.my_school() and (public.my_role() = 'management'
      or (public.my_role() = 'teacher' and exists(select 1 from public.classes c where c.id = s.class_id and c.teacher_id = auth.uid())))
$$;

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
    'parent_status', (select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.class_parent_status() p)
  )
$$;

revoke execute on function public.queue_parent_invitation(uuid,text,text,uuid,uuid), public.claim_parent_invitation(uuid)
  from public, anon, authenticated;
grant execute on function public.queue_parent_invitation(uuid,text,text,uuid,uuid), public.claim_parent_invitation(uuid) to service_role;
revoke execute on function public.class_parent_status() from public, anon;
grant execute on function public.class_parent_status() to authenticated;
