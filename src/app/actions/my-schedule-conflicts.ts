"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServiceClient } from "@/utils/supabase/service";
import { AuthError, getAuthContext, requireApprovedUser, requireUser } from "@/lib/server/auth";
import {
  cancelConflictBooking,
  closeBookingConflicts,
  findAlternativeRooms,
  moveConflictBooking,
  type AlternativeRoom,
  type ConflictBooking,
} from "@/lib/server/schedule-conflicts";
import type { UnavailablePeriod } from "@/lib/booking-validation";
import { conflictDeadline } from "@/lib/schedule-conflict-deadline";

const MY_CONFLICTS_PATH = "/dashboard/my-conflicts";
const BOOKING_COLUMNS =
  "id, user_id, room_id, start_time, end_time, status, purpose, recurrence_group_id";
const uuid = z.string().uuid();

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type MyScheduleConflict = {
  bookingId: string;
  room: { id: string; name: string; room_code: string | null };
  periods: UnavailablePeriod[];
  start_time: string;
  end_time: string;
  status: string;
  purpose: string | null;
  deadline: string;
  overdue: boolean;
  alternatives: AlternativeRoom[];
};

/** The signed-in user's open conflicts with an upcoming booking (0 for visitors). */
export async function countMyOpenScheduleConflicts(): Promise<number> {
  const ctx = await getAuthContext();
  if (!ctx) return 0;
  const client = createServiceClient();
  const { data } = await client
    .from("schedule_conflicts")
    .select("booking_id, booking:bookings!inner (user_id, status, end_time)")
    .eq("status", "open")
    .eq("booking.user_id", ctx.user.id)
    .in("booking.status", ["pending", "approved"])
    .gt("booking.end_time", new Date().toISOString());
  return new Set((data ?? []).map((row) => row.booking_id)).size;
}

/** One entry per booking (a booking may collide with several class periods). */
export async function listMyScheduleConflicts(): Promise<MyScheduleConflict[]> {
  const { user } = await requireUser();
  const client = createServiceClient();
  const now = new Date();

  const { data: conflicts } = await client
    .from("schedule_conflicts")
    .select("booking_id, room_id, period")
    .eq("status", "open");
  const bookingIds = [...new Set((conflicts ?? []).map((c) => c.booking_id))];
  if (bookingIds.length === 0) return [];

  const { data: bookings } = await client
    .from("bookings")
    .select(BOOKING_COLUMNS)
    .in("id", bookingIds)
    .eq("user_id", user.id)
    .in("status", ["pending", "approved"])
    .gt("end_time", now.toISOString())
    .order("start_time", { ascending: true });
  const mine = (bookings ?? []) as ConflictBooking[];
  if (mine.length === 0) return [];

  const roomIds = [...new Set(mine.map((b) => b.room_id))];
  const { data: rooms } = await client.from("rooms").select("id, name, room_code").in("id", roomIds);
  const roomById = new Map((rooms ?? []).map((r) => [r.id, r]));

  const result: MyScheduleConflict[] = [];
  for (const roomId of roomIds) {
    const list = mine.filter((b) => b.room_id === roomId);
    // Every free room (not just a few) so the booker can choose.
    const alternatives = await findAlternativeRooms(client, roomId, list, undefined, 1000);
    for (const booking of list) {
      const deadline = conflictDeadline(booking.start_time);
      result.push({
        bookingId: booking.id,
        room: roomById.get(roomId) ?? { id: roomId, name: "（未知空間）", room_code: null },
        periods: (conflicts ?? [])
          .filter((c) => c.booking_id === booking.id)
          .map((c) => c.period as UnavailablePeriod),
        start_time: booking.start_time,
        end_time: booking.end_time,
        status: booking.status,
        purpose: booking.purpose,
        deadline: deadline.toISOString(),
        overdue: deadline.getTime() < now.getTime(),
        alternatives: alternatives.get(booking.id) ?? [],
      });
    }
  }
  return result.sort((a, b) => a.start_time.localeCompare(b.start_time));
}

/**
 * Moving books another room, so it needs an approved account (same as any new
 * booking); cancelling or viewing one's own booking only needs to be signed in.
 */
async function loadMyConflictBooking(bookingId: string, options: { approved: boolean }) {
  let user;
  try {
    ({ user } = options.approved ? await requireApprovedUser() : await requireUser());
  } catch (err) {
    if (err instanceof AuthError && err.status === 403) return { error: err.message } as const;
    throw err;
  }
  if (!uuid.safeParse(bookingId).success) return { error: "找不到此預約" } as const;
  const client = createServiceClient();
  const { data: booking } = await client
    .from("bookings")
    .select(BOOKING_COLUMNS)
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking || booking.user_id !== user.id) return { error: "找不到此預約" } as const;
  const { count } = await client
    .from("schedule_conflicts")
    .select("id", { count: "exact", head: true })
    .eq("booking_id", bookingId)
    .eq("status", "open");
  if (!count) return { error: "此衝突已處理" } as const;
  if (new Date(booking.end_time).getTime() <= Date.now()) return { error: "此借用時段已結束" } as const;
  return { client, user, booking: booking as ConflictBooking } as const;
}

/** The booker moves their own conflicting booking to a free room at the same time. */
export async function moveMyConflictBooking(bookingId: string, roomId: string): Promise<Result<{ roomName: string }>> {
  const loaded = await loadMyConflictBooking(bookingId, { approved: true });
  if ("error" in loaded) return { ok: false, error: loaded.error as string };
  if (!uuid.safeParse(roomId).success) return { ok: false, error: "替代空間不可用" };
  const { client, user, booking } = loaded;

  const moved = await moveConflictBooking(client, booking, roomId, { byAdmin: false });
  if (!moved.ok) return moved;
  await closeBookingConflicts(client, booking.id, {
    status: "moved",
    note: `借用人自行改借至「${moved.roomName}」（重新送審）`,
    resolvedRoomId: roomId,
    resolvedBy: user.id,
  });
  revalidatePath(MY_CONFLICTS_PATH);
  revalidatePath("/dashboard/my-bookings");
  revalidatePath("/dashboard/admin/schedule-conflicts");
  return { ok: true, roomName: moved.roomName };
}

/** The booker gives up their conflicting booking. */
export async function cancelMyConflictBooking(bookingId: string): Promise<Result> {
  const loaded = await loadMyConflictBooking(bookingId, { approved: false });
  if ("error" in loaded) return { ok: false, error: loaded.error as string };
  const { client, user, booking } = loaded;

  const cancelled = await cancelConflictBooking(client, booking, {
    status: "cancelled_by_user",
    reason: null,
    stepComment: "上課課表衝突，借用人自行取消",
  });
  if (!cancelled.ok) return cancelled;
  await closeBookingConflicts(client, booking.id, {
    status: "cancelled",
    note: "借用人自行取消",
    resolvedBy: user.id,
  });
  revalidatePath(MY_CONFLICTS_PATH);
  revalidatePath("/dashboard/my-bookings");
  revalidatePath("/dashboard/admin/schedule-conflicts");
  return { ok: true };
}
