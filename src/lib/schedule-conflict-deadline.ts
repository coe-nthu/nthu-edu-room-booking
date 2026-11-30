/**
 * 課表衝突的處理期限與提醒時機（台灣時間）。
 *
 * 規則（老師 2026-11-30）：上課課表優先。借用人須在「借用日前一天 23:59」前
 * 自行改借或取消；逾期未處理，系統於借用當日清晨自動取消該筆借用。
 * 通知：衝突登記當下 → 借用前一週 → 借用前一天（最後提醒）→ 借用當天（自動取消通知）。
 */

const TZ = "Asia/Taipei";
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** "YYYY-MM-DD" of the instant in Taiwan. */
export function taipeiDateKey(value: Date | string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

/** Whole calendar days (Taiwan) from `now` until the booking day; 0 = today. */
export function daysUntilBooking(bookingStart: Date | string, now: Date) {
  const day = (key: string) => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10));
  return Math.round((day(taipeiDateKey(bookingStart)) - day(taipeiDateKey(now))) / 86_400_000);
}

/** Last moment to act: 23:59:59 Taiwan time on the day before the booking. */
export function conflictDeadline(bookingStart: Date | string) {
  const key = taipeiDateKey(bookingStart);
  // Midnight Taiwan (UTC+8, no DST) of the booking day, minus one second.
  return new Date(Date.parse(`${key}T00:00:00+08:00`) - 1000);
}

/** e.g. "12/14（日）23:59". */
export function formatConflictDeadline(bookingStart: Date | string) {
  const deadline = conflictDeadline(bookingStart);
  const key = taipeiDateKey(deadline);
  const weekday = WEEKDAYS[new Date(`${key}T12:00:00+08:00`).getUTCDay()];
  return `${+key.slice(5, 7)}/${+key.slice(8, 10)}（${weekday}）23:59`;
}

export type ConflictReminderState = {
  created_at: string;
  reminder_week_at: string | null;
  reminder_day_at: string | null;
  booking_start: string;
};

export type ConflictReminderAction = "week" | "day" | "auto_cancel" | null;

/**
 * What the daily job should do for one open conflict today.
 * - booking day reached (or passed) → auto-cancel (class has priority)
 * - day before → final reminder (once)
 * - 2–7 days before → one-week reminder (once; skipped if the conflict was
 *   only registered today, because the first notice just went out)
 */
export function planConflictReminder(
  conflict: ConflictReminderState,
  now: Date,
): ConflictReminderAction {
  const days = daysUntilBooking(conflict.booking_start, now);
  if (days <= 0) return "auto_cancel";
  if (days === 1) return conflict.reminder_day_at ? null : "day";
  if (days <= 7) {
    if (conflict.reminder_week_at || conflict.reminder_day_at) return null;
    if (taipeiDateKey(conflict.created_at) === taipeiDateKey(now)) return null;
    return "week";
  }
  return null;
}

export const CONFLICT_DISCLAIMER =
  "依本院空間借用規定，上課課表優先於一般借用。請於處理期限（借用日前一天 23:59）前，" +
  "至系統「我的課表衝突」頁面自行改借其他空間或取消借用；逾期未處理者，系統將於借用當日自動取消該筆借用，" +
  "不另行協調。本系統已透過 email（衝突當下、借用前一週、前一天）及登入時的提醒視窗通知，" +
  "因未閱讀通知所生之影響，由借用人自行負責。";
