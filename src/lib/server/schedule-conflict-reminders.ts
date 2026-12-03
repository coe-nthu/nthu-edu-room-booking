import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import { sendMail } from "@/lib/server/mailer";
import { clip, renderMail } from "@/lib/server/mail-templates";
import {
  cancelConflictBooking,
  formatPeriod,
  formatSlot,
  getUserEmail,
  LIFTED_STALE_NOTE,
  liftStaleConflicts,
  type ConflictBooking,
} from "@/lib/server/schedule-conflicts";
import type { UnavailablePeriod } from "@/lib/booking-validation";
import {
  CONFLICT_DISCLAIMER,
  formatConflictDeadline,
  planConflictReminder,
} from "@/lib/schedule-conflict-deadline";

type ServiceClient = ReturnType<typeof createServiceClient>;

const MY_CONFLICTS_PATH = "/dashboard/my-conflicts";
export const AUTO_CANCEL_REASON = "上課課表優先：借用人逾期未處理課表衝突，系統於借用當日自動取消";

type Entry = {
  booking: ConflictBooking;
  roomName: string;
  periods: UnavailablePeriod[];
  /** The conflict rows handled in this run (errors are written back to these only). */
  rowIds: string[];
  /** The booker got the conflict notice or a reminder before. */
  notifiedBefore: boolean;
};

export type ReminderSummary = {
  /** No semester is configured: nothing can be verified, so the job did nothing. */
  skippedNoSemester?: true;
  /** Open conflicts closed because the booking or class schedule changed. */
  lifted: number;
  week: number;
  day: number;
  autoCancelled: number;
  closedAlreadyCancelled: number;
  mailFailed: number;
};

function one<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Daily job (06:00 Taiwan): remind bookers one week and one day before, and
 * on the booking day cancel what is still unresolved (classes have priority).
 * Each step claims its rows first, so a duplicate run sends nothing twice.
 * Every open conflict is checked against the current booking and class
 * schedule first; one that no longer holds is closed, never reminded or
 * cancelled.
 */
