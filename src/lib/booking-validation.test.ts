import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  findBlockingPeriod,
  getBookingValidationError,
  overlapsLunch,
  periodOverlapsBooking,
  type RoomForBooking,
} from "@/lib/booking-validation";
import type { SemesterSetting } from "@/utils/semester";

const room: RoomForBooking = {
  unavailable_periods: [{ day: 3, start: "09:00", end: "12:00" }], // Wednesday
  room_type: "Teaching",
  is_active: true,
  allow_noon: false,
  admin_only: false,
};

const semesters: SemesterSetting[] = [
  {
    id: "s1",
    semester_name: "上學期",
    start_date: "2026-09-01",
    end_date: "2027-01-31",
    is_next_semester_open: true,
    created_at: "",
    updated_at: "",
  },
];

// Now: Monday 2026-11-30 09:00 Taiwan time.
const NOW = new Date("2026-11-30T09:00:00+08:00");
const slot = (start: string, end: string) => ({ startTime: start, endTime: end });

// Server code runs in UTC on Vercel while users are in Taiwan; the rules must
// give the same answer in both.
for (const tz of ["UTC", "Asia/Taipei", "America/Los_Angeles"]) {
  describe(`booking validation (TZ=${tz})`, () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = tz;
    });
    afterAll(() => {
      process.env.TZ = originalTz;
    });

    it("accepts an early-morning Taiwan booking (07:30-09:00) as a single day", () => {
      expect(
        getBookingValidationError(
          slot("2026-12-10T07:30:00+08:00", "2026-12-10T09:00:00+08:00"),
          { ...room, unavailable_periods: [] },
          semesters,
          false,
          NOW,
        ),
      ).toBeNull();
    });

    it("rejects bookings crossing Taiwan midnight", () => {
      expect(
        getBookingValidationError(
          slot("2026-12-10T23:00:00+08:00", "2026-12-11T00:30:00+08:00"),
          room,
          semesters,
          true,
          NOW,
        ),
      ).toBe("每次預約僅能借用單日，不能跨日連續借用");
    });

    it("applies the 7-day rule on the Taiwan calendar", () => {
      // 7 days after Mon 11/30 is Mon 12/07 00:00 Taiwan time.
      expect(
        getBookingValidationError(
          slot("2026-12-06T20:00:00+08:00", "2026-12-06T21:00:00+08:00"),
          room,
          semesters,
          false,
          NOW,
        ),
      ).toBe("一般使用者需於 7 天前申請");
      expect(
        getBookingValidationError(
          slot("2026-12-07T08:00:00+08:00", "2026-12-07T09:00:00+08:00"),
          room,
          semesters,
          false,
          NOW,
        ),
      ).toBeNull();
    });

    it("blocks the lunch break unless the room allows it (create and edit share this)", () => {
      const lunch = slot("2026-12-08T11:30:00+08:00", "2026-12-08T12:30:00+08:00");
      expect(getBookingValidationError(lunch, room, semesters, false, NOW)).toBe(
        "中午 12:00 - 13:00 不開放借用",
      );
      expect(
        getBookingValidationError(lunch, { ...room, allow_noon: true }, semesters, false, NOW),
      ).toBeNull();
      expect(getBookingValidationError(lunch, room, semesters, true, NOW)).toBeNull();
    });

    it("blocks class-schedule periods only inside a semester", () => {
      const wednesdayClass = slot(
        "2026-12-09T10:00:00+08:00",
        "2026-12-09T11:00:00+08:00",
      );
      expect(
        getBookingValidationError(wednesdayClass, room, semesters, true, NOW),
      ).toBe("此時段 (09:00-12:00) 不開放借用");
      expect(
        getBookingValidationError(
          slot("2027-02-10T10:00:00+08:00", "2027-02-10T11:00:00+08:00"),
          room,
          semesters,
          true,
          NOW,
        ),
      ).toBeNull();
    });

    it("treats touching ranges as non-overlapping", () => {
      const period = { day: 3, start: "09:00", end: "12:00" };
      expect(
        periodOverlapsBooking(
          period,
          new Date("2026-12-09T12:00:00+08:00"),
          new Date("2026-12-09T13:00:00+08:00"),
        ),
      ).toBe(false);
      expect(
        periodOverlapsBooking(
          period,
          new Date("2026-12-09T08:00:00+08:00"),
          new Date("2026-12-09T09:00:00+08:00"),
        ),
      ).toBe(false);
      expect(
        periodOverlapsBooking(
          period,
          new Date("2026-12-09T11:59:00+08:00"),
          new Date("2026-12-09T12:30:00+08:00"),
        ),
      ).toBe(true);
    });

    it("uses the Taiwan weekday (Wed 07:00 Taiwan is Tue in UTC)", () => {
      const period = { day: 3, start: "07:00", end: "08:00" };
      expect(
        periodOverlapsBooking(
          period,
          new Date("2026-12-09T07:00:00+08:00"),
          new Date("2026-12-09T07:30:00+08:00"),
        ),
      ).toBe(true);
      expect(
        findBlockingPeriod(
          new Date("2026-12-09T07:00:00+08:00"),
          new Date("2026-12-09T07:30:00+08:00"),
          [period, { bogus: true }],
          semesters,
        ),
      ).toEqual(period);
    });

    it("checks bookings that span Taiwan midnight on both days", () => {
      const mondayLate = { day: 1, start: "23:00", end: "24:00" };
      const tuesdayEarly = { day: 2, start: "00:00", end: "01:00" };
      const start = new Date("2026-12-07T23:30:00+08:00"); // Monday
      const end = new Date("2026-12-08T00:30:00+08:00"); // Tuesday
      expect(periodOverlapsBooking(mondayLate, start, end)).toBe(true);
      expect(periodOverlapsBooking(tuesdayEarly, start, end)).toBe(true);
      expect(periodOverlapsBooking({ day: 2, start: "00:30", end: "02:00" }, start, end)).toBe(false);
      expect(periodOverlapsBooking({ day: 3, start: "00:00", end: "24:00" }, start, end)).toBe(false);
    });

    it("treats a booking ending exactly at midnight as same-day, and a 24:00 period end", () => {
      const period = { day: 1, start: "22:00", end: "24:00" };
      const start = new Date("2026-12-07T23:00:00+08:00");
      const end = new Date("2026-12-08T00:00:00+08:00");
      expect(periodOverlapsBooking(period, start, end)).toBe(true);
      expect(periodOverlapsBooking({ day: 2, start: "00:00", end: "08:00" }, start, end)).toBe(false);
    });

    it("detects lunch overlap in Taiwan time", () => {
      expect(
        overlapsLunch(
          new Date("2026-12-09T12:30:00+08:00"),
          new Date("2026-12-09T14:00:00+08:00"),
        ),
      ).toBe(true);
      expect(
        overlapsLunch(
          new Date("2026-12-09T13:00:00+08:00"),
          new Date("2026-12-09T14:00:00+08:00"),
        ),
      ).toBe(false);
    });
  });
}
