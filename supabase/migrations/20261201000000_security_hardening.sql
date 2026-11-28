-- S2: Security hardening (RLS-01/02/03/04/06/07, MR-01, DB-05)
-- All writes to bookings / booking_approval_steps now go through the Next.js
-- server (validated, then written with the service role). See IMPLEMENTATION_PLAN.md.

-- ---------------------------------------------------------------------------
-- 0. Pre-flight: refuse to continue if approved bookings already overlap.
--    (Whole migration rolls back and lists the offending ids.)
-- ---------------------------------------------------------------------------
do $$
declare
  v_pairs text;
begin
  select string_agg(a.id || ' <-> ' || b.id, E'\n')
    into v_pairs
  from public.bookings a
  join public.bookings b
    on a.room_id = b.room_id
   and a.id < b.id
   and a.status = 'approved' and b.status = 'approved'
   and tstzrange(a.start_time, a.end_time, '[)') && tstzrange(b.start_time, b.end_time, '[)');

  if v_pairs is not null then
    raise exception E'Overlapping approved bookings exist; resolve them before applying this migration:\n%', v_pairs;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. profiles: protect privileged columns, stop public reads
-- ---------------------------------------------------------------------------
create or replace function private.protect_profile_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Only end-user roles are restricted; service_role / postgres (migrations,
  -- dashboard, server-side admin actions) and admins may change anything.
  if current_user not in ('authenticated', 'anon') or private.is_admin() then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.role is distinct from old.role
     or new.is_approved is distinct from old.is_approved then
    raise exception 'Forbidden: cannot modify protected profile fields'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_columns on public.profiles;
create trigger protect_profile_columns
  before update on public.profiles
  for each row execute function private.protect_profile_columns();

drop policy if exists "Public profiles are viewable by everyone." on public.profiles;
drop policy if exists "Users can insert their own profile." on public.profiles;
drop policy if exists "Users can update own profile." on public.profiles;
drop policy if exists "Users can view own profile or admins all" on public.profiles;

create policy "Users can view own profile or admins all" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or private.is_admin());

create policy "Users can update own profile." on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. bookings: no direct writes from end users; no public reads
-- ---------------------------------------------------------------------------
drop policy if exists "Users can insert their own bookings." on public.bookings;
drop policy if exists "Users can update their own pending bookings (e.g. cancel)." on public.bookings;
drop policy if exists "Everyone can view approved bookings (for timetable)." on public.bookings;

-- Admin policies now use the shared helper (also avoids profiles RLS recursion).
drop policy if exists "Admins can view all bookings." on public.bookings;
drop policy if exists "Admins can update all bookings." on public.bookings;
create policy "Admins can view all bookings." on public.bookings
  for select to authenticated using (private.is_admin());

-- ---------------------------------------------------------------------------
-- 3. booking_approval_steps: read-only for end users
-- ---------------------------------------------------------------------------
drop policy if exists approval_steps_insert on public.booking_approval_steps;
drop policy if exists approval_steps_update on public.booking_approval_steps;

-- ---------------------------------------------------------------------------
-- 4. maintenance_requests: no anonymous reads of the raw table (email/phone),
--    and users can only file requests as themselves.
--    The public records page reads explicit safe columns server-side.
-- ---------------------------------------------------------------------------
drop policy if exists "Anyone can view visible maintenance requests" on public.maintenance_requests;
drop policy if exists "Users can create maintenance requests" on public.maintenance_requests;
create policy "Users can create maintenance requests" on public.maintenance_requests
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 5. DB-05: no two approved bookings may overlap in the same room.
-- ---------------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;

alter table public.bookings drop constraint if exists bookings_no_overlap_approved;
alter table public.bookings
  add constraint bookings_no_overlap_approved
  exclude using gist (
    room_id with =,
    tstzrange(start_time, end_time, '[)') with &&
  )
  where (status = 'approved');

-- ---------------------------------------------------------------------------
-- 6. Statistics views: admin-only (read via service role after an admin
--    check) and weekday computed in Taiwan time.
-- ---------------------------------------------------------------------------

