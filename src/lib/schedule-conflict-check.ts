import {
  periodOverlapsBooking,
  toUnavailablePeriods,
  type UnavailablePeriod,
} from "@/lib/booking-validation";
import { isDateInSemester, type SemesterSetting } from "@/utils/semester";

/** "9:00" → "09:00", so the same class period always compares equal. */
function padTime(value: string) {
  const [hour, minute] = value.split(":");
  return `${hour.padStart(2, "0")}:${minute}`;
}

/** Canonical form so {day,start,end} compares equal regardless of key order or "9:00" vs "09:00". */
export function normalizePeriod(period: UnavailablePeriod): UnavailablePeriod {
  return { day: period.day, start: padTime(period.start), end: padTime(period.end) };
}

export function periodKey(period: UnavailablePeriod) {
  return JSON.stringify(normalizePeriod(period));
}

/**
 * Statuses that mean "this booking/period pair has been dealt with" when a
 * schedule is saved again. An open record is already being handled, and a
 * conflict an admin settled as "keep" (after talking to the booker) must not
 * pop up again. Records closed automatically because the class or booking
 * changed ("lifted") are not counted: if the same class comes back, it is a
 * new conflict and the booker must hear about it.
 */
export const RECORDED_CONFLICT_STATUSES = ["open", "kept"] as const;

export function isRecordedConflict(status: string) {
  return (RECORDED_CONFLICT_STATUSES as readonly string[]).includes(status);
}

/**
 * Does a recorded conflict still hold right now? The booking must still be in
 * the room the conflict was recorded for, start inside a semester, and the
 * class period must still be on the room's schedule and overlap the booking.
 */
export function conflictStillApplies(input: {
  booking: { room_id: string; start_time: string; end_time: string };
  conflictRoomId: string;
  period: UnavailablePeriod;
  roomPeriods: unknown;
  semesters: SemesterSetting[];
}): boolean {
  const { booking, conflictRoomId, period, roomPeriods, semesters } = input;
  if (booking.room_id !== conflictRoomId) return false;

  const start = new Date(booking.start_time);
  const end = new Date(booking.end_time);
  if (!semesters.some((semester) => isDateInSemester(start, semester))) return false;

  const key = periodKey(period);
  if (!toUnavailablePeriods(roomPeriods).some((p) => periodKey(p) === key)) return false;

  return periodOverlapsBooking(normalizePeriod(period), start, end);
}
