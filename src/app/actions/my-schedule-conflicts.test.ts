import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseQueryMock } from "@/test/supabase-query-mock";

const { requireUserMock, requireApprovedUserMock, createServiceClientMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  requireApprovedUserMock: vi.fn(),
  createServiceClientMock: vi.fn(),
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return { ...actual, requireUser: requireUserMock, requireApprovedUser: requireApprovedUserMock, getAuthContext: vi.fn() };
});
vi.mock("@/utils/supabase/service", () => ({ createServiceClient: createServiceClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const BOOKING_ID = "11111111-1111-4111-8111-111111111111";
const ROOM_ID = "22222222-2222-4222-8222-222222222222";
const booking = {
  id: BOOKING_ID,
  user_id: "user-1",
  room_id: "room-a",
  start_time: "2099-03-01T01:00:00.000Z",
  end_time: "2099-03-01T03:00:00.000Z",
  status: "approved",
  purpose: "x",
  recurrence_group_id: null,
};

describe("booker self-service on schedule conflicts", () => {
  beforeEach(async () => {
    requireUserMock.mockReset();
    requireApprovedUserMock.mockReset();
    createServiceClientMock.mockReset();
    const { AuthError } = await import("@/lib/server/auth");
    requireUserMock.mockResolvedValue({ user: { id: "user-1" }, isAdmin: false, isApproved: false });
    requireApprovedUserMock.mockRejectedValue(new AuthError("帳號尚未通過審核", 403));
  });

  it("does not let an unapproved account move a booking to another room", async () => {
    const { moveMyConflictBooking } = await import("@/app/actions/my-schedule-conflicts");
    await expect(moveMyConflictBooking(BOOKING_ID, ROOM_ID)).resolves.toEqual({ ok: false, error: "帳號尚未通過審核" });
    expect(createServiceClientMock).not.toHaveBeenCalled();
  });

  it("still lets an unapproved account cancel its own conflicting booking", async () => {
    const { client } = createSupabaseQueryMock({
      bookings: [
        { data: booking, error: null }, // load
        { data: [{ id: BOOKING_ID }], error: null }, // cancel update
      ],
      schedule_conflicts: [{ data: null, count: 1, error: null } as never],
    });
    createServiceClientMock.mockReturnValue(client);
    const { cancelMyConflictBooking } = await import("@/app/actions/my-schedule-conflicts");
    await expect(cancelMyConflictBooking(BOOKING_ID)).resolves.toEqual({ ok: true });
    expect(requireApprovedUserMock).not.toHaveBeenCalled();
  });
});
