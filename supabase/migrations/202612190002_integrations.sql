create function public.register_push_subscription(target_user uuid, target_endpoint text, target_subscription jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(target_endpoint,0));
  delete from public.push_subscriptions where endpoint = target_endpoint and user_id <> target_user;
  insert into public.push_subscriptions(endpoint,user_id,subscription) values(target_endpoint,target_user,target_subscription)
    on conflict(endpoint) do update set subscription = excluded.subscription;
end $$;
revoke execute on function public.register_push_subscription(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.register_push_subscription(uuid,text,jsonb) to service_role;

-- An attendant observes stops. GPS positions are vehicle telemetry and do not confirm student exits.
create function public.advance_stop(target_trip uuid, observed_stop uuid) returns void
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
  update public.trips set next_stop_id = next_stop, eta_minutes = null where id = run.id;
end $$;
revoke execute on function public.advance_stop(uuid,uuid) from public,anon;
grant execute on function public.advance_stop(uuid,uuid) to authenticated;

create function public.guard_class_teacher() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.teacher_id is not null and not exists(select 1 from public.profiles p where p.id = new.teacher_id and p.school_id = new.school_id and p.role = 'teacher') then
    raise exception 'Select a class teacher from this school';
  end if;
  return new;
end $$;
create trigger class_teacher_role before insert or update of teacher_id on public.classes for each row execute function public.guard_class_teacher();
revoke execute on function public.guard_class_teacher() from public,anon,authenticated;
