/**
 * Taiwan (Asia/Taipei) calendar helpers that give the same answer no matter
 * which timezone the code runs in. Vercel runs in UTC while users are in
 * Taiwan, so every "same day" / "N days ahead" rule must use these instead of
 * Date#getDate/setHours. Taiwan has no DST, so a fixed +08:00 offset is exact.
 */

export const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TaipeiParts = {
  year: number;
  month: number; // 1-12
  day: number;
  weekday: number; // 0 = Sunday
  minutes: number; // minutes since Taipei midnight
};

export function getTaipeiParts(date: Date): TaipeiParts {
  const shifted = new Date(date.getTime() + TAIPEI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** "YYYY-MM-DD" of the Taiwan calendar date of the given instant. */
export function toTaipeiDateString(date: Date): string {
  const { year, month, day } = getTaipeiParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Instant of 00:00 Taiwan time on the given Taiwan calendar date. */
export function taipeiMidnight(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day) - TAIPEI_OFFSET_MS);
}

/** Instant of 00:00 Taiwan time of the day containing `date`, shifted by `days`. */
export function startOfTaipeiDay(date: Date, days = 0): Date {
  const { year, month, day } = getTaipeiParts(date);
  return taipeiMidnight(year, month, day + days);
}

/** Taiwan calendar date `months` later (clamped like Date#setMonth). */
export function addTaipeiMonths(date: Date, months: number): Date {
  const { year, month, day } = getTaipeiParts(date);
  const target = new Date(Date.UTC(year, month - 1 + months, day));
  return taipeiMidnight(
    target.getUTCFullYear(),
    target.getUTCMonth() + 1,
    target.getUTCDate(),
  );
}

export function isSameTaipeiDay(a: Date, b: Date): boolean {
  return toTaipeiDateString(a) === toTaipeiDateString(b);
}

/** Taiwan day index (days since epoch in Taiwan time); handy for comparisons. */
export function taipeiDayIndex(date: Date): number {
  return Math.floor((date.getTime() + TAIPEI_OFFSET_MS) / DAY_MS);
}

/**
 * A Date whose *local* fields (getFullYear/getHours/...) equal the Taiwan wall
 * clock of `value`, in whatever timezone this code runs. Use it to display
 * times with date-fns `format()` so the server (UTC on Vercel) and the
 * browser render the same text — otherwise React hydration fails (#418).
 */
export function toTaipeiWallClock(value: Date | string | number): Date {
  const shifted = new Date(new Date(value).getTime() + TAIPEI_OFFSET_MS);
  return new Date(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    shifted.getUTCHours(),
    shifted.getUTCMinutes(),
    shifted.getUTCSeconds(),
  );
}

const WEEKDAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

/**
 * "MM/DD (週) HH:mm–HH:mm" in Taiwan time, built from plain numbers so the
 * server (Node, UTC) and the browser render exactly the same text (no
 * toLocaleString, whose output differs between runtimes → hydration errors).
 */
export function formatTaipeiSlot(start: string | Date, end: string | Date, options: { withYear?: boolean } = {}): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const from = getTaipeiParts(new Date(start));
  const to = getTaipeiParts(new Date(end));
  const time = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  const date = `${options.withYear ? `${from.year}/` : ""}${pad(from.month)}/${pad(from.day)}`;
  return `${date} (${WEEKDAY_NAMES[from.weekday]}) ${time(from.minutes)}–${time(to.minutes)}`;
}
