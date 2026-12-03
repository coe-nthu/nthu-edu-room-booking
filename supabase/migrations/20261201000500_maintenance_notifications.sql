-- F5 (需求 8): email the reporter at every stage of a maintenance request,
-- and let admins see which notifications went out.
-- The unique key makes each (request, event, recipient) mail go out once,
-- even if an admin saves the same status twice.
create table if not exists public.maintenance_notifications (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.maintenance_requests(id) on delete cascade,
  event text not null,           -- created | status:processing | status:completed | ...
  recipient_kind text not null check (recipient_kind in ('reporter', 'admin')),
  recipient text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'skipped')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id, event, recipient)
);

create index if not exists idx_maintenance_notifications_request
  on public.maintenance_notifications (request_id, created_at);

alter table public.maintenance_notifications enable row level security;

drop policy if exists "Admins can view maintenance notifications" on public.maintenance_notifications;
create policy "Admins can view maintenance notifications"
  on public.maintenance_notifications for select
  to authenticated
  using (private.is_admin());

revoke all on public.maintenance_notifications from anon;
grant select on public.maintenance_notifications to authenticated;
grant all on public.maintenance_notifications to service_role;
