import "server-only";

import type { User } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";

export type AuthProfile = {
  role: string | null;
  is_approved: boolean | null;
};

export type AuthContext = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User;
  profile: AuthProfile | null;
  isAdmin: boolean;
  isApproved: boolean;
};

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** Current user + profile, or null when not signed in. */
export async function getAuthContext(): Promise<AuthContext | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_approved")
    .eq("id", user.id)
    .maybeSingle();

  const isAdmin = profile?.role === "admin";
  return {
    supabase,
    user,
    profile: profile ?? null,
    isAdmin,
    isApproved: isAdmin || profile?.is_approved === true,
  };
}

export async function requireUser(): Promise<AuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) throw new AuthError("Unauthorized", 401);
  return ctx;
}

/** Signed in AND approved by an admin (admins always count as approved). */
export async function requireApprovedUser(): Promise<AuthContext> {
  const ctx = await requireUser();
  if (!ctx.isApproved) throw new AuthError("帳號尚未通過審核", 403);
  return ctx;
}

export async function requireAdmin(): Promise<AuthContext> {
  const ctx = await requireUser();
  if (!ctx.isAdmin) throw new AuthError("Forbidden: Admin access required", 403);
  return ctx;
}

/** Map an AuthError to an HTTP status for route handlers. */
export function authErrorStatus(error: unknown): number | null {
  return error instanceof AuthError ? error.status : null;
}
