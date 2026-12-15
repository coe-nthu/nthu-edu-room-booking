import "server-only";

import fs from "node:fs/promises";
import path from "node:path";
import { Resend } from "resend";

/**
 * One place for every outgoing email.
 *
 * MAIL_DRIVER
 *   resend   – send through Resend (needs RESEND_API_KEY)          [production]
 *   outbox   – write each message as JSON into MAIL_OUTBOX_DIR      [local tests]
 *   disabled – drop messages (logged)
 * Default: "resend" when RESEND_API_KEY is set, otherwise "disabled".
 *
 * MAIL_FROM overrides the sender. The domain must be verified in Resend.
 */
export const DEFAULT_MAIL_FROM =
  "竹師教育學院空間借用與修繕系統 <no-reply@coe-nthu.tw>";

/** Waits between attempts when Resend's per-second limit is hit. */
const RATE_LIMIT_RETRY_MS = [1100, 2200, 3300];

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Short machine-readable label, e.g. "maintenance.status.completed". */
  tag: string;
};

export type MailResult = { ok: true; id?: string } | { ok: false; error: string };

type MailDriver = "resend" | "outbox" | "disabled";

function getDriver(): MailDriver {
  const configured = process.env.MAIL_DRIVER?.trim().toLowerCase();
  if (configured === "resend" || configured === "outbox" || configured === "disabled") {
    return configured;
  }
  return process.env.RESEND_API_KEY ? "resend" : "disabled";
}

export function getMailFrom() {
  return process.env.MAIL_FROM?.trim() || DEFAULT_MAIL_FROM;
}

export function getAppUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

const EMAIL_PATTERN = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+$/;

export function isDeliverableAddress(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length <= 254 && EMAIL_PATTERN.test(value);
}

export async function sendMail(message: MailMessage): Promise<MailResult> {
  if (!isDeliverableAddress(message.to)) {
    return { ok: false, error: "invalid recipient" };
  }

  const driver = getDriver();

  try {
    if (driver === "outbox") {
      const dir = process.env.MAIL_OUTBOX_DIR || path.join(process.cwd(), ".mail-outbox");
      await fs.mkdir(dir, { recursive: true });
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await fs.writeFile(
        path.join(dir, `${id}.json`),
        JSON.stringify({ id, from: getMailFrom(), sentAt: new Date().toISOString(), ...message }, null, 2),
      );
      return { ok: true, id };
    }

    if (driver === "disabled") {
      console.info(`[mail disabled] ${message.tag} -> ${message.to}: ${message.subject}`);
      return { ok: false, error: "mail disabled" };
    }

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set" };

    const resend = new Resend(apiKey);
    const send = () =>
      resend.emails.send({
        from: getMailFrom(),
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        tags: [{ name: "category", value: message.tag.replace(/[^a-zA-Z0-9_-]/g, "_") }],
      });

    let { data, error } = await send();
    // A rate-limited request was not accepted, so sending it again is safe.
    for (const delay of RATE_LIMIT_RETRY_MS) {
      if (error?.name !== "rate_limit_exceeded") break;
      await new Promise((resolve) => setTimeout(resolve, delay));
      ({ data, error } = await send());
    }

    if (error) return { ok: false, error: error.message };
    return { ok: true, id: data?.id };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Failed to send mail (${message.tag}):`, reason);
    return { ok: false, error: reason };
  }
}
