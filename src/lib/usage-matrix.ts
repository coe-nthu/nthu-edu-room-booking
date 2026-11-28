/** Department × room usage matrix (借用統計：單位 × 空間). */
export type UsageCell = {
  department_id: number | null;
  department_name: string;
  room_id: string;
  room_name: string;
  room_code: string | null;
  booking_count: number;
  total_hours: number;
};

export type UsageMetric = "count" | "hours";

export type UsageMatrix = {
  departments: { key: string; name: string }[];
  rooms: { id: string; name: string; code: string | null }[];
  cells: Map<string, { count: number; hours: number }>;
  rowTotals: Map<string, { count: number; hours: number }>;
  colTotals: Map<string, { count: number; hours: number }>;
  grandTotal: { count: number; hours: number };
};

export const cellKey = (departmentKey: string, roomId: string) =>
  `${departmentKey}|${roomId}`;

export const departmentKey = (id: number | null) => (id === null ? "none" : String(id));

function add(
  map: Map<string, { count: number; hours: number }>,
  key: string,
  count: number,
  hours: number,
) {
  const current = map.get(key) ?? { count: 0, hours: 0 };
  map.set(key, { count: current.count + count, hours: current.hours + hours });
}

const round1 = (value: number) => Math.round(value * 10) / 10;

export function buildUsageMatrix(rows: UsageCell[]): UsageMatrix {
  const departments = new Map<string, string>();
  const rooms = new Map<string, { id: string; name: string; code: string | null }>();
  const cells = new Map<string, { count: number; hours: number }>();
  const rowTotals = new Map<string, { count: number; hours: number }>();
  const colTotals = new Map<string, { count: number; hours: number }>();
  const grandTotal = { count: 0, hours: 0 };

  for (const row of rows) {
    const dKey = departmentKey(row.department_id);
    const hours = Number(row.total_hours) || 0;
    const count = Number(row.booking_count) || 0;
    departments.set(dKey, row.department_name);
    rooms.set(row.room_id, { id: row.room_id, name: row.room_name, code: row.room_code });
    add(cells, cellKey(dKey, row.room_id), count, hours);
    add(rowTotals, dKey, count, hours);
    add(colTotals, row.room_id, count, hours);
    grandTotal.count += count;
    grandTotal.hours += hours;
  }

  for (const map of [cells, rowTotals, colTotals]) {
    for (const [key, value] of map) map.set(key, { ...value, hours: round1(value.hours) });
  }
  grandTotal.hours = round1(grandTotal.hours);

  const byTotalDesc =
    (totals: Map<string, { count: number }>) =>
    (a: { key?: string; id?: string; name: string }, b: { key?: string; id?: string; name: string }) =>
      (totals.get((b.key ?? b.id)!)?.count ?? 0) - (totals.get((a.key ?? a.id)!)?.count ?? 0) ||
      a.name.localeCompare(b.name, "zh-Hant");

  return {
    departments: [...departments]
      .map(([key, name]) => ({ key, name }))
      .sort(byTotalDesc(rowTotals)),
    rooms: [...rooms.values()].sort(byTotalDesc(colTotals)),
    cells,
    rowTotals,
    colTotals,
    grandTotal,
  };
}

function csvField(value: string | number) {
  const text = String(value);
  // Prevent spreadsheet formula injection and quote special characters.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** CSV with a UTF-8 BOM so Excel opens the Chinese text correctly. */
export function usageMatrixToCsv(matrix: UsageMatrix, metric: UsageMetric) {
  const pick = (value?: { count: number; hours: number }) =>
    value ? (metric === "count" ? value.count : value.hours) : 0;
  const header = [
    "單位 \\ 空間",
    ...matrix.rooms.map((room) => (room.code ? `${room.name}（${room.code}）` : room.name)),
    "合計",
  ];
  const lines = [header.map(csvField).join(",")];
  for (const department of matrix.departments) {
    lines.push(
      [
        department.name,
        ...matrix.rooms.map((room) => pick(matrix.cells.get(cellKey(department.key, room.id)))),
        pick(matrix.rowTotals.get(department.key)),
      ]
        .map(csvField)
        .join(","),
    );
  }
  lines.push(
    ["合計", ...matrix.rooms.map((room) => pick(matrix.colTotals.get(room.id))), pick(matrix.grandTotal)]
      .map(csvField)
      .join(","),
  );
  return `﻿${lines.join("\r\n")}\r\n`;
}
