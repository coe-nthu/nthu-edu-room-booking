import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { toTaipeiTime } from "@/lib/utils";

describe("toTaipeiTime", () => {
  it("keeps Taiwan midnight on the right day (no hour 24 roll-over)", () => {
    // 2026-12-02 00:15 in Taiwan.
    expect(format(toTaipeiTime("2026-12-01T16:15:00.000Z"), "yyyy/MM/dd HH:mm")).toBe("2026/12/02 00:15");
    expect(format(toTaipeiTime(new Date("2026-12-01T16:00:00.000Z")), "yyyy/MM/dd HH:mm")).toBe("2026/12/02 00:00");
  });

  it("converts ordinary times to Taiwan wall-clock time", () => {
    expect(format(toTaipeiTime("2026-12-01T03:05:00.000Z"), "yyyy/MM/dd HH:mm")).toBe("2026/12/01 11:05");
  });
});
