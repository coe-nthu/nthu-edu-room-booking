"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServiceClient } from "@/utils/supabase/service";
import { requireAdmin } from "@/lib/server/auth";
import {
  cancelConflictBooking,
  closeBookingConflicts,
  findAlternativeRooms,
  findScheduleConflicts,
  formatPeriod,
  formatSlot,
  getUserEmail,
  moveConflictBooking,
  normalizePeriod,
  type AlternativeRoom,
  type ScheduleConflict,
} from "@/lib/server/schedule-conflicts";
import type { UnavailablePeriod } from "@/lib/booking-validation";
import { sendMail } from "@/lib/server/mailer";
import { clip, renderMail } from "@/lib/server/mail-templates";
import {
  CONFLICT_DISCLAIMER,
  daysUntilBooking,
  formatConflictDeadline,
} from "@/lib/schedule-conflict-deadline";

const MY_CONFLICTS_PATH = "/dashboard/my-conflicts";
const CONFLICTS_PATH = "/dashboard/admin/schedule-conflicts";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const periodSchema = z.object({
  day: z.number().int().min(0).max(6),
  start: z.string().regex(/^\d{1,2}:\d{2}$/),
  end: z.string().regex(/^\d{1,2}:\d{2}$/),
});
const uuid = z.string().uuid();

/**
 * Before saving a room's class schedule: which upcoming bookings would collide?
 * `periods` is the schedule being saved (not yet stored).
 */
export async function previewScheduleConflicts(
  roomId: string,
  periods: UnavailablePeriod[],
): Promise<Result<{ conflicts: ScheduleConflict[] }>> {
  await requireAdmin();
  const parsed = z.object({ roomId: uuid, periods: z.array(periodSchema).max(200) }).safeParse({ roomId, periods });
  if (!parsed.success) return { ok: false, error: "課表資料格式錯誤" };

  const conflicts = await findScheduleConflicts(createServiceClient(), parsed.data.roomId, parsed.data.periods);
  return { ok: true, conflicts };
}

/**
 * After the schedule is saved: record every (new) conflict and optionally
 * email each affected booker once, listing all of their affected bookings.
 */
