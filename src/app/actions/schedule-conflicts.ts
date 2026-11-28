"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServiceClient } from "@/utils/supabase/service";
import { requireAdmin } from "@/lib/server/auth";
import {
  findAlternativeRooms,
  findScheduleConflicts,
  normalizePeriod,
  type AlternativeRoom,
  type ScheduleConflict,
} from "@/lib/server/schedule-conflicts";
import { getBookingValidationError, type UnavailablePeriod } from "@/lib/booking-validation";
import {
  createApprovalSteps,
  findOverlappingBookings,
  handOverApprovalSteps,
} from "@/lib/server/booking-workflow";
import { sendMail } from "@/lib/server/mailer";
import { clip, renderMail } from "@/lib/server/mail-templates";
import { canAccessRoom } from "@/lib/rooms";
import type { SemesterSetting } from "@/utils/semester";

const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];
const CONFLICTS_PATH = "/dashboard/admin/schedule-conflicts";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const periodSchema = z.object({
  day: z.number().int().min(0).max(6),
  start: z.string().regex(/^\d{1,2}:\d{2}$/),
  end: z.string().regex(/^\d{1,2}:\d{2}$/),
});
const uuid = z.string().uuid();

function formatSlot(start: string, end: string) {
  const fmt = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false, ...options });
  return `${fmt(start, { year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })} ${fmt(start, { hour: "2-digit", minute: "2-digit" })}–${fmt(end, { hour: "2-digit", minute: "2-digit" })}`;
}

function formatPeriod(period: UnavailablePeriod) {
  return `每週${DAY_NAMES[period.day]} ${period.start}–${period.end}`;
}

async function getUserEmail(client: ReturnType<typeof createServiceClient>, userId: string) {
  const { data } = await client.auth.admin.getUserById(userId);
  return data.user?.email ?? null;
}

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

  const { data: inserted, error } = await client
    .from("schedule_conflicts")
    .upsert(
      conflicts.map((conflict) => ({
        room_id: roomId,
        booking_id: conflict.booking.id,
        period: normalizePeriod(conflict.period),
        created_by: user.id,
      })),
      { onConflict: "booking_id,period", ignoreDuplicates: true },
    )
    .select("id, booking_id, period");
  if (error) {
    console.error("Error recording schedule conflicts:", error);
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

      const rows = list.map((c) => ({
        label: formatSlot(c.booking.start_time, c.booking.end_time),
        value: `${clip(c.booking.purpose, 60) || "（未填事由）"}；與課程時段 ${formatPeriod(c.period)} 重疊${
          c.alternatives.length ? `；同時段可改借：${c.alternatives.slice(0, 3).map((a) => a.name).join("、")}` : ""
        }`,
      }));
      const { html, text } = renderMail({
        heading: "空間借用時段與上課課表衝突通知",
        greeting: `${clip(list[0].booking.user_name, 50)} 您好：`,
        paragraphs: [
          `${roomLabel} 已登記本學期上課課表，以下您先前登記的借用時段與上課時間重疊。`,
          "院辦將與您聯繫協調替代空間或時段；您也可以先回覆院辦您希望的處理方式。在協調完成前，您的借用紀錄暫時保留。",
        ],
        rows,
        action: { label: "查看我的預約", path: "/dashboard/my-bookings" },
      });
      const result = await sendMail({
        to: email,
        subject: `【空間借用異動通知】${room.name} 上課時段衝突（${list.length} 筆）`,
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
  status: "open" | "moved" | "cancelled" | "kept";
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
      `id, status, period, notified_at, notify_error, resolution_note, resolved_at, created_at,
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
  const now = new Date().toISOString();
  let resolvedRoomName: string | null = null;

  if (action.action === "move" || action.action === "cancel") {
    if (!["pending", "approved"].includes(booking.status)) {
      return { ok: false, error: "此預約已取消或駁回，請改用「維持原狀」結案" };
    }
  }

  if (action.action === "move") {
    const { data: target } = await client
      .from("rooms")
      .select("id, name, unavailable_periods, room_type, is_active, allow_noon, admin_only")
      .eq("id", action.roomId)
      .maybeSingle();
    if (!target || target.id === booking.room_id || !canAccessRoom(target, true)) {
      return { ok: false, error: "替代空間不可用" };
    }
    const { data: semesterData } = await client.from("semester_settings").select("*");
    const blocked = getBookingValidationError(
      { startTime: booking.start_time, endTime: booking.end_time },
      target,
      (semesterData ?? []) as SemesterSetting[],
      true,
    );
    if (blocked) return { ok: false, error: `替代空間此時段不可借：${blocked}` };
    const overlaps = await findOverlappingBookings(
      client,
      target.id,
      [{ startTime: booking.start_time, endTime: booking.end_time }],
      { id: booking.user_id, isAdmin: true },
    );
    if (overlaps.length > 0) return { ok: false, error: "替代空間此時段已有人借用" };

    // A moved booking no longer belongs to its recurring request (that request
    // is one room); keep pending steps with the request before detaching.
    if (booking.status === "pending" && booking.recurrence_group_id) {
      await handOverApprovalSteps(client, booking);
    }
    const { error } = await client
      .from("bookings")
      .update({
        room_id: target.id,
        recurrence_group_id: null,
        recurrence_frequency: null,
        recurrence_until: null,
      })
      .eq("id", booking.id)
      .in("status", ["pending", "approved"]);
    if (error?.code === "23P01") return { ok: false, error: "替代空間此時段已有人借用" };
    if (error) return { ok: false, error: "更新預約失敗" };

    if (booking.status === "pending") {
      // A pending member of a recurring request leaves the request: hand the
      // request's approval chain to another pending member first, then give
      // this booking its own chain for the new room.
      await client.from("booking_approval_steps").delete().eq("booking_id", booking.id);
      try {
        await createApprovalSteps(client, booking.id, target.id);
      } catch (err) {
        console.error("Error re-creating approval steps:", err);
      }
    }
    resolvedRoomName = target.name;
  }

  if (action.action === "cancel") {
    const { error } = await client
      .from("bookings")
      .update({ status: "cancelled", rejection_reason: action.note })
      .eq("id", booking.id)
      .in("status", ["pending", "approved"]);
    if (error) return { ok: false, error: "取消預約失敗" };
    if (booking.status === "pending") await handOverApprovalSteps(client, booking);
    await client
      .from("booking_approval_steps")
      .update({ status: "skipped", decided_at: now, comment: "上課課表衝突，管理員取消" })
      .eq("booking_id", booking.id)
      .eq("status", "pending");
  }

  // Close every open conflict of this booking (it may collide with several periods).
  await client
    .from("schedule_conflicts")
    .update({
      status: action.action === "move" ? "moved" : action.action === "cancel" ? "cancelled" : "kept",
      resolution_note: action.note?.trim() || null,
      resolved_room_id: action.action === "move" ? action.roomId : null,
      resolved_by: user.id,
      resolved_at: now,
    })
    .eq("booking_id", booking.id)
    .eq("status", "open");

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
