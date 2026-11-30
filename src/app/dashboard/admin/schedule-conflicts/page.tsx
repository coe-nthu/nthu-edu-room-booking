import { CalendarX2 } from "lucide-react";
import { listScheduleConflicts } from "@/app/actions/schedule-conflicts";
import { requireAdminPage } from "@/lib/server/admin-page";
import { ScheduleConflictBoard } from "./schedule-conflict-board";

export const dynamic = "force-dynamic";

export default async function ScheduleConflictsPage() {
  await requireAdminPage();
  const [open, closed] = await Promise.all([
    listScheduleConflicts("open"),
    listScheduleConflicts("closed"),
  ]);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2">
          <CalendarX2 className="h-6 w-6" />
          <h2 className="text-2xl font-bold tracking-tight">課表衝突處理</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          空間登記上課課表後，與既有借用重疊的時段會列在這裡。借用人會收到通知，可以自己在「我的課表衝突」頁改借或取消；
          系統會在借用前一週、前一天再寄提醒，逾期（借用日前一天 23:59）未處理的借用會在借用當天清晨自動取消。
          管理員也可以在這裡直接改到替代空間、取消，或在協調後維持原借用（維持後系統就不會自動取消）。
        </p>
      </header>
      <ScheduleConflictBoard open={open} closed={closed} />
    </div>
  );
}
