import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabasePublicKey, getSupabaseSecretKey } from "./env";

afterEach(() => vi.unstubAllEnvs());

describe("Supabase key selection", () => {
  it("prefers the new publishable / secret keys", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "eyJ.anon");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_x");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "eyJ.service");
    expect(getSupabasePublicKey()).toBe("sb_publishable_x");
    expect(getSupabaseSecretKey()).toBe("sb_secret_x");
  });

  it("falls back to the legacy JWT keys", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "eyJ.anon");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "eyJ.service");
    expect(getSupabasePublicKey()).toBe("eyJ.anon");
    expect(getSupabaseSecretKey()).toBe("eyJ.service");
  });

  it("fails loudly when no secret key is configured", () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => getSupabaseSecretKey()).toThrow(/SUPABASE_SECRET_KEY/);
  });
});
