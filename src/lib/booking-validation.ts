/**
 * Server-side booking rules shared by "create booking" (POST /api/bookings),
 * "edit booking" (PUT /api/bookings/[id]) and the timetable-conflict tooling.
 *
 * Every calculation here is timezone-independent (Taiwan calendar via
 * taipei-time), so results are identical on Vercel (UTC) and locally.
 */
import {
  isDateInLockedPeriod,
  isDateInSemester,
  isDateWithin4Months,
  isSameDay,
  type SemesterSetting,
} from "@/utils/semester";
import { getTaipeiParts, startOfTaipeiDay, taipeiDayIndex } from "@/lib/taipei-time";

export type BookingInput = {
  startTime: string;
  endTime: string;
};

export type UnavailablePeriod = {
  day: number; // 0-6, 0 is Sunday
  start: string; // "HH:mm"
  end: string; // "HH:mm"
};

export type RoomForBooking = {
  unavailable_periods: unknown;
  room_type: string | null;
  is_active: boolean | null;
  allow_noon: boolean | null;
  admin_only: boolean | null;
};

export const MIN_DAYS_AHEAD = 7;

function toMinutes(hhmm: string) {
  const [hour, minute] = hhmm.split(":").map(Number);
  return hour * 60 + minute;
}

export function isUnavailablePeriod(value: unknown): value is UnavailablePeriod {
  if (!value || typeof value !== "object") return false;
  const period = value as Record<string, unknown>;
  return (
    typeof period.day === "number" &&
    typeof period.start === "string" &&
    typeof period.end === "string" &&
    /^\d{1,2}:\d{2}$/.test(period.start) &&
    /^\d{1,2}:\d{2}$/.test(period.end)
  );
}

export function toUnavailablePeriods(value: unknown): UnavailablePeriod[] {
  return Array.isArray(value) ? value.filter(isUnavailablePeriod) : [];
}

/**
 * Does a booking [start, end) intersect a weekly period (Taiwan time)?
 * Touching edges (e.g. 10:00-11:00 vs 11:00-12:00) do not overlap.
 * Bookings spanning Taiwan midnight are checked day by day.
 */
export function periodOverlapsBooking(
  period: UnavailablePeriod,
  start: Date,
  end: Date,
): boolean {
  if (end.getTime() <= start.getTime()) return false;
  const periodStart = toMinutes(period.start);
  const periodEnd = toMinutes(period.end);
  const firstDay = taipeiDayIndex(start);
  const lastDay = taipeiDayIndex(new Date(end.getTime() - 1)); // end is exclusive

  for (let day = firstDay; day <= lastDay; day += 1) {
    // 1970-01-01 (day index 0) was a Thursday.
    const weekday = (day + 4) % 7;
    if (weekday !== period.day) continue;
    const from = day === firstDay ? getTaipeiParts(start).minutes : 0;
    const to = day === lastDay ? minutesUntilEnd(end) : 24 * 60;
    if (Math.max(from, periodStart) < Math.min(to, periodEnd)) return true;
  }
  return false;
}

/** Minutes since Taiwan midnight of `end`, treating exactly 00:00 as 24:00. */
function minutesUntilEnd(end: Date) {
  const minutes = getTaipeiParts(end).minutes;
  return minutes === 0 ? 24 * 60 : minutes;
}

export function overlapsLunch(start: Date, end: Date): boolean {
  return periodOverlapsBooking(
    { day: getTaipeiParts(start).weekday, start: "12:00", end: "13:00" },
    start,
    end,
  );
}

/** First unavailable (class-schedule) period hit by this slot, if the date is in a semester. */
export function findBlockingPeriod(
  start: Date,
  end: Date,
  unavailablePeriods: unknown,
  semesters: SemesterSetting[],
): UnavailablePeriod | null {
  const periods = toUnavailablePeriods(unavailablePeriods);
  if (periods.length === 0) return null;
  if (!semesters.some((semester) => isDateInSemester(start, semester))) {
    return null;
  }
  return periods.find((period) => periodOverlapsBooking(period, start, end)) ?? null;
}

export function getBookingValidationError(
  slot: BookingInput,
  room: RoomForBooking,
  semesters: SemesterSetting[],
  isAdmin: boolean,
  now: Date = new Date(),
): string | null {
  const startTime = new Date(slot.startTime);
  const endTime = new Date(slot.endTime);

  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
    return "無效的時間";
  }

  if (startTime >= endTime) {
    return "結束時間必須晚於開始時間";
  }

  if (!isSameDay(startTime, endTime)) {
    return "每次預約僅能借用單日，不能跨日連續借用";
  }

  const isMeetingRoom = room.room_type === "Meeting";

  if (!isAdmin) {
    if (startTime < startOfTaipeiDay(now, MIN_DAYS_AHEAD)) {
      return "一般使用者需於 7 天前申請";
    }

    if (!isDateWithin4Months(startTime)) {
      return "一般使用者僅能借用未來 4 個月內的日期";
    }

    if (!isMeetingRoom && isDateInLockedPeriod(startTime, semesters, false)) {
      return "下學期課表尚未確認，暫不開放預約";
    }

    if (!room.allow_noon && overlapsLunch(startTime, endTime)) {
      return "中午 12:00 - 13:00 不開放借用";
    }
  }

  const blocking = findBlockingPeriod(
    startTime,
    endTime,
    room.unavailable_periods,
    semesters,
  );
  if (blocking) {
    return `此時段 (${blocking.start}-${blocking.end}) 不開放借用`;
  }

  return null;
}

export function getBatchOverlapError(slots: BookingInput[]): string | null {
  const sortedSlots = [...slots].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
  );

  for (let index = 1; index < sortedSlots.length; index += 1) {
    const previous = sortedSlots[index - 1];
    const current = sortedSlots[index];

    if (new Date(previous.endTime) > new Date(current.startTime)) {
      return "送出的多個時段彼此重疊，請重新選擇";
    }
  }

  return null;
}

export function rangesOverlap(
  aStart: string | Date,
  aEnd: string | Date,
  bStart: string | Date,
  bEnd: string | Date,
): boolean {
  return (
    new Date(aStart).getTime() < new Date(bEnd).getTime() &&
    new Date(aEnd).getTime() > new Date(bStart).getTime()
  );
}
