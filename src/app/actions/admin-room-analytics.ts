"use server";

import { z } from "zod";
import { taipeiMidnight } from "@/lib/taipei-time";
import type { UsageCell } from "@/lib/usage-matrix";

import { createServiceClient } from "@/utils/supabase/service";
import { requireAdmin as requireAdminContext } from "@/lib/server/auth";

export type RoomBookingStatistic = {
  room_id: string;
  room_name: string;
  room_code: string | null;
  floor: string | null;
  room_type: string | null;
  is_active: boolean | null;
  total_booking_count: number;
  bookings_last_30_days: number;
  bookings_last_90_days: number;
  average_bookings_per_month: number;
  first_booked_at: string | null;
  last_booked_at: string | null;
  most_booked_weekday: string | null;
  most_booked_weekday_count: number;
};

export type DepartmentRoomBookingStatistic = RoomBookingStatistic & {
  department_id: number | null;
  department_name: string;
};

// The statistics views are readable by the service role only; check the
// caller is an admin first.
async function requireAdmin() {
  await requireAdminContext();
  return createServiceClient();
}

export async function getRoomBookingStatistics(): Promise<
  RoomBookingStatistic[]
> {
  const supabase = await requireAdmin();

  const { data, error } = await supabase
    .from("room_booking_statistics")
    .select("*")
    .order("total_booking_count", { ascending: false })
    .order("room_name", { ascending: true });

  if (error) {
    console.error("Error fetching room booking statistics:", error);
    return [];
  }

  return data as RoomBookingStatistic[];
}

export async function getRoomBookingStatisticsByDepartment(): Promise<
  DepartmentRoomBookingStatistic[]
> {
  const supabase = await requireAdmin();

  const { data, error } = await supabase
    .from("room_booking_statistics_by_department")
    .select("*")
    .order("department_name", { ascending: true })
    .order("total_booking_count", { ascending: false })
    .order("room_name", { ascending: true });

  if (error) {
    console.error("Error fetching department room booking statistics:", error);
    return [];
  }

  return data as DepartmentRoomBookingStatistic[];
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Department × room usage between two Taiwan calendar dates (inclusive).
 * Returns an error object instead of throwing so the message reaches the UI.
 */
export async function getRoomUsageMatrix(
  from: string,
  to: string,
): Promise<{ ok: true; rows: UsageCell[] } | { ok: false; error: string }> {
  const supabase = await requireAdmin();

  const parsed = z.object({ from: dateSchema, to: dateSchema }).safeParse({ from, to });
  if (!parsed.success || parsed.data.from > parsed.data.to) {
    return { ok: false, error: "日期區間不正確" };
  }

  const [fy, fm, fd] = parsed.data.from.split("-").map(Number);
  const [ty, tm, td] = parsed.data.to.split("-").map(Number);
  const { data, error } = await supabase.rpc("admin_room_usage_matrix", {
    p_from: taipeiMidnight(fy, fm, fd).toISOString(),
    p_to: taipeiMidnight(ty, tm, td + 1).toISOString(),
  });

  if (error) {
    console.error("Error fetching room usage matrix:", error);
    return { ok: false, error: "讀取統計失敗" };
  }

  return { ok: true, rows: (data ?? []) as UsageCell[] };
}
