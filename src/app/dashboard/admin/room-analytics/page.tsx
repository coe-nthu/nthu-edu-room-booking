import { requireAdminPage } from "@/lib/server/admin-page";
import {
  getRoomBookingStatistics,
  getRoomBookingStatisticsByDepartment,
  type RoomBookingStatistic,
} from "@/app/actions/admin-room-analytics";
import { RoomAnalyticsDashboard } from "@/app/dashboard/admin/room-analytics/room-analytics-dashboard";
import {
  UsageMatrixSection,
  type UsagePreset,
} from "@/app/dashboard/admin/room-analytics/usage-matrix";
import { createClient } from "@/utils/supabase/server";
import { getCurrentSemester, type SemesterSetting } from "@/utils/semester";
import { getTaipeiParts, toTaipeiDateString } from "@/lib/taipei-time";
import {
  Activity,
  Building2,
  CalendarDays,
  DoorOpen,
  Trophy,
} from "lucide-react";

function getTopRoom(stats: RoomBookingStatistic[]) {
  return stats.find((stat) => stat.total_booking_count > 0) ?? null;
}

function daysAgo(days: number) {
  return toTaipeiDateString(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

async function getUsagePresets(): Promise<{
  presets: UsagePreset[];
  initial: { from: string; to: string };
}> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("semester_settings")
    .select("*")
    .order("start_date", { ascending: true });
  const semesters = (data ?? []) as SemesterSetting[];
  const today = toTaipeiDateString(new Date());
  const year = getTaipeiParts(new Date()).year;

  const presets: UsagePreset[] = [];
  const current = getCurrentSemester(semesters);
  if (current) {
    presets.push({
      label: `本學期（${current.semester_name}）`,
      from: current.start_date.slice(0, 10),
      to: current.end_date.slice(0, 10),
    });
  }
  presets.push(
    { label: "近 30 天", from: daysAgo(30), to: today },
    { label: "近 90 天", from: daysAgo(90), to: today },
    { label: `${year} 年`, from: `${year}-01-01`, to: `${year}-12-31` },
  );

  return { presets, initial: { from: presets[0].from, to: presets[0].to } };
}

export default async function AdminRoomAnalyticsPage() {
  await requireAdminPage();
  const [stats, departmentRoomStats, usage] = await Promise.all([
    getRoomBookingStatistics(),
    getRoomBookingStatisticsByDepartment(),
    getUsagePresets(),
  ]);
  const totalBookings = stats.reduce(
    (total, stat) => total + stat.total_booking_count,
    0,
  );
  const recentBookings = stats.reduce(
    (total, stat) => total + stat.bookings_last_30_days,
    0,
  );
  const activeRooms = stats.filter((stat) => stat.is_active !== false).length;
  const topRoom = getTopRoom(stats);
  const departmentCount = new Set(
    departmentRoomStats.map((stat) => stat.department_id ?? "unknown"),
  ).size;
  const summaryItems = [
    {
      label: "總借用",
      value: totalBookings.toLocaleString("zh-TW"),
      detail: "已核准預約",
      icon: CalendarDays,
    },
    {
      label: "近 30 天",
      value: recentBookings.toLocaleString("zh-TW"),
      detail: "近期使用量",
      icon: Activity,
    },
    {
      label: "啟用空間",
      value: activeRooms.toLocaleString("zh-TW"),
      detail: `共 ${stats.length} 間`,
      icon: DoorOpen,
    },
    {
      label: "借用單位",
      value: departmentCount.toLocaleString("zh-TW"),
      detail: "有借用紀錄",
      icon: Building2,
    },
    {
      label: "最常借用",
      value: topRoom?.room_name ?? "尚無資料",
      detail: topRoom ? `${topRoom.total_booking_count} 次` : "無借用紀錄",
      icon: Trophy,
    },
  ];

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">借用統計</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          切換分析維度並組合篩選條件，快速找到需要的空間使用資料。
        </p>
      </header>

      <section
        aria-label="統計摘要"
        className="grid overflow-hidden rounded-xl border bg-card shadow-xs sm:grid-cols-2 xl:grid-cols-5"
      >
        {summaryItems.map((item) => {
          const Icon = item.icon;

          return (
            <div
              key={item.label}
              className="flex min-w-0 items-center gap-3 border-b p-4 last:border-b-0 sm:nth-[2n+1]:border-r sm:nth-last-[-n+2]:border-b-0 xl:border-r xl:border-b-0 xl:last:border-r-0"
            >
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </p>
                <p className="truncate text-lg font-semibold tabular-nums">
                  {item.value}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {item.detail}
                </p>
              </div>
            </div>
          );
        })}
      </section>

      <UsageMatrixSection presets={usage.presets} initial={usage.initial} />

      <RoomAnalyticsDashboard
        roomStats={stats}
        departmentRoomStats={departmentRoomStats}
      />
    </div>
  );
}
