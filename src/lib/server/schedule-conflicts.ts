import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import type { SemesterSetting } from "@/utils/semester";
import {
  findBlockingPeriod,
  getBookingValidationError,
  periodOverlapsBooking,
  rangesOverlap,
  toUnavailablePeriods,
  type UnavailablePeriod,
} from "@/lib/booking-validation";
import { isDateInSemester } from "@/utils/semester";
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

/** Canonical form so {day,start,end} compares equal regardless of key order. */
export function normalizePeriod(period: UnavailablePeriod): UnavailablePeriod {
  return { day: period.day, start: period.start, end: period.end };
}

async function getSemesters(client: ServiceClient): Promise<SemesterSetting[]> {
  const { data } = await client
    .from("semester_settings")
    .select("*")
    .order("start_date", { ascending: true });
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

  const { data: recorded } = await client
    .from("schedule_conflicts")
    .select("booking_id, period")
    .in("booking_id", hits.map((hit) => hit.booking.id));
  const recordedKeys = new Set(
    (recorded ?? []).map((r) => `${r.booking_id}|${JSON.stringify(normalizePeriod(r.period))}`),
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
    alreadyRecorded: recordedKeys.has(`${booking.id}|${JSON.stringify(period)}`),
    alternatives: alternatives.get(booking.id) ?? [],
  }));
}

/**
 * For each booking, rooms that are free at the same time: active, open to
 * regular users, not blocked by their own class schedule, no overlapping
 * pending/approved booking, and at least as large as the original room.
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
    const free = candidates.filter(
      (candidate) =>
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

/**
 * Move a conflicting booking to another room at the same time.
 * Admins may pick any room they can book; a booker may only pick one of the
 * free alternatives computed here (open to regular users, big enough, no
 * class or booking at that time). The booking keeps its status: a pending one
 * gets a fresh approval chain for the new room.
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
  const { error } = await client
    .from("bookings")
    .update(
      options.status === "cancelled"
        ? { status: "cancelled", rejection_reason: options.reason }
        : { status: "cancelled_by_user" },
    )
    .eq("id", booking.id)
    .in("status", ["pending", "approved"]);
  if (error) return { ok: false, error: "取消預約失敗" };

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

export type ConflictCloseStatus = "moved" | "cancelled" | "kept" | "auto_cancelled";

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
