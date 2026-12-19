-- The chat assignment trigger used one if/elsif chain that mixed the table check
-- with a column check. Saving a class without changing its teacher (re-assigning
-- the same teacher, or renaming the class) fell through to the students branch
-- and failed with: record "new" has no field "class_id".
-- Each table now has its own branch, so only that table's columns are read.
create or replace function public.refresh_chat_assignment() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trips' then
    if new.vehicle_id is distinct from old.vehicle_id or new.driver_id is distinct from old.driver_id or new.attendant_id is distinct from old.attendant_id then
      new.chat_assigned_at := now();
    end if;
  elsif tg_table_name = 'classes' then
    if new.teacher_id is distinct from old.teacher_id then
      new.chat_started_at := now();
    end if;
  elsif tg_table_name = 'students' then
    if new.class_id is distinct from old.class_id then
      new.chat_joined_at := now();
    end if;
  end if;
  return new;
end $$;
