"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useUser } from "@/hooks/use-user";
import { countMyOpenScheduleConflicts } from "@/app/actions/my-schedule-conflicts";
import { StrongAlertDialog } from "@/components/strong-alert-dialog";

const MY_CONFLICTS_PATH = "/dashboard/my-conflicts";
const SEEN_KEY = "schedule-conflict-reminder-seen";

/**
 * After sign-in, a booker with unresolved class-schedule conflicts gets a
 * centred warning (once per browser session) pointing to the page where they
 * can move or cancel — so missing the email is no excuse.
 */
export function ConflictReminder() {
  const { user } = useUser();
  const pathname = usePathname();
  const router = useRouter();
  const [count, setCount] = useState(0);
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    try {
      if (sessionStorage.getItem(SEEN_KEY) === userId) return;
    } catch {
      // storage unavailable → just show it
    }
    let cancelled = false;
    countMyOpenScheduleConflicts()
      .then((n) => {
        if (!cancelled) setCount(n);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const dismiss = () => {
    try {
      if (userId) sessionStorage.setItem(SEEN_KEY, userId);
    } catch {
      // ignore
    }
    setCount(0);
  };

  if (!userId || count === 0 || pathname === MY_CONFLICTS_PATH) return null;

  return (
    <StrongAlertDialog
      open
      title="您有借用與上課課表衝突"
      confirmLabel="前往處理"
      onConfirm={() => {
        dismiss();
        router.push(MY_CONFLICTS_PATH);
      }}
      secondary={{ label: "稍後處理", onClick: dismiss }}
    >
      <p className="font-semibold">
        您有 {count} 筆借用的時段，原空間已排定上課，必須讓出。
      </p>
      <p className="mt-2">
        請在借用日前一天 23:59 前改借其他空間或取消；逾期未處理，系統將於借用當日自動取消。
      </p>
    </StrongAlertDialog>
  );
}