create or replace view public.room_booking_statistics
with (security_invoker = true)
as
with approved_bookings as (
  select
    id,
    room_id,
    start_time
  from bookings
  where status = 'approved'
),
room_totals as (
  select
    room_id,
    count(*)::integer as total_booking_count,
    count(*) filter (where start_time >= now() - interval '30 days')::integer as bookings_last_30_days,
    count(*) filter (where start_time >= now() - interval '90 days')::integer as bookings_last_90_days,
    min(start_time) as first_booked_at,
    max(start_time) as last_booked_at
  from approved_bookings
  group by room_id
),
weekday_counts as (
  select
    room_id,
    extract(dow from start_time at time zone 'Asia/Taipei')::integer as weekday,
    count(*)::integer as booking_count,
    row_number() over (
      partition by room_id
      order by count(*) desc, extract(dow from start_time at time zone 'Asia/Taipei')::integer
    ) as weekday_rank
  from approved_bookings
  group by room_id, extract(dow from start_time at time zone 'Asia/Taipei')::integer
)
select
  rooms.id as room_id,
  rooms.name as room_name,
  rooms.room_code,
  rooms.floor,
  rooms.room_type,
  rooms.is_active,
  coalesce(room_totals.total_booking_count, 0) as total_booking_count,
  coalesce(room_totals.bookings_last_30_days, 0) as bookings_last_30_days,
  coalesce(room_totals.bookings_last_90_days, 0) as bookings_last_90_days,
  case
    when room_totals.total_booking_count is null then 0::numeric
    else round(
      room_totals.total_booking_count::numeric /
      greatest(
        1,
        ceil(
          greatest(
            1,
            (room_totals.last_booked_at::date - room_totals.first_booked_at::date)
          )::numeric / 30
        )::integer
      ),
      2
    )
  end as average_bookings_per_month,
  room_totals.first_booked_at,
  room_totals.last_booked_at,
  case weekday_counts.weekday
    when 0 then '週日'
    when 1 then '週一'
    when 2 then '週二'
    when 3 then '週三'
    when 4 then '週四'
    when 5 then '週五'
    when 6 then '週六'
    else null
  end as most_booked_weekday,
  coalesce(weekday_counts.booking_count, 0) as most_booked_weekday_count
from rooms
left join room_totals on room_totals.room_id = rooms.id
left join weekday_counts
  on weekday_counts.room_id = rooms.id
  and weekday_counts.weekday_rank = 1;


create or replace view public.room_booking_statistics_by_department
with (security_invoker = true)
as
with approved_bookings as (
  select
    b.room_id,
    b.start_time,
    p.department_id,
    coalesce(d.name, '未設定單位') as department_name
  from bookings b
  left join profiles p on p.id = b.user_id
  left join departments d on d.id = p.department_id
  where b.status = 'approved'
),
department_room_totals as (
  select
    room_id,
    department_id,
    department_name,
    count(*)::integer as total_booking_count,
    count(*) filter (
      where start_time >= now() - interval '30 days'
    )::integer as bookings_last_30_days,
    count(*) filter (
      where start_time >= now() - interval '90 days'
    )::integer as bookings_last_90_days,
    min(start_time) as first_booked_at,
    max(start_time) as last_booked_at
  from approved_bookings
  group by room_id, department_id, department_name
),
weekday_counts as (
  select
    room_id,
    department_id,
    department_name,
    extract(dow from start_time at time zone 'Asia/Taipei')::integer as weekday,
    count(*)::integer as booking_count,
    row_number() over (
      partition by room_id, department_id
      order by count(*) desc, extract(dow from start_time at time zone 'Asia/Taipei')::integer
    ) as weekday_rank
  from approved_bookings
  group by
    room_id,
    department_id,
    department_name,
    extract(dow from start_time at time zone 'Asia/Taipei')::integer
)
select
  rooms.id as room_id,
  rooms.name as room_name,
  rooms.room_code,
  rooms.floor,
  rooms.room_type,
  rooms.is_active,
  department_room_totals.department_id,
  department_room_totals.department_name,
  department_room_totals.total_booking_count,
  department_room_totals.bookings_last_30_days,
  department_room_totals.bookings_last_90_days,
  round(
    department_room_totals.total_booking_count::numeric /
    greatest(
      1,
      ceil(
        greatest(
          1,
          (
            department_room_totals.last_booked_at::date -
            department_room_totals.first_booked_at::date
          )
        )::numeric / 30
      )::integer
    ),
    2
  ) as average_bookings_per_month,
  department_room_totals.first_booked_at,
  department_room_totals.last_booked_at,
  case weekday_counts.weekday
    when 0 then '週日'
    when 1 then '週一'
    when 2 then '週二'
    when 3 then '週三'
    when 4 then '週四'
    when 5 then '週五'
    when 6 then '週六'
    else null
  end as most_booked_weekday,
  coalesce(weekday_counts.booking_count, 0) as most_booked_weekday_count
from department_room_totals
join rooms on rooms.id = department_room_totals.room_id
left join weekday_counts
  on weekday_counts.room_id = department_room_totals.room_id
  and weekday_counts.department_id is not distinct from department_room_totals.department_id
  and weekday_counts.weekday_rank = 1;



revoke all on public.room_booking_statistics from anon, authenticated;
revoke all on public.room_booking_statistics_by_department from anon, authenticated;
grant select on public.room_booking_statistics to service_role;
grant select on public.room_booking_statistics_by_department to service_role;
