import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

import { sendMail } from "./mailer";

const message = {
  to: "user@example.com",
  subject: "subject",
  html: "<p>body</p>",
  text: "body",
  tag: "maintenance.created",
};
const accepted = { data: { id: "mail-1" }, error: null };
const rateLimited = { data: null, error: { name: "rate_limit_exceeded", message: "Too many requests" } };

describe("sendMail", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sendMock.mockReset();
    vi.stubEnv("MAIL_DRIVER", "resend");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("MAIL_FROM", "");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("sends from the college domain by default", async () => {
    sendMock.mockResolvedValue(accepted);
    await expect(sendMail(message)).resolves.toEqual({ ok: true, id: "mail-1" });
    expect(sendMock.mock.calls[0][0].from).toContain("<no-reply@coe-nthu.tw>");
  });

  it("uses MAIL_FROM when it is set", async () => {
    vi.stubEnv("MAIL_FROM", "Test <test@example.com>");
    sendMock.mockResolvedValue(accepted);
    await sendMail(message);
    expect(sendMock.mock.calls[0][0].from).toBe("Test <test@example.com>");
  });

  it("retries when rate limited", async () => {
    sendMock.mockResolvedValueOnce(rateLimited).mockResolvedValueOnce(accepted);
    const result = sendMail(message);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({ ok: true, id: "mail-1" });
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after repeated rate limiting", async () => {
    sendMock.mockResolvedValue(rateLimited);
    const result = sendMail(message);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({ ok: false, error: "Too many requests" });
    expect(sendMock).toHaveBeenCalledTimes(4);
  });

  it("does not retry other errors", async () => {
    sendMock.mockResolvedValue({ data: null, error: { name: "validation_error", message: "domain is not verified" } });
    await expect(sendMail(message)).resolves.toEqual({ ok: false, error: "domain is not verified" });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });
});