export async function registerScheduleConflicts(
  roomId: string,
  options: { notify: boolean },
): Promise<Result<{ recorded: number; notified: number; failed: number }>> {
  const { user } = await requireAdmin();
  if (!uuid.safeParse(roomId).success) return { ok: false, error: "空間不存在" };
  const client = createServiceClient();

  const { data: room } = await client
    .from("rooms")
    .select("id, name, room_code, unavailable_periods")
    .eq("id", roomId)
    .maybeSingle();
  if (!room) return { ok: false, error: "空間不存在" };

  const conflicts = (await findScheduleConflicts(client, roomId, room.unavailable_periods)).filter(
    (conflict) => !conflict.alreadyRecorded,
  );
  if (conflicts.length === 0) return { ok: true, recorded: 0, notified: 0, failed: 0 };

  // Only one open record per booking + period (partial unique index). Closed
  // records stay as history, so a class added back gets a fresh record.
  const rowsToInsert = conflicts.map((conflict) => ({
    room_id: roomId,
    booking_id: conflict.booking.id,
    period: normalizePeriod(conflict.period),
    created_by: user.id,
  }));
  let inserted: { id: string; booking_id: string; period: unknown }[] = [];
  const bulk = await client.from("schedule_conflicts").insert(rowsToInsert).select("id, booking_id, period");
  if (!bulk.error) {
    inserted = bulk.data ?? [];
  } else if (bulk.error.code === "23505") {
    // Another save recorded some of them at the same moment: insert one by one, skip those.
    for (const row of rowsToInsert) {
      const single = await client.from("schedule_conflicts").insert(row).select("id, booking_id, period").maybeSingle();
      if (single.data) inserted.push(single.data);
      else if (single.error && single.error.code !== "23505") {
        console.error("Error recording schedule conflicts:", single.error);
        return { ok: false, error: "記錄衝突失敗" };
      }
    }
  } else {
    console.error("Error recording schedule conflicts:", bulk.error);
    return { ok: false, error: "記錄衝突失敗" };
  }

  let notified = 0;
  let failed = 0;
  if (options.notify && inserted && inserted.length > 0) {
    // One booking may collide with several periods → key by booking + period.
    const conflictKey = (bookingId: string, period: UnavailablePeriod) =>
      `${bookingId}|${JSON.stringify(normalizePeriod(period))}`;
    const insertedByKey = new Map(
      inserted.map((row) => [conflictKey(row.booking_id, row.period as UnavailablePeriod), row.id]),
    );
    const byUser = new Map<string, ScheduleConflict[]>();
    for (const conflict of conflicts) {
      if (!insertedByKey.has(conflictKey(conflict.booking.id, conflict.period))) continue;
      const list = byUser.get(conflict.booking.user_id) ?? [];
      list.push(conflict);
      byUser.set(conflict.booking.user_id, list);
    }

    const roomLabel = room.room_code ? `${room.name}（${room.room_code}）` : room.name;
    for (const [userId, list] of byUser) {
      const email = await getUserEmail(client, userId);
      const ids = list.map((c) => insertedByKey.get(conflictKey(c.booking.id, c.period))!);
      if (!email) {
        failed += ids.length;
        await client.from("schedule_conflicts").update({ notify_error: "找不到借用人 email" }).in("id", ids);
        continue;
      }

      const now = new Date();
      const rows = list.map((c) => ({
        label: formatSlot(c.booking.start_time, c.booking.end_time),
        value: `${clip(c.booking.purpose, 60) || "（未填事由）"}；與課程時段 ${formatPeriod(c.period)} 重疊；處理期限 ${
          daysUntilBooking(c.booking.start_time, now) <= 0
            ? "已過期限（借用就在今天，請立即改借或取消）"
            : daysUntilBooking(c.booking.start_time, now) === 1
              ? "今天 23:59（請立即處理）"
              : formatConflictDeadline(c.booking.start_time)
        }${
          c.alternatives.length ? `；同時段可改借（部分）：${c.alternatives.slice(0, 3).map((a) => a.name).join("、")}` : ""
        }`,
      }));
      const { html, text } = renderMail({
        heading: "空間借用時段與上課課表衝突通知（請務必處理）",
        greeting: `${clip(list[0].booking.user_name, 50)} 您好：`,
        paragraphs: [
          `${roomLabel} 已登記（或調整）上課課表，以下您先前登記（含預登記）的借用時段與上課時間重疊。依規定上課課表優先，您的借用必須讓出。`,
          "請登入系統，到「我的課表衝突」頁面點選該筆借用，系統會列出同時段仍可借用的所有空間，您可以直接改借（改借後需重新審核），或取消該筆借用。",
          "逾期未處理者，系統將於借用當日自動取消該筆借用。",
        ],
        rows,
        note: { label: "注意事項", value: CONFLICT_DISCLAIMER },
        action: { label: "前往處理課表衝突", path: MY_CONFLICTS_PATH },
      });
      const result = await sendMail({
        to: email,
        subject: `【請務必處理】${room.name} 借用時段與上課課表衝突（${list.length} 筆）`,
        html,
        text,
        tag: "schedule.conflict",
      });

      await client
        .from("schedule_conflicts")
        .update(result.ok ? { notified_at: new Date().toISOString(), notify_error: null } : { notify_error: result.error.slice(0, 500) })
        .in("id", ids);
      if (result.ok) notified += ids.length;
      else failed += ids.length;
    }
  }

  revalidatePath(CONFLICTS_PATH);
  return { ok: true, recorded: inserted?.length ?? 0, notified, failed };
}

export type ScheduleConflictRow = {
  id: string;
  status: "open" | "moved" | "cancelled" | "kept" | "auto_cancelled" | "lifted";
  reminder_week_at: string | null;
  reminder_day_at: string | null;
  period: UnavailablePeriod;
  notified_at: string | null;
  notify_error: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
  room: { id: string; name: string; room_code: string | null };
  resolved_room: { id: string; name: string } | null;
  booking: {
    id: string;
    start_time: string;
    end_time: string;
    status: string;
    purpose: string | null;
    recurrence_group_id: string | null;
    user_name: string;
    department_name: string | null;
  } | null;
  alternatives: AlternativeRoom[];
};

