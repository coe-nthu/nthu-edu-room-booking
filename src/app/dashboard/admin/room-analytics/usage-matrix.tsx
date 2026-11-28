"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { Download, Grid3x3, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getRoomUsageMatrix } from "@/app/actions/admin-room-analytics";
import {
  buildUsageMatrix,
  cellKey,
  usageMatrixToCsv,
  type UsageCell,
  type UsageMetric,
} from "@/lib/usage-matrix";

export type UsagePreset = { label: string; from: string; to: string };

/** 借用統計：單位 × 空間 交叉矩陣（可選日期區間、次數/時數、匯出 CSV）. */
export function UsageMatrixSection({
  presets,
  initial,
}: {
  presets: UsagePreset[];
  initial: { from: string; to: string };
}) {
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [metric, setMetric] = useState<UsageMetric>("count");
  const [rows, setRows] = useState<UsageCell[]>([]);
  const [loadedRange, setLoadedRange] = useState<{ from: string; to: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const load = useCallback((nextFrom: string, nextTo: string) => {
    startTransition(async () => {
      const result = await getRoomUsageMatrix(nextFrom, nextTo);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setRows(result.rows);
      setLoadedRange({ from: nextFrom, to: nextTo });
    });
  }, []);

  useEffect(() => {
    load(initial.from, initial.to);
  }, [initial.from, initial.to, load]);

  const matrix = useMemo(() => buildUsageMatrix(rows), [rows]);
  const pick = (value?: { count: number; hours: number }) =>
    value ? (metric === "count" ? value.count : value.hours) : 0;
  const maxCell = useMemo(
    () => Math.max(1, ...[...matrix.cells.values()].map((v) => (metric === "count" ? v.count : v.hours))),
    [matrix, metric],
  );

  const exportCsv = () => {
    if (!loadedRange) return;
    const blob = new Blob([usageMatrixToCsv(matrix, metric)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `借用統計_單位x空間_${metric === "count" ? "次數" : "時數"}_${loadedRange.from}_${loadedRange.to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-labelledby="usage-matrix-title"
      className="overflow-hidden rounded-xl border bg-card shadow-xs"
    >
      <div className="space-y-4 border-b bg-muted/30 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Grid3x3 className="size-4 text-primary" aria-hidden="true" />
            <h2 id="usage-matrix-title" className="font-semibold">
              單位 × 空間 交叉統計
            </h2>
          </div>
          <p className="text-sm text-muted-foreground">
            只計算已核准的預約；「單位」為預約當下申請人所屬單位。
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="usage-from">開始日期</Label>
            <Input
              id="usage-from"
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="w-[160px] bg-background"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="usage-to">結束日期</Label>
            <Input
              id="usage-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="w-[160px] bg-background"
            />
          </div>
          <Button onClick={() => load(from, to)} disabled={isPending || !from || !to}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            查詢
          </Button>
          <div className="flex flex-wrap gap-1">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant="outline"
                onClick={() => {
                  setFrom(preset.from);
                  setTo(preset.to);
                  load(preset.from, preset.to);
                }}
                disabled={isPending}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid grid-cols-2 rounded-lg bg-muted p-1" aria-label="統計單位">
            {(["count", "hours"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={metric === value ? "secondary" : "ghost"}
                className={metric === value ? "bg-background shadow-xs" : ""}
                aria-pressed={metric === value}
                onClick={() => setMetric(value)}
              >
                {value === "count" ? "借用次數" : "借用時數"}
              </Button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!loadedRange || matrix.departments.length === 0}
          >
            <Download className="mr-2 h-4 w-4" />
            匯出 CSV（Excel）
          </Button>
        </div>
      </div>

      {loadedRange && matrix.departments.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted-foreground">
          {loadedRange.from} ～ {loadedRange.to} 沒有已核准的借用紀錄
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" aria-busy={isPending}>
            <caption className="sr-only">
              單位 × 空間 {metric === "count" ? "借用次數" : "借用時數"}
            </caption>
            <thead>
              <tr className="border-b bg-muted/40">
                <th scope="col" className="sticky left-0 z-10 bg-muted/90 px-3 py-2 text-left font-medium whitespace-nowrap">
                  單位 \ 空間
                </th>
                {matrix.rooms.map((room) => (
                  <th key={room.id} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                    {room.name}
                    {room.code && <span className="block text-xs font-normal text-muted-foreground">{room.code}</span>}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-semibold whitespace-nowrap">合計</th>
              </tr>
            </thead>
            <tbody>
              {matrix.departments.map((department) => (
                <tr key={department.key} className="border-b last:border-b-0 hover:bg-muted/20">
                  <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-medium whitespace-nowrap">
                    {department.name}
                  </th>
                  {matrix.rooms.map((room) => {
                    const value = pick(matrix.cells.get(cellKey(department.key, room.id)));
                    return (
                      <td
                        key={room.id}
                        className="px-3 py-2 text-right tabular-nums"
                        style={
                          value
                            ? { backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round(4 + (value / maxCell) * 14)}%, transparent)` }
                            : undefined
                        }
                      >
                        {value || <span className="text-muted-foreground/50">–</span>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">
                    {pick(matrix.rowTotals.get(department.key))}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/40 font-semibold">
                <th scope="row" className="sticky left-0 z-10 bg-muted/90 px-3 py-2 text-left">合計</th>
                {matrix.rooms.map((room) => (
                  <td key={room.id} className="px-3 py-2 text-right tabular-nums">
                    {pick(matrix.colTotals.get(room.id))}
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums">{pick(matrix.grandTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
