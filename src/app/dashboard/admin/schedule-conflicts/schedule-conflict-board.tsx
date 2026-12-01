"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import { Loader2, MailCheck, MailWarning } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  resolveScheduleConflict,
  type ScheduleConflictRow,
} from "@/app/actions/schedule-conflicts";
import { toTaipeiTime } from "@/lib/utils";
import { formatConflictDeadline } from "@/lib/schedule-conflict-deadline";

const DAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];
const STATUS_LABEL: Record<ScheduleConflictRow["status"], string> = {
  open: "待處理",
  moved: "已改到替代空間",
  cancelled: "已取消",
  kept: "維持原借用",
  auto_cancelled: "逾期未處理，系統自動取消",
  lifted: "課表或預約已異動，衝突解除",
};

type Action = "move" | "cancel" | "keep";

function slot(row: ScheduleConflictRow) {
  if (!row.booking) return "（預約已刪除）";
  return `${format(toTaipeiTime(row.booking.start_time), "yyyy/MM/dd (EEE) HH:mm")}–${format(toTaipeiTime(row.booking.end_time), "HH:mm")}`;
}

export function ScheduleConflictBoard({
  open,
  closed,
}: {
  open: ScheduleConflictRow[];
  closed: ScheduleConflictRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"open" | "closed">("open");
  const [target, setTarget] = useState<{ row: ScheduleConflictRow; action: Action } | null>(null);
  const [roomId, setRoomId] = useState("");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [isPending, startTransition] = useTransition();

  const openAction = (row: ScheduleConflictRow, action: Action) => {
    setTarget({ row, action });
    setRoomId(row.alternatives[0]?.id ?? "");
    setNote("");
    setNotify(true);
  };

  const submit = () => {
    if (!target) return;
    const { row, action } = target;
    if (action === "move" && !roomId) {
      toast.error("請選擇替代空間");
      return;
    }
    if (action === "cancel" && !note.trim()) {
      toast.error("請填寫取消原因（會寄給借用人）");
      return;
    }
    startTransition(async () => {
      const input =
        action === "move"
          ? { action, roomId, note, notify }
          : action === "cancel"
            ? { action, note, notify }
            : { action, note };
      const result = await resolveScheduleConflict(row.id, input);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("已處理");
      setTarget(null);
      router.refresh();
    });
  };

  const rows = tab === "open" ? open : closed;

  return (
    <div className="space-y-4">
      <div className="inline-grid grid-cols-2 rounded-lg bg-muted p-1">
        <Button
          size="sm"
          variant={tab === "open" ? "secondary" : "ghost"}
          className={tab === "open" ? "bg-background shadow-xs" : ""}
          aria-pressed={tab === "open"}
          onClick={() => setTab("open")}
        >
          待處理（{open.length}）
        </Button>
        <Button
          size="sm"
          variant={tab === "closed" ? "secondary" : "ghost"}
          className={tab === "closed" ? "bg-background shadow-xs" : ""}
          aria-pressed={tab === "closed"}
          onClick={() => setTab("closed")}
        >
          已處理（{closed.length}）
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">
          {tab === "open" ? "目前沒有待處理的課表衝突" : "尚無處理紀錄"}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 text-left font-medium">空間 / 衝突課程</th>
                <th className="px-3 py-2 text-left font-medium">借用時段</th>
                <th className="px-3 py-2 text-left font-medium">借用人 / 事由</th>
                <th className="px-3 py-2 text-left font-medium">通知</th>
                <th className="px-3 py-2 text-left font-medium">
                  {tab === "open" ? "可用替代空間 / 處理" : "處理結果"}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{row.room?.name}</div>
                    <div className="text-xs text-muted-foreground">
                      週{DAY_NAMES[row.period.day]} {row.period.start}–{row.period.end}
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {slot(row)}
                    {row.booking && (
                      <div className="mt-1 flex gap-1">
                        <Badge variant="outline">
                          {row.booking.status === "approved"
                            ? "已核准"
                            : row.booking.status === "pending"
                              ? "待審核"
                              : row.booking.status === "cancelled_by_user"
                                ? "使用者已取消"
                                : row.booking.status}
                        </Badge>
                        {row.booking.recurrence_group_id && <Badge variant="outline">週期</Badge>}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 max-w-[220px]">
                    {row.booking?.user_name}
                    <span className="text-xs text-muted-foreground">（{row.booking?.department_name ?? "未設定單位"}）</span>
                    <div className="break-words text-xs text-muted-foreground">{row.booking?.purpose}</div>
                  </td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    {row.notified_at ? (
                      <span className="flex items-center gap-1 text-green-700 dark:text-green-400">
                        <MailCheck className="h-4 w-4" />
                        {format(toTaipeiTime(row.notified_at), "MM/dd HH:mm")}
                      </span>
                    ) : row.notify_error ? (
                      <span className="flex items-center gap-1 text-red-600" title={row.notify_error}>
                        <MailWarning className="h-4 w-4" />
                        寄送失敗
                      </span>
                    ) : (
                      <span className="text-muted-foreground">未通知</span>
                    )}
                    {row.reminder_week_at && (
                      <div className="text-muted-foreground">一週前提醒 {format(toTaipeiTime(row.reminder_week_at), "MM/dd")}</div>
                    )}
                    {row.reminder_day_at && (
                      <div className="text-muted-foreground">前一天提醒 {format(toTaipeiTime(row.reminder_day_at), "MM/dd")}</div>
                    )}
                    {tab === "open" && row.booking && (
                      <div className="text-muted-foreground">期限 {formatConflictDeadline(row.booking.start_time)}</div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {tab === "open" ? (
                      <div className="space-y-2">
                        <div className="text-xs text-muted-foreground">
                          {row.alternatives.length
                            ? row.alternatives.map((a) => a.name).join("、")
                            : "同時段無可用空間"}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size="sm"
                            onClick={() => openAction(row, "move")}
                            disabled={!row.alternatives.length || !row.booking || !["pending", "approved"].includes(row.booking.status)}
                          >
                            改到替代空間
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => openAction(row, "cancel")}
                            disabled={!row.booking || !["pending", "approved"].includes(row.booking.status)}
                          >
                            取消借用
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => openAction(row, "keep")}>
                            維持原借用
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1 text-xs">
                        <Badge variant="secondary">{STATUS_LABEL[row.status]}</Badge>
                        {row.resolved_room && <div>→ {row.resolved_room.name}</div>}
                        {row.resolution_note && <div className="text-muted-foreground">{row.resolution_note}</div>}
                        {row.resolved_at && (
                          <div className="text-muted-foreground">{format(toTaipeiTime(row.resolved_at), "yyyy/MM/dd HH:mm")}</div>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={target !== null} onOpenChange={(next) => !next && !isPending && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {target?.action === "move" ? "改到替代空間" : target?.action === "cancel" ? "取消借用" : "維持原借用"}
            </DialogTitle>
            <DialogDescription>
              {target && `${target.row.booking?.user_name}｜${slot(target.row)}｜${target.row.room?.name}`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {target?.action === "move" && (
              <div className="space-y-2">
                <Label>替代空間（同時段可借）</Label>
                <Select value={roomId} onValueChange={setRoomId}>
                  <SelectTrigger>
                    <SelectValue placeholder="選擇空間" />
                  </SelectTrigger>
                  <SelectContent>
                    {target.row.alternatives.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                        {a.room_code ? `（${a.room_code}）` : ""}
                        {a.capacity ? `・${a.capacity} 人` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="resolve-note">
                {target?.action === "cancel" ? "取消原因（必填，會寄給借用人）" : "說明（選填）"}
              </Label>
              <Textarea
                id="resolve-note"
                value={note}
                maxLength={1000}
                onChange={(e) => setNote(e.target.value)}
                placeholder={target?.action === "keep" ? "例如：已與授課老師協調，該週停課" : ""}
              />
            </div>
            {target?.action !== "keep" && (
              <div className="flex items-center gap-2">
                <Switch id="resolve-notify" checked={notify} onCheckedChange={setNotify} />
                <Label htmlFor="resolve-notify">Email 通知借用人</Label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={isPending}>
              返回
            </Button>
            <Button onClick={submit} disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              確認
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
