-- Two-stage class schedules: a class period that is removed (conflict closed
-- automatically) and later added back must be detected and notified again.
--  * 'lifted': closed automatically because the class period or the booking
--    changed and the two no longer collide. Unlike 'kept' (an admin decided to
--    keep the booking), a lifted record does not stop a new detection.
--  * Only one OPEN record per booking + period is enforced; closed records
--    stay as history next to a newer open one.
alter table public.schedule_conflicts drop constraint if exists schedule_conflicts_status_check;
alter table public.schedule_conflicts
  add constraint schedule_conflicts_status_check
  check (status in ('open', 'moved', 'cancelled', 'kept', 'auto_cancelled', 'lifted'));

-- Records closed by the earlier add/drop cleanup were stored as 'kept'.
update public.schedule_conflicts
   set status = 'lifted'
 where status = 'kept'
   and resolution_note = '課表已調整（加退選），此上課時段已不存在，借用維持原狀';

alter table public.schedule_conflicts
  drop constraint if exists schedule_conflicts_booking_id_period_key;
create unique index if not exists schedule_conflicts_open_booking_period_key
  on public.schedule_conflicts (booking_id, period)
  where status = 'open';
