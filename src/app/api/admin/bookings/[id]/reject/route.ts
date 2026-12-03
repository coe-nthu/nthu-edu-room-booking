import { createServiceClient } from "@/utils/supabase/service";
import { NextResponse } from "next/server";
import { authErrorStatus, requireAdmin } from "@/lib/server/auth";
import {
  WorkflowError,
  rejectBookingRequest,
} from "@/lib/server/booking-workflow";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const bookingId = (await params).id;

  try {
    await requireAdmin();
    const json = await request.json().catch(() => ({}));
    const reason =
      typeof json?.reason === "string" ? json.reason.slice(0, 1000) : null;

    await rejectBookingRequest(createServiceClient(), bookingId, reason);
    return NextResponse.json({ success: true });
  } catch (error) {
    const status =
      authErrorStatus(error) ??
      (error instanceof WorkflowError ? error.status : null);
    if (status) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status },
      );
    }
    console.error(error);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}
