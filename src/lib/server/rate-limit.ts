import "server-only";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createServiceClient } from "@/utils/supabase/service";

/**
 * Best-effort client IP. Prefer headers that Vercel's edge sets itself
 * (x-vercel-forwarded-for, x-real-ip) over x-forwarded-for, which a client
 * can pre-populate on other hosting setups.
 */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function hashKey(value: string) {
  const salt = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  return createHash("sha256").update(`${salt}:${value}`).digest("hex").slice(0, 32);
}

/**
 * Fixed-window limiter backed by Postgres. Returns true if the call is
 * allowed. Fails open (allows) if the limiter itself errors, so an outage of
 * the limiter never blocks legitimate reports; the error is logged.
 */
export async function consumeRateLimit(
  bucket: string,
  identifier: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const { data, error } = await createServiceClient().rpc("consume_rate_limit", {
    p_key: `${bucket}:${hashKey(identifier)}`,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    console.error("Rate limiter error:", error.message);
    return true;
  }
  return data === true;
}
