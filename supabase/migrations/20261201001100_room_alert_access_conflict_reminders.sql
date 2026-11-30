-- 第 4 輪（老師 2026-11-30 意見）
-- 1. 空間「強力提醒」：有設定時，借用頁以置中彈窗顯示，2 秒後才能關閉。
-- 2. 空間「進入方式」：鑰匙／門禁系統／其他（可複選，預設鑰匙）。
-- 3. 課表衝突：借用人自行改借、期限前提醒（一週前、前一天）、逾期由系統自動讓出。

alter table public.rooms
  add column if not exists alert_message text,
  add column if not exists access_methods text[] not null default array['key']::text[],
  add column if not exists access_other text;

alter table public.rooms drop constraint if exists rooms_alert_message_length;
alter table public.rooms
  add constraint rooms_alert_message_length
  check (alert_message is null or char_length(alert_message) <= 500);

alter table public.rooms drop constraint if exists rooms_access_methods_valid;
alter table public.rooms
  add constraint rooms_access_methods_valid
  check (
    cardinality(access_methods) >= 1
    and access_methods <@ array['key', 'access_control', 'other']::text[]
  );

alter table public.rooms drop constraint if exists rooms_access_other_length;
alter table public.rooms
  add constraint rooms_access_other_length
  check (access_other is null or char_length(access_other) <= 100);

alter table public.schedule_conflicts
  add column if not exists reminder_week_at timestamptz,
  add column if not exists reminder_day_at timestamptz;

-- 'auto_cancelled': 借用人在期限前未處理，系統於借用當日依「排課優先」自動取消。
alter table public.schedule_conflicts drop constraint if exists schedule_conflicts_status_check;
alter table public.schedule_conflicts
  add constraint schedule_conflicts_status_check
  check (status in ('open', 'moved', 'cancelled', 'kept', 'auto_cancelled'));

-- The daily reminder job scans open conflicts.
create index if not exists idx_schedule_conflicts_open_booking
  on public.schedule_conflicts (booking_id) where status = 'open';