export async function listScheduleConflicts(
  status: "open" | "closed" = "open",
): Promise<ScheduleConflictRow[]> {
  await requireAdmin();
  const client = createServiceClient();

  let query = client
    .from("schedule_conflicts")
    .select(
      `id, status, period, notified_at, reminder_week_at, reminder_day_at, notify_error, resolution_note, resolved_at, created_at,
       room:rooms!schedule_conflicts_room_id_fkey (id, name, room_code),
       resolved_room:rooms!schedule_conflicts_resolved_room_id_fkey (id, name),
       booking:bookings (id, start_time, end_time, status, purpose, recurrence_group_id,
         user:profiles!bookings_user_id_fkey (full_name, department:departments (name)))`,
    )
    .order("created_at", { ascending: false })
    .limit(500);
  query = status === "open" ? query.eq("status", "open") : query.neq("status", "open");

  const { data, error } = await query;
  if (error) {
    console.error("Error listing schedule conflicts:", error);
    return [];
  }

  const one = <T,>(value: T | T[] | null): T | null => (Array.isArray(value) ? value[0] ?? null : value);
  const rows = (data ?? []).map((row) => {
    const booking = one(row.booking as never) as Record<string, unknown> | null;
    const profile = booking ? (one(booking.user as never) as Record<string, unknown> | null) : null;
    const department = profile ? (one(profile.department as never) as { name: string } | null) : null;
    return {
      id: row.id,
      status: row.status,
      period: row.period,
      notified_at: row.notified_at,
      reminder_week_at: row.reminder_week_at,
      reminder_day_at: row.reminder_day_at,
      notify_error: row.notify_error,
      resolution_note: row.resolution_note,
      resolved_at: row.resolved_at,
      created_at: row.created_at,
      room: one(row.room as never) as unknown as ScheduleConflictRow["room"],
      resolved_room: one(row.resolved_room as never) as unknown as ScheduleConflictRow["resolved_room"],
      booking: booking
        ? {
            id: booking.id as string,
            start_time: booking.start_time as string,
            end_time: booking.end_time as string,
            status: booking.status as string,
            purpose: (booking.purpose as string | null) ?? null,
            recurrence_group_id: (booking.recurrence_group_id as string | null) ?? null,
            user_name: (profile?.full_name as string | null) ?? "未知使用者",
            department_name: department?.name ?? null,
          }
        : null,
      alternatives: [] as AlternativeRoom[],
    } as unknown as ScheduleConflictRow;
  });

  if (status === "open") {
    const byRoom = new Map<string, ScheduleConflictRow[]>();
    for (const row of rows) {
      if (!row.booking || !row.room) continue;
      byRoom.set(row.room.id, [...(byRoom.get(row.room.id) ?? []), row]);
    }
    for (const [roomId, list] of byRoom) {
      const alternatives = await findAlternativeRooms(client, roomId, list.map((r) => r.booking!));
      for (const row of list) row.alternatives = alternatives.get(row.booking!.id) ?? [];
    }
  }

  return rows;
}

const resolveSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("move"), roomId: uuid, note: z.string().max(1000).optional(), notify: z.boolean() }),
  z.object({ action: z.literal("cancel"), note: z.string().trim().min(1, "請填寫取消原因").max(1000), notify: z.boolean() }),
  z.object({ action: z.literal("keep"), note: z.string().max(1000).optional() }),
]);

export type ResolveInput = z.infer<typeof resolveSchema>;

