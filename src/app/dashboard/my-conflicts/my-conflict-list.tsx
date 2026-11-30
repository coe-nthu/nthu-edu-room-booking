"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  cancelMyConflictBooking,
  moveMyConflictBooking,
  type MyScheduleConflict,
} from "@/app/actions/my-schedule-conflicts";
import { formatConflictDeadline } from "@/lib/schedule-conflict-deadline";

const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];
const COLLAPSED_COUNT = 12;

function formatSlot(start: string, end: string) {
  const fmt = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false, ...options });
  return `${fmt(start, { month: "2-digit", day: "2-digit", weekday: "short" })} ${fmt(start, { hour: "2-digit", minute: "2-digit" })}–${fmt(end, { hour: "2-digit", minute: "2-digit" })}`;
}

type Pending =
  | { kind: "move"; conflict: MyScheduleConflict; roomId: string; roomName: string }
  | { kind: "cancel"; conflict: MyScheduleConflict };

export function MyConflictList({ conflicts }: { conflicts: MyScheduleConflict[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [isRunning, startTransition] = useTransition();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  if (conflicts.length === 0) {
    return (
      <p className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">
        您目前沒有需要處理的課表衝突。
      </p>
    );
  }

  const confirm = () => {
    if (!pending) return;
    startTransition(async () => {
      const result =
        pending.kind === "move"
          ? await moveMyConflictBooking(pending.conflict.bookingId, pending.roomId)
          : await cancelMyConflictBooking(pending.conflict.bookingId);
      if (result.ok) {
        toast.success(pending.kind === "move" ? `已改借「${pending.roomName}」` : "已取消此筆借用");
        setPending(null);
        router.refresh();
      } else {
        toast.error(result.error);
        setPending(null);
        router.refresh();
      }
    });
  };

  return (
    <>
      <ul className="space-y-4" aria-label="課表衝突列表">
        {conflicts.map((conflict) => (
          <li key={conflict.bookingId} className="space-y-3 rounded-xl border bg-card p-4" data-testid="my-conflict">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-semibold">
                  {conflict.room.name}
                  {conflict.room.room_code ? `（${conflict.room.room_code}）` : ""}
                </div>
                <div className="text-sm">{formatSlot(conflict.start_time, conflict.end_time)}</div>
                <div className="text-xs text-muted-foreground">
                  與上課時段
                  {conflict.periods.map((p) => ` 週${DAY_NAMES[p.day]} ${p.start}–${p.end}`).join("、")} 重疊
                  {conflict.purpose ? `；事由：${conflict.purpose}` : ""}
                </div>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Badge variant="outline">{conflict.status === "approved" ? "已核准" : "待審核"}</Badge>
                <span className={`text-sm font-semibold ${conflict.overdue ? "text-red-600" : "text-amber-700 dark:text-amber-400"}`}>
                  {conflict.overdue
                    ? "已超過處理期限，請立即處理"
                    : `處理期限：${formatConflictDeadline(conflict.start_time)}`}
                </span>
              </div>
            </div>

            <div>
              <div className="mb-2 text-sm font-medium">
                同時段可改借的空間（{conflict.alternatives.length} 間）
              </div>
              {conflict.alternatives.length === 0 ? (
                <p className="text-sm text-muted-foreground">同時段沒有可借用的空間，請取消此筆借用或聯絡院辦。</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(expanded.has(conflict.bookingId)
                    ? conflict.alternatives
                    : conflict.alternatives.slice(0, COLLAPSED_COUNT)
                  ).map((room) => (
                    <Button
                      key={room.id}
                      size="sm"
                      variant="outline"
                      disabled={isRunning}
                      onClick={() =>
                        setPending({ kind: "move", conflict, roomId: room.id, roomName: room.name })
                      }
                    >
                      {room.name}
                      {room.room_code ? `（${room.room_code}）` : ""}
                      {room.capacity ? ` · ${room.capacity} 人` : ""}
                    </Button>
                  ))}
                  {!expanded.has(conflict.bookingId) && conflict.alternatives.length > COLLAPSED_COUNT && (
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => setExpanded((prev) => new Set(prev).add(conflict.bookingId))}
                    >
                      顯示全部 {conflict.alternatives.length} 間
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="destructive"
                disabled={isRunning}
                onClick={() => setPending({ kind: "cancel", conflict })}
              >
                取消此筆借用
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <AlertDialog open={!!pending} onOpenChange={(open) => !open && !isRunning && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.kind === "move" ? "確認改借" : "確認取消借用"}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending &&
                (pending.kind === "move"
                  ? `將 ${formatSlot(pending.conflict.start_time, pending.conflict.end_time)} 的借用從「${pending.conflict.room.name}」改到「${pending.roomName}」，時間不變。`
                  : `取消 ${formatSlot(pending.conflict.start_time, pending.conflict.end_time)} 在「${pending.conflict.room.name}」的借用？取消後無法復原。`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRunning}>返回</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRunning}
              onClick={(event) => {
                event.preventDefault();
                confirm();
              }}
            >
              {isRunning && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              確認
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
