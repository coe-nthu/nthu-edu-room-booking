-- F7 (需求 7): class schedules (rooms.unavailable_periods) registered after
-- bookings already exist. Each affected booking gets one conflict record so
-- the booker is notified once and admins can track how it was resolved.
create table if not exists public.schedule_conflicts (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  period jsonb not null,                  -- the class period that collides: {day,start,end}
  status text not null default 'open'
    check (status in ('open', 'moved', 'cancelled', 'kept')),
  notified_at timestamptz,
  notify_error text,
  resolution_note text,
  resolved_room_id uuid references public.rooms(id) on delete set null,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (booking_id, period)
);

create index if not exists idx_schedule_conflicts_status
  on public.schedule_conflicts (status, created_at desc);
create index if not exists idx_schedule_conflicts_room
  on public.schedule_conflicts (room_id);

alter table public.schedule_conflicts enable row level security;

drop policy if exists "Admins can view schedule conflicts" on public.schedule_conflicts;
create policy "Admins can view schedule conflicts"
  on public.schedule_conflicts for select
  to authenticated
  using (private.is_admin());

revoke all on public.schedule_conflicts from anon;
grant select on public.schedule_conflicts to authenticated;
grant all on public.schedule_conflicts to service_role;
