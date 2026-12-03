import "server-only";

import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/server/auth";
import { ANNOUNCEMENT_PATH } from "@/lib/announcements";

/**
 * Page-level admin guard (defense in depth behind the middleware check):
 * visitors go to /login, everyone else who isn't an admin to /dashboard.
 */
export async function requireAdminPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  if (!ctx.isAdmin) redirect(ANNOUNCEMENT_PATH);
  return ctx;
}
