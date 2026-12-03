"use server";

import { createServiceClient } from "@/utils/supabase/service";
import { revalidatePath } from "next/cache";
import {
  sortRecurringSlots,
  type RecurringBookingSlot,
} from "@/lib/booking-series";
import {
  requireAdmin as requireAdminContext,
  requireApprovedUser,
  requireUser,
} from "@/lib/server/auth";
import {
  WorkflowError,
  approveBookingRequest,
  ensureNoApprovedConflicts,
  getRelatedBookings,
  rejectBookingRequest,
} from "@/lib/server/booking-workflow";

// Ensure current user is admin
async function requireAdmin() {
  const { supabase, user } = await requireAdminContext();
  return { supabase, user };
}

// Current user for approver actions: must still be an approved account.
async function requireAuth() {
  const { supabase, user } = await requireApprovedUser();
  return { supabase, user };
}

export type RoomApprover = {
  id: string;
  room_id: string;
  user_id: string;
  step_order: number;
  label: string | null;
  user?: {
    full_name: string | null;
    email?: string;
  };
};

export type ApprovalStep = {
  id: string;
  booking_id: string;
  step_order: number;
  approver_id: string;
  label: string | null;
  status: "pending" | "approved" | "rejected" | "skipped";
  decided_at: string | null;
  comment: string | null;
  approver?: {
    full_name: string | null;
  };
};

// ===== Room Approvers CRUD =====

export async function getRoomApprovers(
  roomId: string,
): Promise<RoomApprover[]> {
  const { supabase } = await requireAdmin();

  const { data, error } = await supabase
    .from("room_approvers")
    .select(
      `
      id, room_id, user_id, step_order, label,
      user:profiles (full_name)
    `,
    )
    .eq("room_id", roomId)
    .order("step_order");

  if (error) {
    console.error("Error fetching room approvers:", error);
    return [];
  }
  return data as unknown as RoomApprover[];
}

export async function setRoomApprovers(
  roomId: string,
  approvers: { user_id: string; step_order: number; label: string }[],
) {
  await requireAdmin();
  const supabaseAdmin = createServiceClient();

  // Delete all existing approvers for this room
  const { error: deleteError } = await supabaseAdmin
    .from("room_approvers")
    .delete()
    .eq("room_id", roomId);

  if (deleteError) throw new Error(deleteError.message);

  // Insert new approvers
  if (approvers.length > 0) {
    const { error: insertError } = await supabaseAdmin
      .from("room_approvers")
      .insert(
        approvers.map((a) => ({
          room_id: roomId,
          user_id: a.user_id,
          step_order: a.step_order,
          label: a.label,
        })),
      );

    if (insertError) throw new Error(insertError.message);
  }

  revalidatePath("/dashboard/admin/rooms");
}

// ===== Approval Steps for Bookings =====

// Approval steps are created server-side by the booking API
// (see src/lib/server/booking-workflow.ts); they are intentionally not
// exposed as a server action.

