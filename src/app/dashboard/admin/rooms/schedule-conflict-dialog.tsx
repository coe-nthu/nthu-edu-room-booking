"use client"

import { format } from "date-fns"
import { AlertTriangle, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { ScheduleConflict } from "@/lib/server/schedule-conflicts"
import { toTaipeiTime } from "@/lib/utils"

const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"]

export type ConflictChoice = "notify" | "record"

/** Shown when a saved class schedule collides with existing bookings (需求 7). */
export function ScheduleConflictDialog({
  open,
  conflicts,
  isSaving,
  onChoose,
  onCancel,
}: {
  open: boolean
  conflicts: ScheduleConflict[]
  isSaving: boolean
  onChoose: (choice: ConflictChoice) => void
  onCancel: () => void
}) {
  const bookers = new Set(conflicts.map((c) => c.booking.user_id)).size

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !isSaving && onCancel()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            課表與既有借用衝突
          </DialogTitle>
          <DialogDescription>
            新的上課時段與 {conflicts.length} 筆已登記的借用重疊（{bookers} 位借用人）。
            建議「儲存並通知借用人」，之後可到「課表衝突處理」頁改到替代空間、取消或標記已協調。
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 text-left font-medium">借用時段</th>
                <th className="px-3 py-2 text-left font-medium">借用人 / 單位</th>
                <th className="px-3 py-2 text-left font-medium">事由</th>
                <th className="px-3 py-2 text-left font-medium">衝突課程</th>
                <th className="px-3 py-2 text-left font-medium">同時段可用空間</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.map((c) => (
                <tr key={`${c.booking.id}-${c.period.day}-${c.period.start}`} className="border-t align-top">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {format(toTaipeiTime(c.booking.start_time), "yyyy/MM/dd (EEE) HH:mm")}–
                    {format(toTaipeiTime(c.booking.end_time), "HH:mm")}
                    <div className="mt-1 flex gap-1">
                      <Badge variant={c.booking.status === "approved" ? "default" : "secondary"}>
                        {c.booking.status === "approved" ? "已核准" : "待審核"}
                      </Badge>
                      {c.booking.recurrence_group_id && <Badge variant="outline">週期</Badge>}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {c.booking.user_name}
                    <div className="text-xs text-muted-foreground">{c.booking.department_name ?? "未設定單位"}</div>
                  </td>
                  <td className="px-3 py-2 max-w-[180px] break-words">{c.booking.purpose}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    週{DAY_NAMES[c.period.day]} {c.period.start}–{c.period.end}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {c.alternatives.length
                      ? c.alternatives.map((a) => a.name).join("、")
                      : <span className="text-muted-foreground">無</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onCancel} disabled={isSaving}>
            返回修改
          </Button>
          <Button variant="secondary" onClick={() => onChoose("record")} disabled={isSaving}>
            僅儲存（稍後再通知）
          </Button>
          <Button onClick={() => onChoose("notify")} disabled={isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            儲存並通知借用人
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
