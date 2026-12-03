import "server-only";

import { createServiceClient } from "@/utils/supabase/service";

/**
 * Booking approval state machine (service-role only; callers must have
 * authorised the user first).
 *
 * Rules:
 * - Only bookings that are still `pending` change state. Cancelled / rejected
 *   members of a recurring group are never revived.
 * - Conflicts are checked BEFORE any approval step is touched.
 * - Approval steps hang off the first booking of a recurring group; finishing
 *   or aborting the request closes every remaining pending step of the group.
 */

type ServiceClient = ReturnType<typeof createServiceClient>;

export class WorkflowError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "WorkflowError";
  }
}

export type RelatedBooking = {
  id: string;
  user_id: string;
  room_id: string;
  start_time: string;
  end_time: string;
  status: string;
  recurrence_group_id: string | null;
};

const RELATED_COLUMNS =
  "id, user_id, room_id, start_time, end_time, status, recurrence_group_id";

/** The booking plus every member of its recurrence group. */
export async function getRelatedBookings(
  client: ServiceClient,
  bookingId: string,
): Promise<RelatedBooking[]> {
  const { data: booking } = await client
    .from("bookings")
    .select(RELATED_COLUMNS)
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) throw new WorkflowError("找不到此預約", 404);
  if (!booking.recurrence_group_id) return [booking as RelatedBooking];

  const { data: related } = await client
    .from("bookings")
    .select(RELATED_COLUMNS)
    .eq("recurrence_group_id", booking.recurrence_group_id);

  return (related as RelatedBooking[] | null) ?? [booking as RelatedBooking];
}

/** Throws if any of `bookings` overlaps an approved booking outside its own group. */
export async function ensureNoApprovedConflicts(
  client: ServiceClient,
  bookings: Pick<
    RelatedBooking,
    "id" | "room_id" | "start_time" | "end_time" | "recurrence_group_id"
  >[],
) {
  for (const booking of bookings) {
    const { data: overlaps, error } = await client
      .from("bookings")
      .select("id, recurrence_group_id")
      .eq("room_id", booking.room_id)
      .eq("status", "approved")
      .neq("id", booking.id)
      .lt("start_time", booking.end_time)
      .gt("end_time", booking.start_time);

    if (error) throw new Error(error.message);

    const conflicts = (overlaps ?? []).filter(
      (overlap) =>
        !booking.recurrence_group_id ||
        overlap.recurrence_group_id !== booking.recurrence_group_id,
    );

    if (conflicts.length > 0) {
      throw new WorkflowError("該時段已有核准的預約，無法核准此申請", 409);
    }
  }
}

function isExclusionViolation(error: { code?: string } | null) {
  return error?.code === "23P01";
}

async function closePendingSteps(
  client: ServiceClient,
  bookingIds: string[],
  comment: string,
) {
  const { error } = await client
    .from("booking_approval_steps")
    .update({
      status: "skipped",
      decided_at: new Date().toISOString(),
      comment,
    })
    .in("booking_id", bookingIds)
    .eq("status", "pending");

  if (error) throw new Error(error.message);
}

/**
 * Approve every still-pending booking of the logical request.
 * Returns the ids that were approved.
 */
export async function approveBookingRequest(
  client: ServiceClient,
  bookingId: string,
  stepComment = "管理員直接核准",
): Promise<string[]> {
  const related = await getRelatedBookings(client, bookingId);
  const pending = related.filter((booking) => booking.status === "pending");

  if (pending.length === 0) {
    throw new WorkflowError("此預約已不是待審核狀態", 409);
  }

  await ensureNoApprovedConflicts(client, pending);

  const pendingIds = pending.map((booking) => booking.id);
  const { data: approved, error } = await client
    .from("bookings")
    .update({ status: "approved" })
    .in("id", pendingIds)
    .eq("status", "pending")
    .select("id");

  if (isExclusionViolation(error)) {
    throw new WorkflowError("該時段已有核准的預約，無法核准此申請", 409);
  }
  if (error) throw new Error(error.message);
  // Someone cancelled / decided in the meantime: nothing was approved.
  if (!approved || approved.length === 0) {
    throw new WorkflowError("此預約已不是待審核狀態", 409);
  }

  await closePendingSteps(
    client,
    related.map((booking) => booking.id),
    stepComment,
  );

  return (approved ?? []).map((row) => row.id);
}

