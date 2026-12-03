import { describe, expect, it } from "vitest";
import {
  conflictStillApplies,
  isRecordedConflict,
  normalizePeriod,
  periodKey,
} from "@/lib/schedule-conflict-check";
import type { SemesterSetting } from "@/utils/semester";

const semesters = [
  {
    id: "s1",
    semester_name: "下學期",
    start_date: "2027-02-01",
    end_date: "2027-06-30",
    is_next_semester_open: true,
    created_at: "",
    updated_at: "",
  },
] as SemesterSetting[];

// 2027-03-01 is a Monday; 09:00–11:00 Taiwan time.
const booking = {
  room_id: "room-a",
  start_time: "2027-03-01T01:00:00.000Z",
  end_time: "2027-03-01T03:00:00.000Z",
};
const mondayClass = { day: 1, start: "10:00", end: "12:00" };

const applies = (overrides: Partial<Parameters<typeof conflictStillApplies>[0]> = {}) =>
  conflictStillApplies({
    booking,
    conflictRoomId: "room-a",
    period: mondayClass,
    roomPeriods: [mondayClass],
    semesters,
    ...overrides,
  });

describe("normalizePeriod", () => {
  it("pads single-digit hours so 9:00 and 09:00 are the same period", () => {
    expect(normalizePeriod({ day: 1, start: "9:00", end: "9:50" })).toEqual({ day: 1, start: "09:00", end: "09:50" });
    expect(periodKey({ end: "12:00", start: "9:00", day: 1 } as never)).toBe(
      periodKey({ day: 1, start: "09:00", end: "12:00" }),
    );
  });
});

describe("isRecordedConflict", () => {
  it("counts open records and admin-kept ones, not automatically lifted ones", () => {
    expect(isRecordedConflict("open")).toBe(true);
    expect(isRecordedConflict("kept")).toBe(true);
    expect(isRecordedConflict("lifted")).toBe(false);
    expect(isRecordedConflict("moved")).toBe(false);
    expect(isRecordedConflict("auto_cancelled")).toBe(false);
  });
});

describe("conflictStillApplies", () => {
  it("holds while the booking, room and class period are unchanged", () => {
    expect(applies()).toBe(true);
  });

  it("matches the class period even if it was saved as 9:00 instead of 09:00", () => {
    const early = { day: 1, start: "9:00", end: "10:00" };
    expect(applies({ period: early, roomPeriods: [{ day: 1, start: "09:00", end: "10:00" }] })).toBe(true);
  });

  it("no longer holds when the booking moved to another room", () => {
    expect(applies({ booking: { ...booking, room_id: "room-b" } })).toBe(false);
  });

  it("no longer holds when the booking was moved to a free time", () => {
    // 13:00–14:00 Taiwan time, same Monday.
    expect(
      applies({ booking: { ...booking, start_time: "2027-03-01T05:00:00.000Z", end_time: "2027-03-01T06:00:00.000Z" } }),
    ).toBe(false);
  });

  it("no longer holds when the class period left the room's schedule", () => {
    expect(applies({ roomPeriods: [{ day: 2, start: "10:00", end: "12:00" }] })).toBe(false);
    expect(applies({ roomPeriods: null })).toBe(false);
  });

  it("no longer holds when the booking is outside every semester", () => {
    expect(
      applies({ booking: { ...booking, start_time: "2027-07-05T01:00:00.000Z", end_time: "2027-07-05T03:00:00.000Z" } }),
    ).toBe(false);
  });
});
