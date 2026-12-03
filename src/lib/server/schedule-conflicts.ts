import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import type { SemesterSetting } from "@/utils/semester";
import {
  findBlockingPeriod,
  getBookingValidationError,
  overlapsLunch,
  periodOverlapsBooking,
  rangesOverlap,
  toUnavailablePeriods,
  type UnavailablePeriod,
} from "@/lib/booking-validation";
import { isDateInSemester } from "@/utils/semester";
import {
  conflictStillApplies,
  isRecordedConflict,
  normalizePeriod,
  periodKey,
} from "@/lib/schedule-conflict-check";
import { canAccessRoom } from "@/lib/rooms";
import {
  createApprovalSteps,
  findOverlappingBookings,
  handOverApprovalSteps,
} from "@/lib/server/booking-workflow";

type ServiceClient = ReturnType<typeof createServiceClient>;

export type ConflictBooking = {
  id: string;
  user_id: string;
  room_id: string;
  start_time: string;
  end_time: string;
  status: string;
  purpose: string | null;
  recurrence_group_id: string | null;
};

export type AlternativeRoom = {
  id: string;
  name: string;
  room_code: string | null;
  capacity: number | null;
};

export type ScheduleConflict = {
  booking: ConflictBooking & {
    user_name: string;
    department_name: string | null;
  };
  period: UnavailablePeriod;
  alreadyRecorded: boolean;
  alternatives: AlternativeRoom[];
};

const BOOKING_COLUMNS =
  "id, user_id, room_id, start_time, end_time, status, purpose, recurrence_group_id";

type RoomRow = {
  id: string;
  name: string;
  room_code: string | null;
  capacity: number | null;
  unavailable_periods: unknown;
  is_active: boolean | null;
  admin_only: boolean | null;
  room_type: string | null;
  allow_noon: boolean | null;
};

const ROOM_COLUMNS =
  "id, name, room_code, capacity, unavailable_periods, is_active, admin_only, room_type, allow_noon";

export { normalizePeriod };

