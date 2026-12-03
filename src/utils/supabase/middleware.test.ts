import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { createServerClientMock } = vi.hoisted(() => ({
  createServerClientMock: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: createServerClientMock,
}));

function request(path: string, cookie?: string) {
  return new NextRequest(`https://example.com${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
}

describe("updateSession", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    createServerClientMock.mockReset();
  });

  it("lets public routes through without creating a Supabase client", async () => {
    const { updateSession } = await import("@/utils/supabase/middleware");

    const response = await updateSession(request("/dashboard/spaces"));

    expect(response.status).toBe(200);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("lets the cron endpoint through (it checks CRON_SECRET itself)", async () => {
    const { updateSession } = await import("@/utils/supabase/middleware");
    const response = await updateSession(request("/api/cron/schedule-conflicts"));
    expect(response.status).toBe(200);
    expect(createServerClientMock).not.toHaveBeenCalled();
  });

  it("redirects protected routes when there is no user", async () => {
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    });
    const { updateSession } = await import("@/utils/supabase/middleware");

    const response = await updateSession(request("/dashboard/my-bookings"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.com/login");
  });

  it("sends visitors on the bare /dashboard URL to the announcement board", async () => {
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      },
    });
    const { updateSession } = await import("@/utils/supabase/middleware");

    const bare = await updateSession(request("/dashboard"));
    expect(bare.status).toBe(307);
    expect(bare.headers.get("location")).toBe(
      "https://example.com/dashboard/announcement",
    );

    // Only the exact path — sub-pages and look-alikes still need login.
    for (const path of ["/dashboard/my-bookings", "/dashboardx", "/dashboard/admin/users"]) {
      const response = await updateSession(request(path));
      expect(response.headers.get("location")).toBe("https://example.com/login");
    }
  });

  function mockSignedIn(profile: { is_approved: boolean; role: string } | null) {
    const maybeSingleMock = vi
      .fn()
      .mockResolvedValue({ data: profile, error: null });
    const eqMock = vi.fn().mockReturnValue({ maybeSingle: maybeSingleMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock });
    const fromMock = vi.fn().mockReturnValue({ select: selectMock });
    createServerClientMock.mockReturnValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: { id: "user-1" } } }),
      },
      from: fromMock,
    });
    return { fromMock, selectMock, eqMock };
  }

  it("ignores a forged user_auth_status cookie and always reads the profile (APP-01)", async () => {
    const { fromMock, selectMock, eqMock } = mockSignedIn({
      is_approved: false,
      role: "user",
    });
    const forged = encodeURIComponent(
      JSON.stringify({ userId: "user-1", isApproved: true, isAdmin: true }),
    );
    const { updateSession } = await import("@/utils/supabase/middleware");

    const response = await updateSession(
      request("/dashboard/my-bookings", `user_auth_status=${forged}`),
    );

    expect(fromMock).toHaveBeenCalledWith("profiles");
    expect(selectMock).toHaveBeenCalledWith("is_approved, role");
    expect(eqMock).toHaveBeenCalledWith("id", "user-1");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://example.com/approval-pending",
    );
  });

  it("lets approved users into protected pages", async () => {
    mockSignedIn({ is_approved: true, role: "user" });
    const { updateSession } = await import("@/utils/supabase/middleware");

    const response = await updateSession(request("/dashboard/my-bookings"));

    expect(response.status).toBe(200);
  });

  it("keeps non-admins out of admin pages but lets approvers review", async () => {
    mockSignedIn({ is_approved: true, role: "user" });
    const { updateSession } = await import("@/utils/supabase/middleware");

    const adminPage = await updateSession(request("/dashboard/admin/users"));
    expect(adminPage.status).toBe(307);
    expect(adminPage.headers.get("location")).toBe(
      "https://example.com/dashboard/announcement",
    );

    const reviewPage = await updateSession(
      request("/dashboard/admin/approver-review"),
    );
    expect(reviewPage.status).toBe(200);
  });

  it("lets admins into admin pages", async () => {
    mockSignedIn({ is_approved: true, role: "admin" });
    const { updateSession } = await import("@/utils/supabase/middleware");

    const response = await updateSession(request("/dashboard/admin/users"));

    expect(response.status).toBe(200);
  });
});
