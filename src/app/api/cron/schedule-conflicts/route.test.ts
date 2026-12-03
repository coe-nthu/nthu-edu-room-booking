import { beforeEach, describe, expect, it, vi } from "vitest";

const { runMock } = vi.hoisted(() => ({ runMock: vi.fn() }));
vi.mock("@/lib/server/schedule-conflict-reminders", () => ({
  runScheduleConflictReminders: runMock,
}));

const call = async (auth?: string) => {
  const { GET } = await import("@/app/api/cron/schedule-conflicts/route");
  return GET(new Request("https://example.com/api/cron/schedule-conflicts", {
    headers: auth ? { authorization: auth } : undefined,
  }));
};

describe("schedule-conflict cron route", () => {
  beforeEach(() => {
    runMock.mockReset();
    runMock.mockResolvedValue({ week: 1, day: 0, autoCancelled: 0, closedAlreadyCancelled: 0, mailFailed: 0 });
    vi.unstubAllEnvs();
  });

  it("refuses every request when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(runMock).not.toHaveBeenCalled();
  });

  it("refuses a wrong or missing secret", async () => {
    vi.stubEnv("CRON_SECRET", "0123456789abcdef0123456789abcdef");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect(runMock).not.toHaveBeenCalled();
  });

  it("runs the job with the right secret", async () => {
    vi.stubEnv("CRON_SECRET", "0123456789abcdef0123456789abcdef");
    const response = await call("Bearer 0123456789abcdef0123456789abcdef");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, week: 1 });
  });
});
