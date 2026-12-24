import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseQueryMock } from "@/test/supabase-query-mock";

const { sendMailMock, createServiceClientMock } = vi.hoisted(() => ({
  sendMailMock: vi.fn(),
  createServiceClientMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/utils/supabase/service", () => ({ createServiceClient: createServiceClientMock }));
vi.mock("@/lib/server/mailer", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/mailer")>("@/lib/server/mailer");
  return { ...actual, sendMail: sendMailMock };
});

import { notifyMaintenanceCreated } from "./maintenance-notifications";

const request = {
  id: "4f9e6d62-0000-4000-8000-000000000000",
  applicant_name: "報修人",
  email: "reporter@example.com",
  unit: "單位",
  location: "654室",
  description: "燈管需更換",
  status: "pending" as const,
  admin_notes: null,
  created_at: "2026-12-17T08:11:29Z",
};

function setup(people: { data: unknown; error: unknown }) {
  const { client, calls } = createSupabaseQueryMock({ profiles: [people] });
  const claim = { select: async () => ({ data: [{ id: "n" }], error: null }) };
  const from = client.from;
  createServiceClientMock.mockReturnValue({
    from: (table: string) =>
      table === "maintenance_notifications"
        ? { upsert: () => claim, update: () => ({ eq: async () => ({ error: null }) }) }
        : from(table),
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } },
  });
  return calls;
}

const sentTo = () => sendMailMock.mock.calls.map(([mail]) => mail.to).sort();

describe("notifyMaintenanceCreated", () => {
  beforeEach(() => {
    sendMailMock.mockReset().mockResolvedValue({ ok: true });
  });

  it("only asks for approved people with the setting on", async () => {
    const calls = setup({ data: [{ id: "staff", role: "admin" }], error: null });
    await notifyMaintenanceCreated(request);
    const filters = calls.filter((c) => c.table === "profiles" && c.method === "eq").map((c) => c.args);
    expect(filters).toEqual([["notify_maintenance", true], ["is_approved", true]]);
    expect(sentTo()).toEqual(["reporter@example.com", "staff@example.com"]);
  });

  it("still mails the reporter when nobody has the setting on", async () => {
    setup({ data: [], error: null });
    await notifyMaintenanceCreated(request);
    expect(sentTo()).toEqual(["reporter@example.com"]);
  });

  it("links non-admins to a page they can open", async () => {
    setup({ data: [{ id: "admin", role: "admin" }, { id: "member", role: "user" }], error: null });
    await notifyMaintenanceCreated(request);
    const html = (to: string) => sendMailMock.mock.calls.find(([mail]) => mail.to === to)![0].html;
    expect(html("admin@example.com")).toContain("/dashboard/admin/reports");
    expect(html("member@example.com")).not.toContain("/dashboard/admin/reports");
    expect(html("member@example.com")).toContain("/dashboard/report/records");
  });
});
