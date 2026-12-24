"use client"

import { useEffect, useState } from "react"
import { format } from "date-fns"
import { Mail } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  getMaintenanceNotifications,
  type MaintenanceNotification,
} from "@/app/actions/maintenance"
import { toTaipeiTime } from "@/lib/utils"

const EVENT_LABELS: Record<string, string> = {
  created: "已受理",
  pending: "待處理",
  processing: "處理中",
  completed: "已完成",
  rejected: "已駁回",
}

function eventLabel(event: string) {
  if (event === "created") return EVENT_LABELS.created
  const status = event.split(":")[1]
  return EVENT_LABELS[status] ?? event
}

const STATUS_STYLE: Record<MaintenanceNotification["status"], string> = {
  sent: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  sending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
  failed: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  skipped: "bg-muted text-muted-foreground",
}

const STATUS_LABEL: Record<MaintenanceNotification["status"], string> = {
  sent: "已寄出",
  sending: "寄送中",
  failed: "寄送失敗",
  skipped: "略過",
}

/** Email notifications sent for one maintenance request (需求 8). */
export function NotificationHistory({
  requestId,
  refreshKey,
  hasEmail,
}: {
  requestId: string
  refreshKey: number
  hasEmail: boolean
}) {
  const [items, setItems] = useState<MaintenanceNotification[] | null>(null)

  useEffect(() => {
    let cancelled = false
    getMaintenanceNotifications(requestId)
      .then((data) => {
        if (!cancelled) setItems(data)
      })
      .catch(() => {
        if (!cancelled) setItems([])
      })
    return () => {
      cancelled = true
    }
  }, [requestId, refreshKey])

  return (
    <div className="space-y-2">
      <h4 className="flex items-center gap-2 text-sm font-semibold">
        <Mail className="h-4 w-4" />
        Email 通知紀錄
      </h4>
      {!hasEmail && (
        <p className="text-xs text-muted-foreground">此案件沒有填寫 email，無法通知報修人。</p>
      )}
      {items === null ? (
        <p className="text-xs text-muted-foreground">載入中…</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">尚無通知紀錄</p>
      ) : (
        <ul className="space-y-1 text-xs">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                {format(toTaipeiTime(item.created_at), "MM/dd HH:mm")}
              </span>
              <span>{eventLabel(item.event)}</span>
              <span className="text-muted-foreground">
                → {item.recipient_kind === "admin" ? "收件人員" : "報修人"} {item.recipient}
              </span>
              <Badge variant="secondary" className={STATUS_STYLE[item.status]}>
                {STATUS_LABEL[item.status]}
              </Badge>
              {item.error && <span className="text-red-600">{item.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
