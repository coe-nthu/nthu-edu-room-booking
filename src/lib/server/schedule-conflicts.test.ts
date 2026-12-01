import { describe, expect, it } from "vitest";
import { createSupabaseQueryMock } from "@/test/supabase-query-mock";
import {
  BOOKING_CHANGED_ERROR,
  cancelConflictBooking,
  liftStaleConflicts,
  moveConflictBooking,
} from "@/lib/server/schedule-conflicts";

type Client = Parameters<typeof cancelConflictBooking>[0];

const booking = {
  id: "booking-1",
  user_id: "user-1",
  room_id: "room-a",
  start_time: "2027-03-01T01:00:00.000Z",
  end_time: "2027-03-01T03:00:00.000Z",
  status: "pending",
  purpose: "meeting",
  recurrence_group_id: null,
};

const semesterRows = [
  { id: "s1", semester_name: "下學期", start_date: "2027-02-01", end_date: "2027-06-30", is_next_semester_open: true },
];

describe("cancelConflictBooking", () => {
  it("reports a changed booking instead of success when nothing was updated", async () => {
    const { client, calls } = createSupabaseQueryMock({ bookings: [{ data: [], error: null }] });
    const result = await cancelConflictBooking(client as unknown as Client, booking, {
      status: "cancelled_by_user",
      reason: null,
      stepComment: "",
    });
    expect(result).toEqual({ ok: false, error: BOOKING_CHANGED_ERROR });
    expect(calls.some((c) => c.table === "booking_approval_steps")).toBe(false);
  });

  it("succeeds when the booking row was updated", async () => {
    const { client } = createSupabaseQueryMock({ bookings: [{ data: [{ id: "booking-1" }], error: null }] });
    const result = await cancelConflictBooking(client as unknown as Client, booking, {
      status: "cancelled_by_user",
      reason: null,
      stepComment: "",
    });
    expect(result).toEqual({ ok: true });
  });
});

describe("moveConflictBooking", () => {
  it("reports a changed booking when it was cancelled or moved meanwhile", async () => {
    const { client, calls } = createSupabaseQueryMock({
      rooms: [
        {
          data: { id: "room-b", name: "B", unavailable_periods: [], room_type: "Teaching", is_active: true, allow_noon: true, admin_only: false },
          error: null,
        },
      ],
      semester_settings: [{ data: semesterRows, error: null }],
      bookings: [
        { data: [], error: null }, // no overlapping booking in the target room
        { data: [], error: null }, // update matched nothing
      ],
    });
    const result = await moveConflictBooking(client as unknown as Client, booking, "room-b", { byAdmin: true });
    expect(result).toEqual({ ok: false, error: BOOKING_CHANGED_ERROR });
    // No new approval chain for a booking that did not move.
    expect(calls.some((c) => c.table === "booking_approval_steps")).toBe(false);
  });
});

describe("moveConflictBooking status guard", () => {
  it("only moves a booking that still has the status it was loaded with", async () => {
    const { client, calls } = createSupabaseQueryMock({
      rooms: [
        {
          data: { id: "room-b", name: "B", unavailable_periods: [], room_type: "Teaching", is_active: true, allow_noon: true, admin_only: false },
          error: null,
        },
      ],
      semester_settings: [{ data: semesterRows, error: null }],
      bookings: [
        { data: [], error: null },
        { data: [], error: null }, // loaded as pending, approved meanwhile → no row matches
      ],
    });
    const result = await moveConflictBooking(client as unknown as Client, booking, "room-b", { byAdmin: true });
    expect(result).toEqual({ ok: false, error: BOOKING_CHANGED_ERROR });
    expect(calls).toContainEqual(expect.objectContaining({ table: "bookings", method: "eq", args: ["status", "pending"] }));
    expect(calls.some((c) => c.table === "booking_approval_steps")).toBe(false);
  });
});

describe("liftStaleConflicts", () => {
  it("closes only the conflicts that no longer hold", async () => {
    const period = { day: 1, start: "10:00", end: "12:00" };
    const { client, calls } = createSupabaseQueryMock({
      schedule_conflicts: [
        {
          data: [
            // still colliding
            { id: "c1", booking_id: "b1", room_id: "room-a", period, booking: { ...booking, id: "b1" }, room: { unavailable_periods: [period] } },
            // booking edited to another room
            { id: "c2", booking_id: "b2", room_id: "room-a", period, booking: { ...booking, id: "b2", room_id: "room-b" }, room: { unavailable_periods: [period] } },
            // class removed from the schedule
            { id: "c3", booking_id: "b3", room_id: "room-a", period, booking: { ...booking, id: "b3" }, room: { unavailable_periods: [] } },
            // booking already cancelled: left to the reminder job
            { id: "c4", booking_id: "b4", room_id: "room-a", period, booking: { ...booking, id: "b4", room_id: "room-b", status: "cancelled" }, room: { unavailable_periods: [] } },
          ],
          error: null,
        },
        { data: [{ id: "c2" }], error: null },
        { data: [{ id: "c3" }], error: null },
      ],
      semester_settings: [{ data: semesterRows, error: null }],
    });

    const result = await liftStaleConflicts(client as unknown as Client, { note: "n", resolvedBy: null });

    expect(result.lifted).toBe(2);
    expect(result.bookingIds.sort()).toEqual(["b2", "b3"]);
    const updates = calls.filter((c) => c.table === "schedule_conflicts" && c.method === "update");
    expect(updates.map((c) => c.args[0])).toEqual([
      expect.objectContaining({ status: "lifted", resolved_room_id: "room-b" }),
      expect.objectContaining({ status: "lifted", resolved_room_id: null }),
    ]);
    const ids = calls.filter((c) => c.table === "schedule_conflicts" && c.method === "in").map((c) => c.args[1]);
    expect(ids).toEqual([["c2"], ["c3"]]);
  });

  it("does nothing when no semester is configured (cannot verify)", async () => {
    const { client, calls } = createSupabaseQueryMock({
      schedule_conflicts: [
        { data: [{ id: "c1", booking_id: "b1", room_id: "room-a", period: { day: 1, start: "10:00", end: "12:00" }, booking, room: { unavailable_periods: [] } }], error: null },
      ],
      semester_settings: [{ data: [], error: null }],
    });
    const result = await liftStaleConflicts(client as unknown as Client, { note: "n", resolvedBy: null });
    expect(result.lifted).toBe(0);
    expect(calls.some((c) => c.method === "update")).toBe(false);
  });
});