/** Reject every still-pending booking of the logical request. */
export async function rejectBookingRequest(
  client: ServiceClient,
  bookingId: string,
  reason: string | null,
  stepComment = "管理員已駁回",
): Promise<string[]> {
  const related = await getRelatedBookings(client, bookingId);
  const pendingIds = related
    .filter((booking) => booking.status === "pending")
    .map((booking) => booking.id);

  if (pendingIds.length === 0) {
    throw new WorkflowError("此預約已不是待審核狀態", 409);
  }

  const { data: rejected, error } = await client
    .from("bookings")
    .update({ status: "rejected", rejection_reason: reason || null })
    .in("id", pendingIds)
    .eq("status", "pending")
    .select("id");

  if (error) throw new Error(error.message);
  if (!rejected || rejected.length === 0) {
    throw new WorkflowError("此預約已不是待審核狀態", 409);
  }

  await closePendingSteps(
    client,
    related.map((booking) => booking.id),
    stepComment,
  );
  await closeConflictsOfWithdrawnBookings(
    client,
    rejected.map((row) => row.id),
    "預約已被駁回",
  );

  return (rejected ?? []).map((row) => row.id);
}

/**
 * A booking that was cancelled or rejected has no class-schedule conflict
 * left to resolve: close its open conflict records right away (otherwise the
 * admin list shows them until the daily job runs). Never blocks the caller.
 */
export async function closeConflictsOfWithdrawnBookings(
  client: ServiceClient,
  bookingIds: string[],
  note: string,
) {
  if (bookingIds.length === 0) return;
  const { error } = await client
    .from("schedule_conflicts")
    .update({ status: "cancelled", resolution_note: note, resolved_at: new Date().toISOString() })
    .in("booking_id", bookingIds)
    .eq("status", "open");
  if (error) console.error("Failed to close schedule conflicts of withdrawn bookings:", error);
}

/** Create the multi-level approval steps configured for a room. */
export async function createApprovalSteps(
  client: ServiceClient,
  bookingId: string,
  roomId: string,
) {
  const { data: approvers, error: fetchError } = await client
    .from("room_approvers")
    .select("user_id, step_order, label")
    .eq("room_id", roomId)
    .order("step_order");

  if (fetchError) throw new Error(fetchError.message);
  if (!approvers || approvers.length === 0) return 0;

  const { error } = await client.from("booking_approval_steps").insert(
    approvers.map((approver) => ({
      booking_id: bookingId,
      step_order: approver.step_order,
      approver_id: approver.user_id,
      label: approver.label,
      status: "pending",
    })),
  );

  if (error) throw new Error(error.message);
  return approvers.length;
}

/**
 * Overlapping pending/approved bookings in a room for the given slots.
 * Mirrors the original RLS-based behaviour: a regular requester is blocked by
 * approved bookings and their own pending ones (others' pending requests may
 * compete for the same slot); admins are blocked by any pending/approved one.
 */
export async function findOverlappingBookings(
  client: ServiceClient,
  roomId: string,
  slots: { startTime: string; endTime: string }[],
  requester: { id: string; isAdmin: boolean },
  excludeBookingId?: string,
) {
  if (slots.length === 0) return [];
  const earliestStart = slots.reduce(
    (min, slot) => (slot.startTime < min ? slot.startTime : min),
    slots[0].startTime,
  );
  const latestEnd = slots.reduce(
    (max, slot) => (slot.endTime > max ? slot.endTime : max),
    slots[0].endTime,
  );

  let query = client
    .from("bookings")
    .select("id, user_id, status, start_time, end_time")
    .eq("room_id", roomId)
    .in("status", ["pending", "approved"])
    .lt("start_time", latestEnd)
    .gt("end_time", earliestStart);

  if (excludeBookingId) query = query.neq("id", excludeBookingId);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return (data ?? []).filter(
    (booking) =>
      (requester.isAdmin ||
        booking.status === "approved" ||
        booking.user_id === requester.id) &&
      slots.some(
        (slot) =>
          new Date(booking.start_time).getTime() <
            new Date(slot.endTime).getTime() &&
          new Date(booking.end_time).getTime() >
            new Date(slot.startTime).getTime(),
      ),
  );
}

/**
 * Approval steps of a recurring request hang off one member (the first one).
 * Before that member leaves the request (moved to another room, cancelled),
 * hand its steps over to the earliest other member that is still pending so
 * the rest of the request keeps its approval chain.
 * Returns the id of the new host, or null if nothing was handed over.
 */
export async function handOverApprovalSteps(
  client: ServiceClient,
  booking: Pick<RelatedBooking, "id" | "recurrence_group_id">,
  /** Which members may take the steps over (approved ones keep the request's approval record). */
  statuses: string[] = ["pending"],
): Promise<string | null> {
  if (!booking.recurrence_group_id) return null;

  const { data: steps } = await client
    .from("booking_approval_steps")
    .select("id")
    .eq("booking_id", booking.id);
  if (!steps || steps.length === 0) return null;

  const { data: next } = await client
    .from("bookings")
    .select("id")
    .eq("recurrence_group_id", booking.recurrence_group_id)
    .in("status", statuses)
    .neq("id", booking.id)
    .order("start_time", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!next) return null;

  const { error } = await client
    .from("booking_approval_steps")
    .update({ booking_id: next.id })
    .eq("booking_id", booking.id);
  if (error) throw new Error(error.message);
  return next.id;
}
