import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseQueryMock } from "@/test/supabase-query-mock";

const { createClientMock, createServiceClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createServiceClientMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/utils/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/utils/supabase/service", () => ({ createServiceClient: createServiceClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { deleteUser, setMaintenanceNotify, toggleAdminRole } from "./admin-users";

function signInAs(role: string) {
  const { client } = createSupabaseQueryMock({ profiles: [{ data: { role }, error: null }] });
  client.auth.getUser.mockResolvedValue({ data: { user: { id: "me" } } });
  createClientMock.mockResolvedValue(client);
}

describe("setMaintenanceNotify", () => {
  beforeEach(() => {
    createServiceClientMock.mockReset();
  });

  it("rejects people who are not administrators", async () => {
    signInAs("user");
    await expect(setMaintenanceNotify("me", true)).rejects.toThrow("Forbidden");
    expect(createServiceClientMock).not.toHaveBeenCalled();
  });

  it("updates the chosen person, approved accounts only", async () => {
    signInAs("admin");
    const { client, calls } = createSupabaseQueryMock({ profiles: [{ data: [{ id: "u1" }], error: null }] });
    createServiceClientMock.mockReturnValue(client);
    await setMaintenanceNotify("u1", true);
    expect(calls.find((c) => c.method === "update")?.args).toEqual([{ notify_maintenance: true }]);
    expect(calls.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["id", "u1"], ["is_approved", true]]);
  });

  it("reports an error when nothing was updated", async () => {
    signInAs("admin");
    const { client } = createSupabaseQueryMock({ profiles: [{ data: [], error: null }] });
    createServiceClientMock.mockReturnValue(client);
    await expect(setMaintenanceNotify("missing", true)).rejects.toThrow();
  });
});

describe("administrators and their own account", () => {
  it("cannot remove their own admin role or delete themselves", async () => {
    createServiceClientMock.mockReset();
    signInAs("admin");
    await expect(toggleAdminRole("me", "admin")).rejects.toThrow("your own role");
    signInAs("admin");
    await expect(deleteUser("me")).rejects.toThrow("your own account");
    expect(createServiceClientMock).not.toHaveBeenCalled();
  });
});
