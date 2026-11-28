import "server-only";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function isTurnstileEnabled() {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

/**
 * Verify a Cloudflare Turnstile token.
 * Without TURNSTILE_SECRET_KEY the check is skipped in development, but in a
 * production build it FAILS CLOSED unless TURNSTILE_DISABLED=true is set
 * explicitly, so a forgotten env var can't silently remove the bot check.
 */
export async function verifyTurnstile(token: string | null | undefined, ip?: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (process.env.TURNSTILE_DISABLED === "true" || process.env.NODE_ENV !== "production") {
      return true;
    }
    console.error(
      "TURNSTILE_SECRET_KEY is not set; rejecting anonymous submissions. Set it, or TURNSTILE_DISABLED=true to opt out.",
    );
    return false;
  }
  if (!token || token.length > 2048) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetch(VERIFY_URL, { method: "POST", body });
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch (error) {
    console.error("Turnstile verification failed:", error);
    return false;
  }
}
