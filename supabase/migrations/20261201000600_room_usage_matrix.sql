-- F6 (需求「借用統計要分各單位 × 空間」)
-- 1. Snapshot the booker's department on each booking so statistics follow
--    the unit at booking time, not whatever unit the person belongs to later.
alter table public.bookings
  add column if not exists department_id integer references public.departments(id) on delete set null;

create or replace function private.set_booking_department()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.department_id is null then
    select p.department_id into new.department_id
    from public.profiles p
    where p.id = new.user_id;
  end if;
  return new;
end;
$$;

drop trigger if exists set_booking_department on public.bookings;
create trigger set_booking_department
  before insert on public.bookings
  for each row execute function private.set_booking_department();

-- Existing bookings: best available value is the booker's current unit.
update public.bookings b
set department_id = p.department_id
from public.profiles p
where p.id = b.user_id
  and b.department_id is null
  and p.department_id is not null;

create index if not exists idx_bookings_status_start_department
  on public.bookings (status, start_time, department_id);

-- 2. Department x room usage for a time range (approved bookings only).
create or replace function public.admin_room_usage_matrix(
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  department_id integer,
  department_name text,
  room_id uuid,
  room_name text,
  room_code text,
  booking_count integer,
  total_hours numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    d.id as department_id,
    coalesce(d.name, '未設定單位') as department_name,
    r.id as room_id,
    r.name as room_name,
    r.room_code,
    count(*)::integer as booking_count,
    round(sum(extract(epoch from (b.end_time - b.start_time)) / 3600.0)::numeric, 1) as total_hours
  from public.bookings b
  join public.rooms r on r.id = b.room_id
  left join public.departments d on d.id = b.department_id
  where b.status = 'approved'
    and b.start_time >= p_from
    and b.start_time < p_to
  group by d.id, d.name, r.id, r.name, r.room_code
$$;

revoke all on function public.admin_room_usage_matrix(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_room_usage_matrix(timestamptz, timestamptz) to service_role;