async function getSemesters(client: ServiceClient): Promise<SemesterSetting[]> {
  const { data, error } = await client
    .from("semester_settings")
    .select("*")
    .order("start_date", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as SemesterSetting[];
}

/**
 * Upcoming pending/approved bookings in `roomId` that fall inside a semester
 * and overlap one of `periods` (Taiwan time).
 */
export async function findScheduleConflicts(
  client: ServiceClient,
  roomId: string,
  periodsInput: unknown,
  now: Date = new Date(),
): Promise<ScheduleConflict[]> {
  const periods = toUnavailablePeriods(periodsInput).map(normalizePeriod);
  if (periods.length === 0) return [];

  const semesters = await getSemesters(client);
  if (semesters.length === 0) return [];

  const { data: bookings, error } = await client
    .from("bookings")
    .select(BOOKING_COLUMNS)
    .eq("room_id", roomId)
    .in("status", ["pending", "approved"])
    .gt("end_time", now.toISOString())
    .order("start_time", { ascending: true });
  if (error) throw new Error(error.message);

  const hits: { booking: ConflictBooking; period: UnavailablePeriod }[] = [];
  for (const booking of (bookings ?? []) as ConflictBooking[]) {
    const start = new Date(booking.start_time);
    const end = new Date(booking.end_time);
    if (!semesters.some((semester) => isDateInSemester(start, semester))) continue;
    // A long booking can collide with several class periods; record each one
    // so a period added later is still detected.
    for (const period of periods) {
      if (periodOverlapsBooking(period, start, end)) hits.push({ booking, period });
    }
  }
  if (hits.length === 0) return [];

  // Who booked (name / unit) — profiles are admin-only, read with service role.
  const userIds = [...new Set(hits.map((hit) => hit.booking.user_id))];
  const { data: profiles } = await client
    .from("profiles")
    .select("id, full_name, department:departments (name)")
    .in("id", userIds);
  const profileById = new Map(
    (profiles ?? []).map((p) => {
      const department = Array.isArray(p.department) ? p.department[0] : p.department;
      return [p.id, { name: p.full_name ?? "未知使用者", department: department?.name ?? null }];
    }),
  );

  // Already handled: still open, or settled by an admin as "keep". Records
  // closed automatically (class removed, booking edited) do not count, so a
  // class that is removed and later added back is detected and notified again.
  const { data: recorded, error: recordedError } = await client
    .from("schedule_conflicts")
    .select("booking_id, room_id, period, status")
    .eq("room_id", roomId)
    .in("booking_id", hits.map((hit) => hit.booking.id));
  if (recordedError) throw new Error(recordedError.message);
  const recordedKeys = new Set(
    (recorded ?? [])
      .filter((r) => isRecordedConflict(r.status))
      .map((r) => `${r.booking_id}|${periodKey(r.period as UnavailablePeriod)}`),
  );

  const uniqueBookings = [...new Map(hits.map((hit) => [hit.booking.id, hit.booking])).values()];
  const alternatives = await findAlternativeRooms(client, roomId, uniqueBookings, semesters);

  return hits.map(({ booking, period }) => ({
    booking: {
      ...booking,
      user_name: profileById.get(booking.user_id)?.name ?? "未知使用者",
      department_name: profileById.get(booking.user_id)?.department ?? null,
    },
    period,
    alreadyRecorded: recordedKeys.has(`${booking.id}|${periodKey(period)}`),
    alternatives: alternatives.get(booking.id) ?? [],
  }));
}

/**
 * For each booking, rooms that are free at the same time: active, open to
 * regular users, not blocked by their own class schedule, no overlapping
 * pending/approved booking, at least as large as the original room, and open
 * at lunchtime when the booking runs through 12:00–13:00.
 */
export async function findAlternativeRooms(
  client: ServiceClient,
  originalRoomId: string,
  bookings: Pick<ConflictBooking, "id" | "start_time" | "end_time">[],
  semesters?: SemesterSetting[],
  limit = 5,
): Promise<Map<string, AlternativeRoom[]>> {
  const result = new Map<string, AlternativeRoom[]>();
  if (bookings.length === 0) return result;

  const allSemesters = semesters ?? (await getSemesters(client));
  const { data: rooms } = await client.from("rooms").select(ROOM_COLUMNS);
  const roomList = (rooms ?? []) as RoomRow[];
  const original = roomList.find((r) => r.id === originalRoomId);
  const candidates = roomList.filter(
    (r) =>
      r.id !== originalRoomId &&
      canAccessRoom(r, false) &&
      (!original?.capacity || !r.capacity || r.capacity >= original.capacity),
  );
  if (candidates.length === 0) return result;

  const earliest = bookings.reduce((min, b) => (b.start_time < min ? b.start_time : min), bookings[0].start_time);
  const latest = bookings.reduce((max, b) => (b.end_time > max ? b.end_time : max), bookings[0].end_time);
  const { data: busy } = await client
    .from("bookings")
    .select("room_id, start_time, end_time")
    .in("room_id", candidates.map((c) => c.id))
    .in("status", ["pending", "approved"])
    .lt("start_time", latest)
    .gt("end_time", earliest);

  for (const booking of bookings) {
    const start = new Date(booking.start_time);
    const end = new Date(booking.end_time);
    const needsNoon = overlapsLunch(start, end);
    const free = candidates.filter(
      (candidate) =>
        (!needsNoon || !!candidate.allow_noon) &&
        !findBlockingPeriod(start, end, candidate.unavailable_periods, allSemesters) &&
        !(busy ?? []).some(
          (b) =>
            b.room_id === candidate.id &&
            rangesOverlap(b.start_time, b.end_time, booking.start_time, booking.end_time),
        ),
    );
    free.sort(
      (a, b) =>
        Number(b.room_type === original?.room_type) - Number(a.room_type === original?.room_type) ||
        (a.capacity ?? 0) - (b.capacity ?? 0) ||
        a.name.localeCompare(b.name, "zh-Hant"),
    );
    result.set(
      booking.id,
      free.slice(0, limit).map(({ id, name, room_code, capacity }) => ({ id, name, room_code, capacity })),
    );
  }

  return result;
}

// ---------------------------------------------------------------------------
// Shared by the admin board, the booker's self-service page and the daily job.
// ---------------------------------------------------------------------------

const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

export function formatSlot(start: string, end: string) {
  const fmt = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false, ...options });
  return `${fmt(start, { year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })} ${fmt(start, { hour: "2-digit", minute: "2-digit" })}–${fmt(end, { hour: "2-digit", minute: "2-digit" })}`;
}

export function formatPeriod(period: UnavailablePeriod) {
  return `每週${DAY_NAMES[period.day]} ${period.start}–${period.end}`;
}

export async function getUserEmail(client: ServiceClient, userId: string) {
  const { data } = await client.auth.admin.getUserById(userId);
  return data.user?.email ?? null;
}

export type MoveResult = { ok: true; roomName: string } | { ok: false; error: string };

/** The booking changed (cancelled, rejected, moved) between loading and updating it. */
export const BOOKING_CHANGED_ERROR = "此預約狀態已變更，請重新整理";