// Get approval steps for a booking (applicant, any approver of it, or admin)
export async function getApprovalSteps(
  bookingId: string,
): Promise<ApprovalStep[]> {
  const { user, isAdmin } = await requireUser();
  const supabaseAdmin = createServiceClient();

  const { data, error } = await supabaseAdmin
    .from("booking_approval_steps")
    .select(
      `
      id, booking_id, step_order, approver_id, label, status, decided_at, comment,
      approver:profiles!booking_approval_steps_approver_id_fkey (full_name)
    `,
    )
    .eq("booking_id", bookingId)
    .order("step_order");

  if (error) {
    console.error("Error fetching approval steps:", error);
    return [];
  }

  if (!isAdmin) {
    const isApprover = (data ?? []).some((step) => step.approver_id === user.id);
    if (!isApprover) {
      const { data: booking } = await supabaseAdmin
        .from("bookings")
        .select("user_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (booking?.user_id !== user.id) return [];
    }
  }

  return data as unknown as ApprovalStep[];
}

function toActionError(error: unknown): never {
  if (error instanceof WorkflowError) throw new Error(error.message);
  throw error;
}

// Approver approves their step
export async function approveStep(
  bookingId: string,
  stepId: string,
  comment: string,
) {
  const { user } = await requireAuth();
  const approvalComment = comment.trim();

  if (!approvalComment) {
    throw new Error("請填寫備注意見；若無意見請填「無」");
  }

  const supabaseAdmin = createServiceClient();

  const { data: step } = await supabaseAdmin
    .from("booking_approval_steps")
    .select("id, booking_id, step_order, approver_id, status")
    .eq("id", stepId)
    .eq("booking_id", bookingId)
    .maybeSingle();

  if (!step) throw new Error("找不到此審核步驟");
  if (step.approver_id !== user.id) throw new Error("您無權審核此步驟");
  if (step.status !== "pending") throw new Error("此步驟已處理");

  // The request itself must still be waiting for a decision.
  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("status")
    .eq("id", bookingId)
    .maybeSingle();
  if (booking?.status !== "pending") {
    throw new Error("此預約已不是待審核狀態，無法核准");
  }

  // Check that all previous steps are approved (read every step, not just
  // the ones visible to this approver).
  const { data: steps } = await supabaseAdmin
    .from("booking_approval_steps")
    .select("id, step_order, status")
    .eq("booking_id", bookingId);

  const prevSteps = (steps ?? []).filter((s) => s.step_order < step.step_order);
  const allPrevApproved = prevSteps.every(
    (s) => s.status === "approved" || s.status === "skipped",
  );
  if (!allPrevApproved) throw new Error("前一位審核人尚未完成審核");

  const isLastStep = (steps ?? [])
    .filter((s) => s.id !== stepId)
    .every((s) => s.status === "approved" || s.status === "skipped");

  try {
    if (isLastStep) {
      // Check conflicts BEFORE recording the decision.
      const related = await getRelatedBookings(supabaseAdmin, bookingId);
      await ensureNoApprovedConflicts(
        supabaseAdmin,
        related.filter((b) => b.status === "pending"),
      );
    }
  } catch (error) {
    toActionError(error);
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("booking_approval_steps")
    .update({
      status: "approved",
      decided_at: new Date().toISOString(),
      comment: approvalComment,
    })
    .eq("id", stepId)
    .eq("status", "pending")
    .select("id");

  if (updateError) throw new Error(updateError.message);
  if (!updated || updated.length === 0) throw new Error("此步驟已處理");

  if (isLastStep) {
    try {
      await approveBookingRequest(supabaseAdmin, bookingId, "審核完成");
    } catch (error) {
      // Roll the step back so the approver can retry after the conflict is resolved.
      await supabaseAdmin
        .from("booking_approval_steps")
        .update({ status: "pending", decided_at: null, comment: null })
        .eq("id", stepId);
      toActionError(error);
    }
  }

  revalidatePath("/dashboard/admin/approvals");
  revalidatePath("/dashboard/admin/approver-review");
}

// Approver rejects their step → entire booking gets rejected
export async function rejectStep(
  bookingId: string,
  stepId: string,
  reason?: string,
) {
  const { user } = await requireAuth();
  const supabaseAdmin = createServiceClient();

  const { data: step } = await supabaseAdmin
    .from("booking_approval_steps")
    .select("id, booking_id, step_order, approver_id, status")
    .eq("id", stepId)
    .eq("booking_id", bookingId)
    .maybeSingle();

  if (!step) throw new Error("找不到此審核步驟");
  if (step.approver_id !== user.id) throw new Error("您無權審核此步驟");
  if (step.status !== "pending") throw new Error("此步驟已處理");

  // Same preconditions as approving: the request must still be pending and
  // it must be this approver's turn.
  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("status")
    .eq("id", bookingId)
    .maybeSingle();
  if (booking?.status !== "pending") {
    throw new Error("此預約已不是待審核狀態，無法駁回");
  }

  const { data: steps } = await supabaseAdmin
    .from("booking_approval_steps")
    .select("step_order, status")
    .eq("booking_id", bookingId)
    .lt("step_order", step.step_order);
  if (!(steps ?? []).every((s) => s.status === "approved" || s.status === "skipped")) {
    throw new Error("前一位審核人尚未完成審核");
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("booking_approval_steps")
    .update({
      status: "rejected",
      decided_at: new Date().toISOString(),
      comment: reason || null,
    })
    .eq("id", stepId)
    .eq("status", "pending")
    .select("id");

  if (updateError) throw new Error(updateError.message);
  if (!updated || updated.length === 0) throw new Error("此步驟已處理");

  // Reject the entire logical request (only members still pending)
  try {
    await rejectBookingRequest(
      supabaseAdmin,
      bookingId,
      reason || null,
      "前一階段審核人已駁回",
    );
  } catch (error) {
    // Undo the step so it doesn't stay "rejected" for a request that wasn't.
    await supabaseAdmin
      .from("booking_approval_steps")
      .update({ status: "pending", decided_at: null, comment: null })
      .eq("id", stepId);
    toActionError(error);
  }

  revalidatePath("/dashboard/admin/approvals");
  revalidatePath("/dashboard/admin/approver-review");
}

// Admin force-approve: skip all pending steps and directly approve
export async function adminForceApprove(bookingId: string) {
  await requireAdmin();

  try {
    await approveBookingRequest(createServiceClient(), bookingId);
  } catch (error) {
    toActionError(error);
  }

  revalidatePath("/dashboard/admin/approvals");
  revalidatePath("/dashboard/admin/approver-review");
}

// Get all bookings assigned to current user as approver
export async function getApproverBookings(): Promise<
  {
    booking: {
      id: string;
      user_id: string;
      start_time: string;
      end_time: string;
      status: string;
      purpose: string | null;
      created_at: string;
      recurrence_group_id: string | null;
      recurrence_frequency: "daily" | "weekly" | null;
      recurrence_until: string | null;
      recurring_slots?: RecurringBookingSlot[];
      room: { name: string; room_code: string | null };
      user: {
        full_name: string;
        email: string;
        student_id: string | null;
        department: { name: string } | null;
      };
    };
    step: ApprovalStep;
    allSteps: ApprovalStep[];
  }[]
> {
  const { supabase, user } = await requireAuth();

  // Get steps assigned to current user
  const { data: mySteps, error: stepsError } = await supabase
    .from("booking_approval_steps")
    .select(
      "booking_id, step_order, id, status, label, approver_id, decided_at, comment",
    )
    .eq("approver_id", user.id)
    .order("created_at", { ascending: false });

  if (stepsError || !mySteps || mySteps.length === 0) return [];

  const bookingIds = [...new Set(mySteps.map((s) => s.booking_id))];

  // Fetch booking details using service client to bypass RLS
  const supabaseAdmin = createServiceClient();
  const { data: bookings, error: bookingsError } = await supabaseAdmin
    .from("bookings")
    .select(
      `
      id, user_id, start_time, end_time, status, purpose, created_at,
      recurrence_group_id, recurrence_frequency, recurrence_until,
      room:rooms (name, room_code),
      user:profiles!bookings_user_id_fkey (
        full_name, student_id,
        department:departments (name)
      )
    `,
    )
    .in("id", bookingIds)
    .order("created_at", { ascending: false });

  if (bookingsError || !bookings) return [];

  const userIds = [...new Set(bookings.map((booking) => booking.user_id))];
  const emailByUserId = new Map<string, string>();
  if (userIds.length > 0) {
    const {
      data: { users },
    } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });

    for (const authUser of users) {
      if (authUser.email && userIds.includes(authUser.id)) {
        emailByUserId.set(authUser.id, authUser.email);
      }
    }
  }

  const recurrenceGroupIds = bookings
    .map((booking) => booking.recurrence_group_id)
    .filter(Boolean) as string[];
  const recurringSlotsByGroup = new Map<string, RecurringBookingSlot[]>();

  if (recurrenceGroupIds.length > 0) {
    const { data: recurringBookings } = await supabaseAdmin
      .from("bookings")
      .select("id, start_time, end_time, status, recurrence_group_id")
      .in("recurrence_group_id", recurrenceGroupIds);

    for (const slot of recurringBookings || []) {
      if (!slot.recurrence_group_id) continue;
      if (!recurringSlotsByGroup.has(slot.recurrence_group_id)) {
        recurringSlotsByGroup.set(slot.recurrence_group_id, []);
      }
      recurringSlotsByGroup.get(slot.recurrence_group_id)!.push({
        id: slot.id,
        start_time: slot.start_time,
        end_time: slot.end_time,
        status: slot.status,
      });
    }
  }

  // Get ALL steps for these bookings (to show full progress)
  const { data: allStepsData } = await supabaseAdmin
    .from("booking_approval_steps")
    .select(
      `
      id, booking_id, step_order, approver_id, label, status, decided_at, comment,
      approver:profiles!booking_approval_steps_approver_id_fkey (full_name)
    `,
    )
    .in("booking_id", bookingIds)
    .order("step_order");

  // Build result
  type ApproverBookingResult = {
    booking: {
      id: string;
      user_id: string;
      start_time: string;
      end_time: string;
      status: string;
      purpose: string | null;
      created_at: string;
      recurrence_group_id: string | null;
      recurrence_frequency: "daily" | "weekly" | null;
      recurrence_until: string | null;
      recurring_slots?: RecurringBookingSlot[];
      room: { name: string; room_code: string | null };
      user: {
        full_name: string;
        email: string;
        student_id: string | null;
        department: { name: string } | null;
      };
    };
    step: ApprovalStep;
    allSteps: ApprovalStep[];
  };

  const result: ApproverBookingResult[] = mySteps
    .map((step) => {
      const b = bookings.find(
        (b: { id: string }) => b.id === step.booking_id,
      ) as Record<string, unknown> | undefined;
      if (!b) return null;
      const stepsForBooking = (allStepsData || []).filter(
        (s: { booking_id: string }) => s.booking_id === step.booking_id,
      );

      // Ensure room and user are always objects so the frontend won't crash on null references
      const safeRoom = Array.isArray(b.room) ? b.room[0] : b.room;
      const safeUser = Array.isArray(b.user) ? b.user[0] : b.user;

      const safeBooking = {
        ...b,
        room: safeRoom || { name: "未知空間", room_code: "" },
        user: safeUser || {
          full_name: "未知使用者",
          email: "",
          student_id: "",
          department: null,
        },
        ...(safeUser && {
          user: {
            ...safeUser,
            email:
              typeof b.user_id === "string"
                ? emailByUserId.get(b.user_id) || ""
                : "",
          },
        }),
        recurring_slots:
          typeof b.recurrence_group_id === "string"
            ? sortRecurringSlots(
                recurringSlotsByGroup.get(b.recurrence_group_id) || [],
              )
            : undefined,
      };

      return {
        booking: safeBooking as unknown as ApproverBookingResult["booking"],
        step: step as unknown as ApprovalStep,
        allSteps: stepsForBooking as unknown as ApprovalStep[],
      };
    })
    .filter(Boolean) as ApproverBookingResult[];

  return result;
}

// Get all users for approver selection (admin only)
export async function getUsersForApproverSelection(): Promise<
  {
    id: string;
    full_name: string | null;
    email: string;
    user_type: string | null;
  }[]
> {
  await requireAdmin();
  const supabaseAdmin = createServiceClient();

  // Get verified users
  const {
    data: { users },
    error: usersError,
  } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (usersError) throw usersError;

  const verifiedUsers = users.filter((u) => u.email_confirmed_at);
  const userIds = verifiedUsers.map((u) => u.id);

  // Get profiles (only approved ones)
  const { data: profiles } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, user_type, is_approved")
    .in("id", userIds)
    .eq("is_approved", true);

  const approvedProfiles = profiles || [];
  const approvedUserIds = new Set(approvedProfiles.map((p) => p.id));

  return verifiedUsers
    .filter((u) => approvedUserIds.has(u.id))
    .map((u) => {
      const profile = approvedProfiles.find((p) => p.id === u.id);
      return {
        id: u.id,
        full_name: profile?.full_name || null,
        email: u.email || "",
        user_type: profile?.user_type || null,
      };
    })
    .sort((a, b) =>
      (a.full_name || "").localeCompare(b.full_name || "", "zh-TW"),
    );
}
