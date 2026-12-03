import { createServiceClient } from "@/utils/supabase/service";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { SemesterSetting } from "@/utils/semester";
import { canAccessRoom } from "@/lib/rooms";
import {
  getBatchOverlapError,
  getBookingValidationError,
  type BookingInput,
} from "@/lib/booking-validation";
import { authErrorStatus, requireApprovedUser } from "@/lib/server/auth";
import {
  createApprovalSteps,
  findOverlappingBookings,
} from "@/lib/server/booking-workflow";

const bookingSlotSchema = z.object({
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
});

const singleBookingSchema = z.object({
  roomId: z.string().uuid(),
  purpose: z.string().min(1),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
});

const batchBookingSchema = z.object({
  roomId: z.string().uuid(),
  purpose: z.string().min(1),
  recurrenceFrequency: z.enum(["daily", "weekly"]).nullable().optional(),
  recurrenceUntil: z.string().datetime().nullable().optional(),
  slots: z.array(bookingSlotSchema).min(1).max(120),
});

const createBookingSchema = z.union([singleBookingSchema, batchBookingSchema]);

export async function POST(request: Request) {
  try {
    const { user, isAdmin } = await requireApprovedUser();

    const json = await request.json();
    const body = createBookingSchema.parse(json);
    const slots: BookingInput[] =
      "slots" in body
        ? body.slots
        : [{ startTime: body.startTime, endTime: body.endTime }];
    const isBatchRequest = "slots" in body;

    // All reads/writes below use the service role: bookings are no longer
    // writable by end users directly (RLS), so this route is the gatekeeper.
    const db = createServiceClient();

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

    for (const slot of slots) {
      const validationError = getBookingValidationError(
        slot,
        room,
        semesters,
        isAdmin,
      );

      if (validationError) {
        return NextResponse.json({ error: validationError }, { status: 400 });
      }
    }

    const batchOverlapError = getBatchOverlapError(slots);
    if (batchOverlapError) {
      return NextResponse.json({ error: batchOverlapError }, { status: 400 });
    }

    const overlaps = await findOverlappingBookings(db, body.roomId, slots, {
      id: user.id,
      isAdmin,
    });

    if (overlaps.length > 0) {
      return NextResponse.json({ error: "該時段已被預約" }, { status: 409 });
    }

    const recurrenceGroupId =
      isBatchRequest && slots.length > 1 ? crypto.randomUUID() : null;
    const rowsToInsert = slots.map((slot) => ({
      user_id: user.id,
      room_id: body.roomId,
      start_time: slot.startTime,
      end_time: slot.endTime,
      purpose: body.purpose,
      recurrence_group_id: recurrenceGroupId,
      recurrence_frequency:
        isBatchRequest && slots.length > 1
          ? (body.recurrenceFrequency ?? null)
          : null,
      recurrence_until:
        isBatchRequest && slots.length > 1
          ? (body.recurrenceUntil ?? null)
          : null,
      status: isAdmin ? "approved" : "pending",
    }));

    const { data: bookings, error: createError } = await db
      .from("bookings")
      .insert(rowsToInsert)
      .select();

    if (createError?.code === "23P01") {
      return NextResponse.json({ error: "該時段已被預約" }, { status: 409 });
    }
    if (createError) {
      console.error(createError);
      return NextResponse.json({ error: "建立預約失敗" }, { status: 500 });
    }

    // Create approval steps if the room has multi-level approvers (non-admin bookings only)
    if (!isAdmin && bookings && bookings.length > 0) {
      try {
        await createApprovalSteps(db, bookings[0].id, body.roomId);
      } catch (err) {
        console.error("Error creating approval steps:", err);
        // Non-fatal: booking is still created
      }
    }

    if (isBatchRequest) {
      return NextResponse.json({
        bookings,
        createdCount: bookings?.length ?? 0,
      });
    }

    return NextResponse.json(bookings?.[0] ?? null);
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