/**
 * Move a conflicting booking to another room at the same time.
 * Admins may pick any room they can book; a booker may only pick one of the
 * free alternatives computed here (open to regular users, big enough, no
 * class or booking at that time).
 * Approval: a move by an admin keeps the status (the admin decided it); a
 * booker's own move is a new request for that room, so it goes back to
 * "pending" with a fresh approval chain, even if it was approved.
 */
export async function moveConflictBooking(
  client: ServiceClient,
  booking: ConflictBooking,
  targetRoomId: string,
  options: { byAdmin: boolean },
): Promise<MoveResult> {
  if (!["pending", "approved"].includes(booking.status)) {
    return { ok: false, error: "此預約已取消或駁回" };
  }
  const { data: target } = await client
    .from("rooms")
    .select("id, name, unavailable_periods, room_type, is_active, allow_noon, admin_only")
    .eq("id", targetRoomId)
    .maybeSingle();
  if (!target || target.id === booking.room_id || !canAccessRoom(target, options.byAdmin)) {
    return { ok: false, error: "替代空間不可用" };
  }
  if (!options.byAdmin) {
    if (!target.allow_noon && overlapsLunch(new Date(booking.start_time), new Date(booking.end_time))) {
      return { ok: false, error: "此空間中午 12:00 - 13:00 不開放借用" };
    }
    const free = await findAlternativeRooms(client, booking.room_id, [booking], undefined, 1000);
    if (!(free.get(booking.id) ?? []).some((room) => room.id === target.id)) {
      return { ok: false, error: "此空間在該時段已無法借用，請重新整理後再選" };
    }
  }

  const semesters = await getSemesters(client);
  const blocked = getBookingValidationError(
    { startTime: booking.start_time, endTime: booking.end_time },
    target,
    semesters,
    true,
  );
  if (blocked) return { ok: false, error: `替代空間此時段不可借：${blocked}` };

  const overlaps = await findOverlappingBookings(
    client,
    target.id,
    [{ startTime: booking.start_time, endTime: booking.end_time }],
    // Stricter than a normal request: any pending/approved booking blocks.
    { id: booking.user_id, isAdmin: true },
  );
  if (overlaps.length > 0) return { ok: false, error: "替代空間此時段已有人借用" };

  const nextStatus = options.byAdmin ? booking.status : "pending";
  const { data: updated, error } = await client
    .from("bookings")
    .update({
      room_id: target.id,
      status: nextStatus,
      recurrence_group_id: null,
      recurrence_frequency: null,
      recurrence_until: null,
    })
    .eq("id", booking.id)
    .eq("room_id", booking.room_id)
    // Same status as loaded: if it was approved/rejected/cancelled meanwhile,
    // the approval-chain handling below would no longer fit.
    .eq("status", booking.status)
    .select("id");
  if (error?.code === "23P01") return { ok: false, error: "替代空間此時段已有人借用" };
  if (error) return { ok: false, error: "更新預約失敗" };
  // Cancelled, rejected, approved or moved by someone else in the meantime.
  if (!updated || updated.length === 0) return { ok: false, error: BOOKING_CHANGED_ERROR };

  // A moved booking no longer belongs to its recurring request (that request
  // is one room); the request's approval steps stay with the rest of it.
  const needsNewChain = nextStatus === "pending";
  if (needsNewChain && booking.recurrence_group_id) {
    try {
      await handOverApprovalSteps(client, booking, booking.status === "approved" ? ["pending", "approved"] : ["pending"]);
    } catch (err) {
      console.error("Failed to hand over approval steps:", err);
    }
  }

  if (needsNewChain) {
    // Give this booking its own approval chain for the new room.
    await client.from("booking_approval_steps").delete().eq("booking_id", booking.id);
    try {
      await createApprovalSteps(client, booking.id, target.id);
    } catch (err) {
      console.error("Error re-creating approval steps:", err);
    }
  }
  return { ok: true, roomName: target.name };
}

