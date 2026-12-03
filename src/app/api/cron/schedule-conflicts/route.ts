import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runScheduleConflictReminders } from "@/lib/server/schedule-conflict-reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  // Fail closed: without a configured secret nobody may trigger the job.
  if (!secret || secret.length < 16) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Vercel Cron (see vercel.json): daily 22:00 UTC = 06:00 Taiwan. */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const summary = await runScheduleConflictReminders();
    console.log("schedule-conflict reminders:", JSON.stringify(summary));
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    console.error("schedule-conflict reminders failed:", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
