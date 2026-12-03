import { createServerClient } from "@supabase/ssr";
import { getSupabasePublicKey, getSupabaseUrl } from "./env";
import { NextResponse, type NextRequest } from "next/server";
import { ANNOUNCEMENT_PATH } from "@/lib/announcements";

const publicPaths = [
  "/login",
  "/auth",
  "/reset-password",
  "/dashboard/announcement",
  "/dashboard/spaces",
  "/dashboard/rules",
  "/dashboard/downloads",
  "/dashboard/report",
  "/dashboard/report/records",
  // Vercel Cron; the route checks CRON_SECRET itself.
  "/api/cron",
];

const adminPathsOpenToApprovers = ["/dashboard/admin/approver-review"];

export function isAdminOnlyPath(pathname: string) {
  if (pathname !== "/dashboard/admin" && !pathname.startsWith("/dashboard/admin/")) {
    return false;
  }
  return !adminPathsOpenToApprovers.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export function isPublicPath(pathname: string) {
  return publicPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export async function updateSession(request: NextRequest) {
  if (isPublicPath(request.nextUrl.pathname) || request.nextUrl.pathname === "/") {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabasePublicKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // If user is not logged in and trying to access a protected route
  if (!user) {
    // Visitors opening the bare dashboard URL (often shared) land on the
    // public announcement board, not the login page. Only the exact
    // "/dashboard" path — sub-pages stay protected.
    if (request.nextUrl.pathname === "/dashboard") {
      return NextResponse.redirect(new URL(ANNOUNCEMENT_PATH, request.url));
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  // Always read approval/role from the database. (The former
  // "user_auth_status" cookie cache was unsigned and could be forged.)
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("is_approved, role")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    console.error("Middleware profile fetch error:", error);
  }

  const isAdmin = profile?.role === "admin";
  const isApproved = isAdmin || (profile?.is_approved ?? false);
  const pathname = request.nextUrl.pathname;
  const isPendingPage = pathname === "/approval-pending";

  // Clean up the legacy cache cookie if a browser still has it.
  if (request.cookies.get("user_auth_status")) {
    supabaseResponse.cookies.delete("user_auth_status");
  }

  // If not approved and trying to access protected pages, redirect to pending page
  if (!isApproved && !isPendingPage) {
    return NextResponse.redirect(new URL("/approval-pending", request.url));
  }

  // If approved but trying to access pending page, redirect to dashboard
  if (isApproved && isPendingPage) {
    return NextResponse.redirect(new URL(ANNOUNCEMENT_PATH, request.url));
  }

  // Admin area: admins only (room approvers may open their review page).
  if (
    isAdminOnlyPath(pathname) &&
    !isAdmin
  ) {
    return NextResponse.redirect(new URL(ANNOUNCEMENT_PATH, request.url));
  }

  return supabaseResponse;
}
