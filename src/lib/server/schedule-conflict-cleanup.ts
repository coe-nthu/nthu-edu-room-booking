import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import { sendMail } from "@/lib/server/mailer";
import { clip, renderMail } from "@/lib/server/mail-templates";
import {
  periodOverlapsBooking,
  toUnavailablePeriods,
  type UnavailablePeriod,
} from "@/lib/booking-validation";
import {
  formatPeriod,
  formatSlot,
  getUserEmail,
  normalizePeriod,
} from "@/lib/server/schedule-conflicts";

type ServiceClient = ReturnType<typeof createServiceClient>;

export const OBSOLETE_CONFLICT_NOTE = "課表已調整（加退選），此上課時段已不存在，借用維持原狀";

const periodKey = (period: UnavailablePeriod) => JSON.stringify(normalizePeriod(period));

/**
 * Called after a room's class schedule is saved. Open conflicts whose class
 * period is no longer in the schedule (e.g. a course dropped or moved after
 * add/drop) are closed as "kept", so the booker is no longer reminded or
 * auto-cancelled. Bookers who had been notified and whose booking no longer
 * touches any class get one "conflict lifted" email.
 */
export async function closeObsoleteScheduleConflicts(
  client: ServiceClient,
  roomId: string,
  periodsInput: unknown,
  resolvedBy: string | null,
): Promise<{ closed: number; notified: number }> {
  const periods = toUnavailablePeriods(periodsInput).map(normalizePeriod);
  const current = new Set(periods.map(periodKey));

  const { data: open, error } = await client
    .from("schedule_conflicts")
    .select("id, booking_id, period, notified_at")
    .eq("room_id", roomId)
    .eq("status", "open");
  if (error) throw new Error(error.message);

  const obsolete = (open ?? []).filter((row) => !current.has(periodKey(row.period as UnavailablePeriod)));
  if (obsolete.length === 0) return { closed: 0, notified: 0 };

  const { data: closedRows, error: closeError } = await client
    .from("schedule_conflicts")
    .update({
      status: "kept",
      resolution_note: OBSOLETE_CONFLICT_NOTE,
      resolved_by: resolvedBy,
      resolved_at: new Date().toISOString(),
    })
    .in("id", obsolete.map((row) => row.id))
    .eq("status", "open")
    .select("id, booking_id");
  if (closeError) throw new Error(closeError.message);
  const closed = closedRows ?? [];
  if (closed.length === 0) return { closed: 0, notified: 0 };

  // Who should hear that the conflict is gone: the booking was notified before,
  // has no other open conflict, still stands, and no longer overlaps any class.
  const bookingIds = [...new Set(closed.map((row) => row.booking_id))];
  const notifiedBefore = new Set(obsolete.filter((row) => row.notified_at).map((row) => row.booking_id));
  const stillOpen = new Set(
    (open ?? []).filter((row) => current.has(periodKey(row.period as UnavailablePeriod))).map((row) => row.booking_id),
  );
  const { data: bookings } = await client
    .from("bookings")
    .select("id, user_id, start_time, end_time, status, purpose")
    .in("id", bookingIds)
    .in("status", ["pending", "approved"]);
  const lifted = (bookings ?? []).filter(
    (booking) =>
      notifiedBefore.has(booking.id) &&
      !stillOpen.has(booking.id) &&
      !periods.some((period) =>
        periodOverlapsBooking(period, new Date(booking.start_time), new Date(booking.end_time)),
      ),
  );
  if (lifted.length === 0) return { closed: closed.length, notified: 0 };

  const { data: room } = await client.from("rooms").select("name, room_code").eq("id", roomId).maybeSingle();
  const roomLabel = room ? (room.room_code ? `${room.name}（${room.room_code}）` : room.name) : "空間";
  const removedPeriods = new Map(obsolete.map((row) => [row.booking_id, row.period as UnavailablePeriod]));

  const byUser = new Map<string, typeof lifted>();
  for (const booking of lifted) byUser.set(booking.user_id, [...(byUser.get(booking.user_id) ?? []), booking]);

  let notified = 0;
  for (const [userId, list] of byUser) {
    const email = await getUserEmail(client, userId);
    if (!email) continue;
    const { html, text } = renderMail({
      heading: "課表衝突已解除，您的借用維持不變",
      greeting: "您好：",
      paragraphs: [
        `${roomLabel} 的上課課表已調整，先前通知您與上課時段衝突的借用，現在已不再衝突。`,
        "您不需要改借或取消，原借用維持不變（若尚在審核中，仍依原流程審核）。",
      ],
      rows: list.map((booking) => ({
        label: formatSlot(booking.start_time, booking.end_time),
        value: `${clip(booking.purpose, 60) || "（未填事由）"}；原衝突課程時段 ${formatPeriod(removedPeriods.get(booking.id)!)} 已取消`,
      })),
      action: { label: "查看我的預約", path: "/dashboard/my-bookings" },
    });
    const result = await sendMail({
      to: email,
      subject: `【課表衝突已解除】${room?.name ?? ""} 借用維持不變（${list.length} 筆）`,
      html,
      text,
      tag: "schedule.conflict_lifted",
    });
    if (result.ok) notified += list.length;
    else console.error("Failed to send conflict-lifted mail:", result.error);
  }

  return { closed: closed.length, notified };
}
