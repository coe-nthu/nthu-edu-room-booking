/**
 * Only allow redirects to paths on this site. Anything else (absolute URLs,
 * protocol-relative "//evil.example", backslash tricks, control characters)
 * falls back to `fallback`.
 */
export const DEFAULT_REDIRECT_PATH = "/dashboard";

export function getSafeRedirectPath(
  raw: string | string[] | null | undefined,
  fallback: string = DEFAULT_REDIRECT_PATH,
): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return fallback;
  }

  // Must be a single-slash absolute path.
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  // Browsers treat "\" like "/" ("/\evil.example" => "//evil.example").
  if (value.includes("\\")) return fallback;
  // No control characters / whitespace tricks (e.g. "/\t/evil.example").
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(value)) return fallback;

  try {
    const base = "http://safe-redirect.local";
    const url = new URL(value, base);
    if (url.origin !== base) return fallback;
    // Dot segments are resolved by the URL parser ("/..//evil.com" becomes
    // "//evil.com"), so re-check the normalised path as well.
    if (!url.pathname.startsWith("/") || url.pathname.startsWith("//")) {
      return fallback;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
