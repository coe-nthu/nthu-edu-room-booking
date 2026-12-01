import { CalendarX2 } from "lucide-react";
import { listMyScheduleConflicts } from "@/app/actions/my-schedule-conflicts";
import { CONFLICT_DISCLAIMER } from "@/lib/schedule-conflict-deadline";
import { MyConflictList } from "./my-conflict-list";

export const dynamic = "force-dynamic";

export default async function MyConflictsPage() {
  const conflicts = await listMyScheduleConflicts();

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2">
          <CalendarX2 className="h-6 w-6" />
          <h2 className="text-2xl font-bold tracking-tight">我的課表衝突</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          以下借用的時段，原空間已排定上課。請點選同時段仍可借用的空間直接改借（改借後需重新審核），或取消該筆借用。
        </p>
      </header>

      <section
        role="note"
        className="rounded-lg border-[3px] border-red-400 bg-red-50 p-4 text-sm text-red-950 dark:border-red-700 dark:bg-red-950/40 dark:text-red-50"
      >
        <h3 className="mb-1 font-semibold">注意事項</h3>
        <p>{CONFLICT_DISCLAIMER}</p>
      </section>

      <MyConflictList conflicts={conflicts} />
    </div>
  );
}
