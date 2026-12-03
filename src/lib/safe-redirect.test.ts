import { describe, expect, it } from "vitest";

import { getSafeRedirectPath } from "@/lib/safe-redirect";

describe("getSafeRedirectPath", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/dashboard/my-bookings?tab=1#x", "/dashboard/my-bookings?tab=1#x"],
    ["/reset-password", "/reset-password"],
  ])("keeps on-site path %s", (input, expected) => {
    expect(getSafeRedirectPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "dashboard",
    "//evil.example",
    "//evil.example/phish",
    "https://evil.example",
    "http:evil.example",
    "javascript:alert(1)",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    " /dashboard",
    // dot segments that normalise to a protocol-relative URL
    "/..//evil.com",
    "/a/..//evil.com",
    "/./..//evil.com",
    "/%2e%2e//evil.com",
    "/" + "a".repeat(3000),
  ])("rejects %j", (input) => {
    expect(getSafeRedirectPath(input as string | null)).toBe("/dashboard");
  });

  it("uses the first value of a repeated query parameter", () => {
    expect(getSafeRedirectPath(["/dashboard/spaces", "//evil"])).toBe(
      "/dashboard/spaces",
    );
    expect(getSafeRedirectPath(["//evil", "/dashboard"])).toBe("/dashboard");
  });

  it("supports a custom fallback", () => {
    expect(getSafeRedirectPath("//evil", "/login")).toBe("/login");
  });
});
