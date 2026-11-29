import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { toTaipeiWallClock } from "./taipei-time";

// Runs under several TZs in CI/run-all; the output must never depend on it.
describe("toTaipeiWallClock", () => {
  it("formats an instant as Taiwan wall-clock time", () => {
    expect(format(toTaipeiWallClock("2026-11-29T16:30:00Z"), "yyyy/MM/dd HH:mm")).toBe("2026/11/30 00:30");
    expect(format(toTaipeiWallClock("2026-11-29T03:05:00Z"), "yyyy/MM/dd HH:mm")).toBe("2026/11/29 11:05");
  });

  it("keeps date-only semester values on the same calendar day", () => {
    expect(format(toTaipeiWallClock("2026-09-01"), "yyyy/MM/dd")).toBe("2026/09/01");
    expect(format(toTaipeiWallClock("2027-01-31"), "MM/dd")).toBe("01/31");
  });
});
