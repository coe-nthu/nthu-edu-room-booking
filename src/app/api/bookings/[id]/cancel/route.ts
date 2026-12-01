import { createServiceClient } from "@/utils/supabase/service";
import { canUserCancelBooking } from "@/lib/booking-cancellation";
import {
  closeConflictsOfWithdrawnBookings,
  handOverApprovalSteps,
} from "@/lib/server/booking-workflow";
import { authErrorStatus, requireUser } from "@/lib/server/auth";
import { NextResponse } from "next/server";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const bookingId = (await params).id;

  let userId: string;
  try {
    // Cancelling one's own booking is allowed even if approval was revoked.
    ({
      user: { id: userId },
    } = await requireUser());
  } catch (error) {
    const status = authErrorStatus(error) ?? 500;
    return NextResponse.json({ error: "Unauthorized" }, { status });
  }

  const supabaseAdmin = createServiceClient();

  // Verify ownership and status before cancelling
  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("user_id, status, start_time, recurrence_group_id")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking || booking.user_id !== userId) {
    return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  }

  if (!canUserCancelBooking(booking.status, booking.start_time)) {
    return NextResponse.json(
      { error: "只能取消尚未開始的待審核或已核准預約" },
      { status: 400 },
    );
  }

  const { error: updateError } = await supabaseAdmin
    .from("bookings")
    .update({ status: "cancelled_by_user" })
    .eq("id", bookingId)
    .eq("user_id", userId)
    .in("status", ["pending", "approved"]);

  if (updateError) {
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }

  // A recurring request keeps its approval chain on another pending member.
  try {
    await handOverApprovalSteps(supabaseAdmin, {
      id: bookingId,
      recurrence_group_id: booking.recurrence_group_id ?? null,
    });
  } catch (error) {
    console.error("Failed to hand over approval steps:", error);
  }

  // If the booking was still moving through a multi-level approval flow,
  // stop any remaining approver tasks once the applicant withdraws it.
  const { error: stepUpdateError } = await supabaseAdmin
    .from("booking_approval_steps")
    .update({
      status: "skipped",
      decided_at: new Date().toISOString(),
      comment: "使用者取消預約",
    })
    .eq("booking_id", bookingId)
    .eq("status", "pending");

  if (stepUpdateError) {
    console.error(
      "Failed to skip pending approval steps after cancellation:",
      stepUpdateError,
    );
  }

  await closeConflictsOfWithdrawnBookings(supabaseAdmin, [bookingId], "借用人已於「我的預約」取消");

  return NextResponse.json({ success: true });
}
