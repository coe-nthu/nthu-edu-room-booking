import { describe, expect, it } from "vitest";
import {
  conflictDeadline,
  daysUntilBooking,
  formatConflictDeadline,
  planConflictReminder,
} from "@/lib/schedule-conflict-deadline";

// 2026-12-15 (二) 10:00 Taiwan = 02:00 UTC
const booking = "2026-12-15T02:00:00.000Z";
const at = (iso: string) => new Date(iso);
const state = (over: Partial<Parameters<typeof planConflictReminder>[0]> = {}) => ({
  created_at: "2026-12-01T03:00:00.000Z",
  reminder_week_at: null,
  reminder_day_at: null,
  booking_start: booking,
  ...over,
});

describe("schedule conflict deadline", () => {
  it("counts Taiwan calendar days, not 24h blocks", () => {
    // 12/14 23:30 Taiwan → booking is tomorrow
    expect(daysUntilBooking(booking, at("2026-12-14T15:30:00Z"))).toBe(1);
    // 12/15 00:10 Taiwan → today
    expect(daysUntilBooking(booking, at("2026-12-14T16:10:00Z"))).toBe(0);
    expect(daysUntilBooking(booking, at("2026-12-08T22:00:00Z"))).toBe(6);
  });

  it("deadline is 23:59:59 Taiwan on the day before", () => {
    expect(conflictDeadline(booking).toISOString()).toBe("2026-12-14T15:59:59.000Z");
    expect(formatConflictDeadline(booking)).toBe("12/14（一）23:59");
  });

  it("plans week → day → auto-cancel once each", () => {
    // daily job at 06:00 Taiwan (22:00 UTC the day before)
    expect(planConflictReminder(state(), at("2026-12-06T22:00:00Z"))).toBe(null); // 12/7: 8 days
    expect(planConflictReminder(state(), at("2026-12-07T22:00:00Z"))).toBe("week"); // 12/8: 7 days
    expect(planConflictReminder(state({ reminder_week_at: "x" }), at("2026-12-10T22:00:00Z"))).toBe(null);
    expect(planConflictReminder(state({ reminder_week_at: "x" }), at("2026-12-13T22:00:00Z"))).toBe("day"); // 12/14
    expect(planConflictReminder(state({ reminder_day_at: "x" }), at("2026-12-13T22:00:00Z"))).toBe(null);
    expect(planConflictReminder(state({ reminder_day_at: "x" }), at("2026-12-14T22:00:00Z"))).toBe("auto_cancel"); // 12/15
  });

  it("skips the week reminder on the day the conflict was registered", () => {
    const fresh = state({ created_at: "2026-12-09T01:00:00Z" }); // 12/9 09:00 Taiwan
    expect(planConflictReminder(fresh, at("2026-12-09T05:00:00Z"))).toBe(null);
    expect(planConflictReminder(fresh, at("2026-12-09T22:00:00Z"))).toBe("week"); // next morning
  });

  it("still sends the final reminder when the week one was missed", () => {
    expect(planConflictReminder(state(), at("2026-12-13T22:00:00Z"))).toBe("day");
  });
});
