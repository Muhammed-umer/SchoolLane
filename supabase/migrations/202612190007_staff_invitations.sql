create table public.staff_invitations (
 id uuid primary key default gen_random_uuid(),
 school_id uuid not null references public.schools(id),
 email text not null,
 name text not null,
 role public.school_role not null check(role in ('teacher','driver','attendant')),
 requested_by uuid not null references public.profiles(id),
 status text not null default 'pending' check(status in ('pending','processing','sent','needs_review')),
 claim_id uuid,
 updated_at timestamptz not null default now(),
 unique(school_id,email)
);
alter table public.staff_invitations enable row level security;
revoke all on public.staff_invitations from anon,authenticated;
grant all on public.staff_invitations to service_role;

create function public.queue_staff_invitation(staff_name text,staff_email text,staff_role public.school_role)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; existing public.profiles;
begin
 if public.my_role() is distinct from 'management' then raise exception 'Management access is required'; end if;
 if staff_role not in ('teacher','driver','attendant') or staff_role is null
 or length(trim(staff_name)) not between 1 and 100 or length(staff_email) not between 3 and 254
 or staff_email <> lower(trim(staff_email)) then raise exception 'Invalid invitation'; end if;
 select * into existing from public.profiles where school_id=public.my_school() and email=staff_email;
 if found and (existing.role<>staff_role or existing.setup_complete or existing.disabled_at is not null) then
 raise exception 'This account already exists. Manage its access from the staff directory'; end if;
 insert into public.staff_invitations as job(school_id,email,name,role,requested_by)
 values(public.my_school(),staff_email,trim(staff_name),staff_role,auth.uid())
 on conflict(school_id,email) do update set name=excluded.name,role=excluded.role,
 requested_by=excluded.requested_by,status='pending',claim_id=null,updated_at=now()
 where job.status<>'processing' or job.updated_at<now()-interval '5 minutes'
 returning id into result;
 if result is null then raise exception 'This invitation is processing. Wait five minutes before retrying'; end if;
 return result;
end $$;

create function public.claim_staff_invitation(target_school uuid)
returns setof public.staff_invitations language sql security definer set search_path='' as $$
 with candidate as (
 select id from public.staff_invitations where school_id=target_school and status='pending'
 order by updated_at for update skip locked limit 1
 )
 update public.staff_invitations j set status='processing',claim_id=gen_random_uuid(),updated_at=now()
 from candidate where j.id=candidate.id returning j.*
$$;
revoke execute on function public.queue_staff_invitation(text,text,public.school_role) from public,anon;
grant execute on function public.queue_staff_invitation(text,text,public.school_role) to authenticated;
revoke execute on function public.claim_staff_invitation(uuid) from public,anon,authenticated;
grant execute on function public.claim_staff_invitation(uuid) to service_role;
