import { createServiceClient } from "@/utils/supabase/service";
import { NextResponse } from "next/server";
import { authErrorStatus, requireAdmin } from "@/lib/server/auth";
import {
  WorkflowError,
  approveBookingRequest,
} from "@/lib/server/booking-workflow";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const bookingId = (await params).id;

  try {
    await requireAdmin();
    await approveBookingRequest(createServiceClient(), bookingId);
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