/** Cancel a conflicting booking and stop its pending approval steps. */
export async function cancelConflictBooking(
  client: ServiceClient,
  booking: ConflictBooking,
  options: { status: "cancelled" | "cancelled_by_user"; reason: string | null; stepComment: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!["pending", "approved"].includes(booking.status)) {
    return { ok: false, error: "此預約已取消或駁回" };
  }
  const { data: updated, error } = await client
    .from("bookings")
    .update(
      options.status === "cancelled"
        ? { status: "cancelled", rejection_reason: options.reason }
        : { status: "cancelled_by_user" },
    )
    .eq("id", booking.id)
    .in("status", ["pending", "approved"])
    .select("id");
  if (error) return { ok: false, error: "取消預約失敗" };
  if (!updated || updated.length === 0) return { ok: false, error: BOOKING_CHANGED_ERROR };

  if (booking.status === "pending") {
    try {
      await handOverApprovalSteps(client, booking);
    } catch (err) {
      console.error("Failed to hand over approval steps:", err);
    }
  }
  await client
    .from("booking_approval_steps")
    .update({ status: "skipped", decided_at: new Date().toISOString(), comment: options.stepComment })
    .eq("booking_id", booking.id)
    .eq("status", "pending");
  return { ok: true };
}

export type ConflictCloseStatus = "moved" | "cancelled" | "kept" | "auto_cancelled" | "lifted";

/** Close every open conflict of a booking (it may collide with several periods). */
export async function closeBookingConflicts(
  client: ServiceClient,
  bookingId: string,
  resolution: {
    status: ConflictCloseStatus;
    note: string | null;
    resolvedRoomId?: string | null;
    resolvedBy: string | null;
  },
) {
  await client
    .from("schedule_conflicts")
    .update({
      status: resolution.status,
      resolution_note: resolution.note,
      resolved_room_id: resolution.resolvedRoomId ?? null,
      resolved_by: resolution.resolvedBy,
      resolved_at: new Date().toISOString(),
    })
    .eq("booking_id", bookingId)
    .eq("status", "open");
}

export const LIFTED_BY_EDIT_NOTE = "借用人已自行修改預約時段或空間，不再衝突";
export const LIFTED_STALE_NOTE = "預約或課表已異動，不再衝突";

function one<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Close open conflicts that no longer hold: the booking was edited or moved to
 * another room/time, the class period left the room's schedule, or the
 * booking no longer starts inside a semester. They are closed as "lifted" so
 * nobody is reminded or auto-cancelled for a conflict that is gone.
 * Cancelled/rejected bookings are left to the callers that handle them.
 */
export async function liftStaleConflicts(
  client: ServiceClient,
  options: { bookingIds?: string[]; note: string; resolvedBy: string | null; now?: Date },
): Promise<{ lifted: number; bookingIds: string[] }> {
  if (options.bookingIds && options.bookingIds.length === 0) return { lifted: 0, bookingIds: [] };

  let query = client
    .from("schedule_conflicts")
    .select(
      `id, booking_id, room_id, period,
       booking:bookings (id, room_id, start_time, end_time, status),
       room:rooms!schedule_conflicts_room_id_fkey (unavailable_periods)`,
    )
    .eq("status", "open");
  if (options.bookingIds) query = query.in("booking_id", options.bookingIds);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return { lifted: 0, bookingIds: [] };

  // Without semester settings nothing can be verified; leave the records as they are.
  const semesters = await getSemesters(client);
  if (semesters.length === 0) return { lifted: 0, bookingIds: [] };

  // Group stale rows by where the booking is now (recorded as resolved_room_id when it moved).
  const staleByRoom = new Map<string | null, string[]>();
  const liftedBookings = new Set<string>();
  for (const row of data) {
    const booking = one(row.booking as never) as
      | { id: string; room_id: string; start_time: string; end_time: string; status: string }
      | null;
    if (!booking || !["pending", "approved"].includes(booking.status)) continue;
    const room = one(row.room as never) as { unavailable_periods: unknown } | null;
    const applies = conflictStillApplies({
      booking,
      conflictRoomId: row.room_id,
      period: row.period as UnavailablePeriod,
      roomPeriods: room?.unavailable_periods ?? [],
      semesters,
    });
    if (applies) continue;
    const movedTo = booking.room_id !== row.room_id ? booking.room_id : null;
    staleByRoom.set(movedTo, [...(staleByRoom.get(movedTo) ?? []), row.id]);
    liftedBookings.add(booking.id);
  }

  let lifted = 0;
  const resolvedAt = (options.now ?? new Date()).toISOString();
  for (const [movedTo, ids] of staleByRoom) {
    const { data: closed, error: closeError } = await client
      .from("schedule_conflicts")
      .update({
        status: "lifted",
        resolution_note: options.note,
        resolved_room_id: movedTo,
        resolved_by: options.resolvedBy,
        resolved_at: resolvedAt,
      })
      .in("id", ids)
      .eq("status", "open")
      .select("id");
    if (closeError) throw new Error(closeError.message);
    lifted += closed?.length ?? 0;
  }
  return { lifted, bookingIds: [...liftedBookings] };
}
