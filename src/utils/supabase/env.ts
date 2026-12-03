/**
 * Supabase connection settings.
 *
 * Supabase is retiring the legacy JWT-based `anon` / `service_role` keys
 * (early 2027) in favour of `sb_publishable_…` / `sb_secret_…` keys. Both
 * kinds work with supabase-js, so we read the new variable names first and
 * fall back to the legacy ones. That lets each environment switch keys by
 * changing environment variables only, with no code change.
 *
 * NEXT_PUBLIC_* variables must be referenced literally so Next.js can inline
 * them into the browser bundle.
 */
export function getSupabaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set");
  return url;
}

/** Browser-safe key: publishable key, or the legacy anon key. */
export function getSupabasePublicKey(): string {
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or legacy NEXT_PUBLIC_SUPABASE_ANON_KEY) is not set");
  }
  return key;
}

/** Server-only key that bypasses RLS: secret key, or the legacy service_role key. */
export function getSupabaseSecretKey(): string {
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error("SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) is not set");
  }
  return key;
}