export async function runScheduleConflictReminders(
  now: Date = new Date(),
  client: ServiceClient = createServiceClient(),
): Promise<ReminderSummary> {
  const summary: ReminderSummary = { lifted: 0, week: 0, day: 0, autoCancelled: 0, closedAlreadyCancelled: 0, mailFailed: 0 };

  // Class schedules only apply inside a semester. With no semester configured
  // (e.g. settings cleared by mistake) no conflict can be verified: do not
  // remind or cancel anything.
  const { count: semesterCount, error: semesterError } = await client
    .from("semester_settings")
    .select("id", { count: "exact", head: true });
  if (semesterError) throw new Error(semesterError.message);
  if (!semesterCount) {
    console.warn("schedule-conflict reminders skipped: no semester settings");
    return { ...summary, skippedNoSemester: true };
  }

  // Booking edited/moved, class removed, or out of semester → no longer a conflict.
  // If this check fails the job stops here rather than act on stale records.
  summary.lifted = (await liftStaleConflicts(client, { note: LIFTED_STALE_NOTE, resolvedBy: null, now })).lifted;

  const { data, error } = await client
    .from("schedule_conflicts")
    .select(
      `id, booking_id, period, created_at, notified_at, reminder_week_at, reminder_day_at,
       room:rooms!schedule_conflicts_room_id_fkey (name, room_code),
       booking:bookings (id, user_id, room_id, start_time, end_time, status, purpose, recurrence_group_id)`,
    )
    .eq("status", "open");
  if (error) throw new Error(error.message);

  // One decision per booking (a booking may collide with several periods).
  const byBooking = new Map<string, { rows: typeof data; entry: Entry }>();
  for (const row of data ?? []) {
    const booking = one(row.booking as never) as ConflictBooking | null;
    if (!booking) continue;
    const room = one(row.room as never) as { name: string; room_code: string | null } | null;
    const group = byBooking.get(booking.id) ?? {
      rows: [],
      entry: {
        booking,
        roomName: room ? (room.room_code ? `${room.name}（${room.room_code}）` : room.name) : "",
        periods: [],
        rowIds: [],
        notifiedBefore: false,
      },
    };
    group.rows.push(row);
    group.entry.periods.push(row.period as UnavailablePeriod);
    group.entry.rowIds.push(row.id);
    if (row.notified_at || row.reminder_week_at || row.reminder_day_at) group.entry.notifiedBefore = true;
    byBooking.set(booking.id, group);
  }

  const mails = { week: new Map<string, Entry[]>(), day: new Map<string, Entry[]>(), cancelled: new Map<string, Entry[]>() };
  const add = (map: Map<string, Entry[]>, entry: Entry) =>
    map.set(entry.booking.user_id, [...(map.get(entry.booking.user_id) ?? []), entry]);

  for (const [bookingId, { rows, entry }] of byBooking) {
    const { booking } = entry;

    // Cancelled elsewhere (my bookings / approvals) → nothing left to resolve.
    if (!["pending", "approved"].includes(booking.status)) {
      const { data: closed } = await client
        .from("schedule_conflicts")
        .update({ status: "cancelled", resolution_note: "借用已另行取消", resolved_at: now.toISOString() })
        .eq("booking_id", bookingId)
        .eq("status", "open")
        .select("id");
      if (closed?.length) summary.closedAlreadyCancelled += 1;
      continue;
    }
    // Already over (e.g. the schedule was registered on the booking day) → leave for admins.
    if (new Date(booking.end_time).getTime() <= now.getTime()) continue;

    const action = planConflictReminder(
      {
        booking_start: booking.start_time,
        created_at: rows.map((r) => r.created_at).sort()[0],
        reminder_week_at: rows.find((r) => r.reminder_week_at)?.reminder_week_at ?? null,
        reminder_day_at: rows.find((r) => r.reminder_day_at)?.reminder_day_at ?? null,
      },
      now,
    );

    if (action === "auto_cancel") {
      // Claim: close the conflict first so a parallel run cannot act twice.
      const { data: claimed } = await client
        .from("schedule_conflicts")
        .update({
          status: "auto_cancelled",
          resolution_note: "逾期未處理，系統依「上課課表優先」自動取消",
          resolved_by: null,
          resolved_at: now.toISOString(),
        })
        .eq("booking_id", bookingId)
        .eq("status", "open")
        .select("id");
      if (!claimed?.length) continue;
      const result = await cancelConflictBooking(client, booking, {
        status: "cancelled",
        reason: AUTO_CANCEL_REASON,
        stepComment: "上課課表衝突逾期未處理，系統自動取消",
      });
      if (result.ok) {
        summary.autoCancelled += 1;
        add(mails.cancelled, entry);
      }
    } else if (action === "week" || action === "day") {
      const column = action === "week" ? "reminder_week_at" : "reminder_day_at";
      const { data: claimed } = await client
        .from("schedule_conflicts")
        .update({ [column]: now.toISOString() })
        .eq("booking_id", bookingId)
        .eq("status", "open")
        .is(column, null)
        .select("id");
      if (!claimed?.length) continue;
      summary[action] += 1;
      add(mails[action], entry);
    }
  }

  const rowsOf = (list: Entry[], withDeadline: boolean) =>
    list.map(({ booking, roomName, periods }) => ({
      label: formatSlot(booking.start_time, booking.end_time),
      value: `${roomName}；${clip(booking.purpose, 60) || "（未填事由）"}；與 ${periods.map(formatPeriod).join("、")} 上課重疊${
        withDeadline ? `；處理期限 ${formatConflictDeadline(booking.start_time)}` : ""
      }`,
    }));

  const send = async (userId: string, list: Entry[], kind: "week" | "day" | "cancelled") => {
    const email = await getUserEmail(client, userId);
    const rowIds = list.flatMap((e) => e.rowIds);
    const fail = async (message: string) => {
      summary.mailFailed += list.length;
      await client.from("schedule_conflicts").update({ notify_error: message.slice(0, 500) }).in("id", rowIds);
    };
    if (!email) return fail("找不到借用人 email");

    const content =
      kind === "cancelled"
        ? {
            subject: `【空間借用已取消】上課課表衝突逾期未處理（${list.length} 筆）`,
            heading: "空間借用已依規定自動取消",
            paragraphs: [
              list.every((e) => e.notifiedBefore)
                ? "以下借用的時段，原空間已排定上課。系統先前已通知您於期限前改借或取消，因逾期未處理，已依「上課課表優先」規定自動取消。"
                : "以下借用的時段，原空間已排定上課，且至借用當日仍未改借或取消，已依「上課課表優先」規定自動取消。",
              "如仍需借用，請重新至系統借用其他空間。",
            ],
            withDeadline: false,
            action: { label: "查看我的預約", path: "/dashboard/my-bookings" },
          }
        : {
            subject:
              kind === "day"
                ? `【最後提醒】今天 23:59 前請處理課表衝突（${list.length} 筆）`
                : `【提醒】您有 ${list.length} 筆借用與上課課表衝突尚未處理`,
            heading: kind === "day" ? "最後提醒：課表衝突今天截止" : "提醒：課表衝突尚未處理",
            paragraphs: [
              "以下借用的時段，原空間已排定上課，您的借用必須讓出。",
              "請登入系統，到「我的課表衝突」頁面改借同時段的其他空間（改借後需重新審核），或取消借用。",
              kind === "day"
                ? "今天 23:59 為處理期限，逾期未處理者，系統將於明天（借用當日）自動取消該筆借用。"
                : "逾期未處理者，系統將於借用當日自動取消該筆借用。",
            ],
            withDeadline: true,
            action: { label: "前往處理課表衝突", path: MY_CONFLICTS_PATH },
          };

    const { html, text } = renderMail({
      heading: content.heading,
      greeting: "您好：",
      paragraphs: content.paragraphs,
      rows: rowsOf(list, content.withDeadline),
      note: { label: "注意事項", value: CONFLICT_DISCLAIMER },
      action: content.action,
    });
    const result = await sendMail({
      to: email,
      subject: content.subject,
      html,
      text,
      tag: `schedule.${kind === "cancelled" ? "auto_cancelled" : `reminder_${kind}`}`,
    });
    if (!result.ok) return fail(result.error);
  };

  for (const kind of ["week", "day", "cancelled"] as const) {
    for (const [userId, list] of mails[kind]) {
      try {
        await send(userId, list, kind);
      } catch (err) {
        console.error("Schedule conflict reminder failed:", err);
        summary.mailFailed += list.length;
      }
    }
  }

  return summary;
}
