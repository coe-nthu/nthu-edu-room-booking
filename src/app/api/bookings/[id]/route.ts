import { createServiceClient } from "@/utils/supabase/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { SemesterSetting } from "@/utils/semester";
import { canAccessRoom } from "@/lib/rooms";
import { getBookingValidationError } from "@/lib/booking-validation";
import { authErrorStatus, requireApprovedUser } from "@/lib/server/auth";
import {
  createApprovalSteps,
  findOverlappingBookings,
} from "@/lib/server/booking-workflow";
import {
  LIFTED_BY_EDIT_NOTE,
  liftStaleConflicts,
} from "@/lib/server/schedule-conflicts";

const updateBookingSchema = z.object({
  roomId: z.string().uuid(),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  purpose: z.string().min(1),
});

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const { user, isAdmin } = await requireApprovedUser();
    const db = createServiceClient();

    // Check if booking exists and belongs to user
    const { data: existingBooking } = await db
      .from("bookings")
      .select("id, user_id, status, room_id, recurrence_group_id")
      .eq("id", id)
      .maybeSingle();

    if (!existingBooking || existingBooking.user_id !== user.id) {
      // Do not reveal whether someone else's booking exists.
      return NextResponse.json({ error: "預約不存在" }, { status: 404 });
    }

    // Only allow editing pending bookings
    if (existingBooking.status !== "pending") {
      return NextResponse.json(
        { error: "只能編輯待審核的預約" },
        { status: 400 },
      );
    }

    const json = await request.json();
    const body = updateBookingSchema.parse(json);
    const roomChanged = body.roomId !== existingBooking.room_id;

    // Approval steps of a recurring request hang off its first booking, so a
    // single occurrence cannot move to a different room on its own.
    if (roomChanged && existingBooking.recurrence_group_id) {
      return NextResponse.json(
        { error: "週期性預約無法單筆更換空間，請取消後重新申請" },
        { status: 400 },
      );
    }

    const { data: room } = await db
      .from("rooms")
      .select(
        "unavailable_periods, room_type, is_active, allow_noon, admin_only",
      )
      .eq("id", body.roomId)
      .maybeSingle();

    if (!room) {
      return NextResponse.json({ error: "空間不存在" }, { status: 404 });
    }

    if (!canAccessRoom(room, isAdmin)) {
      if (room.admin_only && !isAdmin) {
        return NextResponse.json(
          { error: "此空間僅限管理員借用" },
          { status: 403 },
        );
      }

      return NextResponse.json({ error: "此空間已停用" }, { status: 400 });
    }

    const { data: semesterData } = await db
      .from("semester_settings")
      .select("*")
      .order("start_date", { ascending: true });

    const semesters: SemesterSetting[] = semesterData || [];

    // Same rules as creating a booking (incl. the lunch-break rule).
    const validationError = getBookingValidationError(
      { startTime: body.startTime, endTime: body.endTime },
      room,
      semesters,
      isAdmin,
    );
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const overlaps = await findOverlappingBookings(
      db,
      body.roomId,
      [{ startTime: body.startTime, endTime: body.endTime }],
      { id: user.id, isAdmin },
      id,
    );

    if (overlaps.length > 0) {
      return NextResponse.json({ error: "該時段已被預約" }, { status: 409 });
    }

    const { data: updatedBooking, error: updateError } = await db
      .from("bookings")
      .update({
        room_id: body.roomId,
        start_time: body.startTime,
        end_time: body.endTime,
        purpose: body.purpose,
        status: "pending", // Reset to pending after edit
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("status", "pending")
      .select()
      .maybeSingle();

    if (updateError || !updatedBooking) {
      console.error(updateError);
      return NextResponse.json({ error: "更新預約失敗" }, { status: 500 });
    }

    // Moving to another room means a different approval chain.
    if (roomChanged) {
      const { error: deleteStepsError } = await db
        .from("booking_approval_steps")
        .delete()
        .eq("booking_id", id);
      if (deleteStepsError) console.error(deleteStepsError);

      if (!isAdmin) {
        try {
          await createApprovalSteps(db, id, body.roomId);
        } catch (err) {
          console.error("Error re-creating approval steps:", err);
        }
      }
    }

    // The edited booking passed the class-schedule check of its (new) room and
    // time, so a class-schedule conflict recorded for the old room/time is
    // gone: close it, otherwise the daily job would remind or cancel it.
    try {
      await liftStaleConflicts(db, {
        bookingIds: [id],
        note: LIFTED_BY_EDIT_NOTE,
        resolvedBy: user.id,
      });
    } catch (err) {
      // The daily job re-checks every open conflict before acting on it.
      console.error("Failed to close schedule conflicts of edited booking:", err);
    }

    return NextResponse.json(updatedBooking);
  } catch (error) {
    const status = authErrorStatus(error);
    if (status) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status },
      );
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "無效的資料格式" }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
