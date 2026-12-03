import { describe, expect, it, vi } from "vitest";
import { createSupabaseQueryMock } from "@/test/supabase-query-mock";
import { runScheduleConflictReminders } from "@/lib/server/schedule-conflict-reminders";

type Client = NonNullable<Parameters<typeof runScheduleConflictReminders>[1]>;

describe("runScheduleConflictReminders", () => {
  it("does nothing (no reminder, no auto-cancel) when no semester is configured", async () => {
    const { client, calls } = createSupabaseQueryMock({
      semester_settings: [{ data: null, count: 0, error: null } as never],
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const summary = await runScheduleConflictReminders(new Date("2027-03-01T00:00:00Z"), client as unknown as Client);

    expect(summary).toMatchObject({ skippedNoSemester: true, autoCancelled: 0, week: 0, day: 0 });
    expect(calls.some((c) => c.table === "schedule_conflicts" || c.table === "bookings")).toBe(false);
  });

  it("stops instead of acting on stale data when semesters cannot be read", async () => {
    const { client } = createSupabaseQueryMock({
      semester_settings: [{ data: null, error: { message: "db down" } }],
    });
    await expect(runScheduleConflictReminders(new Date(), client as unknown as Client)).rejects.toThrow("db down");
  });
});