export async function resolveScheduleConflict(
  conflictId: string,
  input: ResolveInput,
): Promise<Result> {
  const { user } = await requireAdmin();
  const parsedId = uuid.safeParse(conflictId);
  const parsed = resolveSchema.safeParse(input);
  if (!parsedId.success || !parsed.success) {
    return { ok: false, error: parsed.success ? "資料格式錯誤" : parsed.error.issues[0]?.message ?? "資料格式錯誤" };
  }
  const action = parsed.data;
  const client = createServiceClient();

  const { data: conflict } = await client
    .from("schedule_conflicts")
    .select("id, status, booking_id, room_id, period")
    .eq("id", conflictId)
    .maybeSingle();
  if (!conflict) return { ok: false, error: "找不到此衝突紀錄" };
  if (conflict.status !== "open") return { ok: false, error: "此衝突已處理" };

  const { data: booking } = await client
    .from("bookings")
    .select("id, user_id, room_id, start_time, end_time, status, purpose, recurrence_group_id")
    .eq("id", conflict.booking_id)
    .maybeSingle();
  if (!booking) return { ok: false, error: "找不到預約" };

  const { data: originalRoom } = await client.from("rooms").select("name").eq("id", conflict.room_id).maybeSingle();
  const slot = formatSlot(booking.start_time, booking.end_time);
  let resolvedRoomName: string | null = null;

  if (action.action === "move") {
    const moved = await moveConflictBooking(client, booking, action.roomId, { byAdmin: true });
    if (!moved.ok) {
      return {
        ok: false,
        error: moved.error === "此預約已取消或駁回" ? "此預約已取消或駁回，請改用「維持原狀」結案" : moved.error,
      };
    }
    resolvedRoomName = moved.roomName;
  }

  if (action.action === "cancel") {
    const cancelled = await cancelConflictBooking(client, booking, {
      status: "cancelled",
      reason: action.note,
      stepComment: "上課課表衝突，管理員取消",
    });
    if (!cancelled.ok) {
      return {
        ok: false,
        error: cancelled.error === "此預約已取消或駁回" ? "此預約已取消或駁回，請改用「維持原狀」結案" : cancelled.error,
      };
    }
  }

  await closeBookingConflicts(client, booking.id, {
    status: action.action === "move" ? "moved" : action.action === "cancel" ? "cancelled" : "kept",
    note: action.note?.trim() || null,
    resolvedRoomId: action.action === "move" ? action.roomId : null,
    resolvedBy: user.id,
  });

  if ((action.action === "move" || action.action === "cancel") && action.notify) {
    const email = await getUserEmail(client, booking.user_id);
    if (email) {
      const moved = action.action === "move";
      const { html, text } = renderMail({
        heading: moved ? "空間借用已改到替代空間" : "空間借用已取消",
        greeting: "您好：",
        paragraphs: [
          moved
            ? `因原空間該時段已排定上課，經協調後您的借用已改到「${resolvedRoomName}」，時間不變。`
            : "因原空間該時段已排定上課，經協調後此筆借用已取消。",
        ],
        rows: [
          { label: "借用時段", value: slot },
          { label: "原空間", value: originalRoom?.name ?? "" },
          ...(moved ? [{ label: "新空間", value: resolvedRoomName ?? "" }] : []),
          { label: "事由", value: clip(booking.purpose, 100) },
        ],
        note: action.note?.trim() ? { label: "院辦說明", value: clip(action.note, 1000) } : null,
        action: { label: "查看我的預約", path: "/dashboard/my-bookings" },
      });
      const result = await sendMail({
        to: email,
        subject: moved ? `【空間借用異動】已改至 ${resolvedRoomName}` : "【空間借用異動】借用已取消",
        html,
        text,
        tag: moved ? "schedule.moved" : "schedule.cancelled",
      });
      if (!result.ok) console.error("Failed to notify booker:", result.error);
    }
  }

  revalidatePath(CONFLICTS_PATH);
  revalidatePath(MY_CONFLICTS_PATH);
  revalidatePath("/dashboard/admin/approvals");
  return { ok: true };
}

/** Count of open conflicts (for the admin sidebar badge). */
export async function countOpenScheduleConflicts(): Promise<number> {
  await requireAdmin();
  const { count } = await createServiceClient()
    .from("schedule_conflicts")
    .select("id", { count: "exact", head: true })
    .eq("status", "open");
  return count ?? 0;
}
