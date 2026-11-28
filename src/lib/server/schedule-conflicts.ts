import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import type { SemesterSetting } from "@/utils/semester";
import {
  findBlockingPeriod,
  periodOverlapsBooking,
  rangesOverlap,
  toUnavailablePeriods,
  type UnavailablePeriod,
} from "@/lib/booking-validation";
import { isDateInSemester } from "@/utils/semester";
import { canAccessRoom } from "@/lib/rooms";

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
