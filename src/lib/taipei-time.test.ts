import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { formatTaipeiSlot, toTaipeiWallClock } from "./taipei-time";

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

describe("formatTaipeiSlot", () => {
  it("renders the same fixed text on any runtime timezone", () => {
    // 2027-03-01 is a Monday; 00:00–01:30 Taiwan time.
    expect(formatTaipeiSlot("2027-02-28T16:00:00Z", "2027-02-28T17:30:00Z")).toBe("03/01 (一) 00:00–01:30");
    expect(formatTaipeiSlot("2027-03-06T10:05:00Z", "2027-03-06T15:59:00Z", { withYear: true })).toBe(
      "2027/03/06 (六) 18:05–23:59",
    );
  });
});
