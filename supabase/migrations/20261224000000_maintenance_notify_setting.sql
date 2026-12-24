-- Per-person setting: who receives the "new maintenance request" email.
-- Off by default; only administrators can change it.
alter table public.profiles
  add column if not exists notify_maintenance boolean not null default false;

comment on column public.profiles.notify_maintenance is
  'Receives an email for every new maintenance request. Changed by administrators only.';

-- Those emails contain reporter details, so users must not be able to turn the
-- setting on for themselves. Same function as before plus notify_maintenance.
create or replace function private.protect_profile_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') or private.is_admin() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.role is distinct from old.role
     or new.is_approved is distinct from old.is_approved
     or new.notify_maintenance is distinct from old.notify_maintenance then
    raise exception 'Forbidden: cannot modify protected profile fields'
      using errcode = '42501';
  end if;

  if new.user_type = 'student' and old.user_type is distinct from new.user_type then
    raise exception '學生身分已停止開放' using errcode = '42501';
  end if;

  return new;
end;
$$;
