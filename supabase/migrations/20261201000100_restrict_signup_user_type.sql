-- F1: registration is limited to faculty and full-time staff.
-- Existing student accounts are kept as-is (enum value is not removed), but
-- new sign-ups / profile edits can no longer choose "student".

-- 1. Sign-up trigger: ignore a "student" user_type sent straight to the Auth API.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
  v_phone text;
  v_user_type text;
  v_department_id int;
  v_user_type_enum public.user_type_enum;
begin
  v_full_name := nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');
  v_phone := nullif(trim(coalesce(new.raw_user_meta_data->>'phone', '')), '');
  v_user_type := nullif(trim(coalesce(new.raw_user_meta_data->>'user_type', '')), '');
  v_department_id := null;

  if coalesce(trim(new.raw_user_meta_data->>'department_id'), '') <> '' then
    begin
      v_department_id := (new.raw_user_meta_data->>'department_id')::int;
    exception
      when others then
        v_department_id := null;
        raise warning 'Failed to convert department_id % to int: %',
          new.raw_user_meta_data->>'department_id', sqlerrm;
    end;
  end if;

  v_user_type_enum := case v_user_type
    when 'teacher' then 'teacher'::public.user_type_enum
    when 'staff' then 'staff'::public.user_type_enum
    when 'assistant' then 'assistant'::public.user_type_enum
    else null  -- 'student' and anything else are no longer accepted
  end;

  begin
    insert into public.profiles (
      id, full_name, role, user_type, supervisor_name, phone, department_id, updated_at
    )
    values (
      new.id, v_full_name, 'user', v_user_type_enum, null, v_phone, v_department_id, now()
    )
    on conflict (id) do update set
      full_name = coalesce(excluded.full_name, profiles.full_name),
      user_type = coalesce(excluded.user_type, profiles.user_type),
      phone = coalesce(excluded.phone, profiles.phone),
      department_id = coalesce(excluded.department_id, profiles.department_id),
      updated_at = now();
  exception
    when others then
      raise warning 'Failed to create/update profile for user %: % (SQLSTATE: %)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
$$;

-- 2. Profile edits: end users can't switch themselves to "student".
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
     or new.is_approved is distinct from old.is_approved then
    raise exception 'Forbidden: cannot modify protected profile fields'
      using errcode = '42501';
  end if;

  if new.user_type = 'student' and old.user_type is distinct from new.user_type then
    raise exception '學生身分已停止開放' using errcode = '42501';
  end if;

  return new;
end;
$$;
