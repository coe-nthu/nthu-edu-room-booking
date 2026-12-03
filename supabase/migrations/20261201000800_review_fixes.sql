-- Fixes from the follow-up security review.

-- ---------------------------------------------------------------------------
-- #1 search_admin_bookings is SECURITY DEFINER and was executable by anon /
--    authenticated (Supabase grants EXECUTE on new functions to both roles;
--    the original migration only revoked PUBLIC). It bypasses all RLS and
--    returns every booking with purpose and booker details.
--    The app calls it with the service role only.
-- ---------------------------------------------------------------------------
revoke all on function public.search_admin_bookings(text, text, boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function public.search_admin_bookings(text, text, boolean, integer, integer)
  to service_role;

-- Trigger function: never meant to be called directly.
revoke all on function private.set_booking_department() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- #3 Maintenance reports and attachments are written only by the server
--    (validated, bot-checked, rate-limited), never directly by clients.
-- ---------------------------------------------------------------------------
drop policy if exists "Users can create maintenance requests" on public.maintenance_requests;
drop policy if exists "Authenticated users can upload maintenance files" on storage.objects;

-- ---------------------------------------------------------------------------
-- Approver assignments: only the approver themself (sidebar) and admins need
-- to read them; they were public to anonymous visitors.
-- ---------------------------------------------------------------------------
drop policy if exists room_approvers_select on public.room_approvers;
create policy room_approvers_select on public.room_approvers
  for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin());

-- ---------------------------------------------------------------------------
-- Defense in depth on table privileges (RLS already blocks these, but
-- TRUNCATE is not subject to RLS and Supabase grants ALL by default).
-- ---------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    -- Visitors never write directly; nobody truncates through the API.
    execute format('revoke insert, update, delete, truncate on public.%I from anon', t.relname);
    execute format('revoke truncate on public.%I from authenticated', t.relname);
  end loop;
end $$;

-- Tables that only the server (service role) writes to.
revoke insert, update, delete on
  public.bookings,
  public.booking_approval_steps,
  public.announcements,
  public.maintenance_notifications,
  public.schedule_conflicts,
  public.room_approvers,
  public.departments,
  public.audit_logs
from authenticated;

revoke insert on public.maintenance_requests from authenticated;
revoke insert on public.profiles from authenticated;
