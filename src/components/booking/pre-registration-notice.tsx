import { CalendarClock } from "lucide-react";
import { PRE_REGISTRATION_NOTICE } from "@/utils/semester";

/** Blue "預登記" notice for dates in a semester that has not started yet. */
export function PreRegistrationNotice({ className = "", testId = "pre-registration-notice" }: { className?: string; testId?: string }) {
  return (
    <div
      role="note"
      data-testid={testId}
      className={`flex gap-2 rounded-lg border-2 border-sky-400 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-50 ${className}`}
    >
      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
      <p>
        <strong>預登記提醒：</strong>
        {PRE_REGISTRATION_NOTICE}
      </p>
    </div>
  );
}
