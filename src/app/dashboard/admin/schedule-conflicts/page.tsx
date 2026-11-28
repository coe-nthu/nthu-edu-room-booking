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
          空間登記上課課表後，與既有借用重疊的時段會列在這裡。可改到同時段的替代空間、取消並通知借用人，或在協調後維持原借用。
        </p>
      </header>
      <ScheduleConflictBoard open={open} closed={closed} />
    </div>
  );
}
