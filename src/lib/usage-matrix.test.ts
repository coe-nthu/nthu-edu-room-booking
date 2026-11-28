import { describe, expect, it } from "vitest";
import { buildUsageMatrix, cellKey, usageMatrixToCsv, type UsageCell } from "@/lib/usage-matrix";

const rows: UsageCell[] = [
  { department_id: 7, department_name: "心理諮商系", room_id: "r1", room_name: "會議室", room_code: "A101", booking_count: 3, total_hours: 4.5 },
  { department_id: 7, department_name: "心理諮商系", room_id: "r2", room_name: "教室", room_code: null, booking_count: 1, total_hours: 2 },
  { department_id: 8, department_name: "特教系", room_id: "r1", room_name: "會議室", room_code: "A101", booking_count: 5, total_hours: 5 },
  { department_id: null, department_name: "未設定單位", room_id: "r2", room_name: "教室", room_code: null, booking_count: 2, total_hours: 3 },
];

describe("buildUsageMatrix", () => {
  const m = buildUsageMatrix(rows);

  it("totals rows, columns and the grand total", () => {
    expect(m.cells.get(cellKey("7", "r1"))).toEqual({ count: 3, hours: 4.5 });
    expect(m.rowTotals.get("7")).toEqual({ count: 4, hours: 6.5 });
    expect(m.colTotals.get("r1")).toEqual({ count: 8, hours: 9.5 });
    expect(m.grandTotal).toEqual({ count: 11, hours: 14.5 });
  });

  it("orders departments and rooms by usage", () => {
    expect(m.departments.map((d) => d.key)).toEqual(["8", "7", "none"]);
    expect(m.rooms.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("exports a BOM-prefixed CSV that Excel can open, with formula injection neutralised", () => {
    const csv = usageMatrixToCsv(
      buildUsageMatrix([{ ...rows[0], department_name: "=HYPERLINK(\"x\")" }]),
      "count",
    );
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("會議室（A101）");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.trim().split("\r\n").at(-1)).toBe("合計,3,3");
  });
});
