"use server";

import { createServiceClient } from "@/utils/supabase/service";
import { createClient } from "@/utils/supabase/server";
import { sendMail } from "@/lib/server/mailer";
import { renderMail } from "@/lib/server/mail-templates";
import { revalidatePath } from "next/cache";

export type AdminUser = {
  id: string;
  email: string;
  role: string;
  is_approved: boolean;
  notify_maintenance: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  full_name: string | null;
  user_type: string | null;
  supervisor_name: string | null;
  phone: string | null;
  department_name: string | null;
};

// Ensure current user is admin
async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Unauthorized");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") throw new Error("Forbidden");
  return user;
}

export async function getUsers(): Promise<AdminUser[]> {
  await requireAdmin();
  const supabaseAdmin = createServiceClient();

  // 1. Get all auth users
  const {
    data: { users },
    error: usersError,
  } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (usersError) throw usersError;

  // 1.1 Filter only users who have verified their email
  const verifiedUsers = users.filter((user) => user.email_confirmed_at);

  // 2. Get all profiles
  const { data: profiles, error: profilesError } = await supabaseAdmin
    .from("profiles")
    .select(
      "id, role, is_approved, notify_maintenance, full_name, user_type, supervisor_name, phone, department:departments(name)",
    );

  if (profilesError) throw profilesError;

  type ProfileRow = {
    id: string;
    role: string | null;
    is_approved: boolean | null;
    notify_maintenance: boolean | null;
    full_name: string | null;
    user_type: string | null;
    supervisor_name: string | null;
    phone: string | null;
    department?: { name: string } | null;
  };

  // 3. Merge data (only for verified users)
  const mergedUsers = verifiedUsers.map((user) => {
    const profile = profiles?.find((p) => p.id === user.id) as
      | ProfileRow
      | undefined;
    return {
      id: user.id,
      email: user.email || "",
      role: profile?.role || "user",
      is_approved: profile?.is_approved || false,
      notify_maintenance: profile?.notify_maintenance || false,
      created_at: user.created_at,
      last_sign_in_at: user.last_sign_in_at || null,
      full_name: profile?.full_name ?? null,
      user_type: profile?.user_type ?? null,
      supervisor_name: profile?.supervisor_name ?? null,
      phone: profile?.phone ?? null,
      department_name: profile?.department?.name ?? null,
    };
  });

  return mergedUsers;
}

export async function approveUser(userId: string, _email?: string) {
  await requireAdmin();
  const supabaseAdmin = createServiceClient();

  // Update profile approval status
  const { error } = await supabaseAdmin
    .from("profiles")
    .update({ is_approved: true })
    .eq("id", userId);

  if (error) throw error;

  // Send notification email to the account's own address (looked up
  // server-side rather than trusting the address passed from the browser).
  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId);
  const email = authUser.user?.email;
  if (email) {
    const { html, text } = renderMail({
      heading: "帳號審核通過通知",
      greeting: "您好：",
      paragraphs: [
        "您的空間借用與修繕系統帳號已通過管理員審核。",
        "您現在可以登入系統進行空間借用與修繕通報了。",
      ],
      action: { label: "前往登入", path: "/login" },
    });
    const result = await sendMail({
      to: email,
      subject: "您的帳號已通過審核",
      html,
      text,
      tag: "account.approved",
    });
    if (!result.ok) {
      // Don't block approval if email fails
      console.error("Failed to send approval email:", result.error);
    }
  }

  revalidatePath("/dashboard/admin/users");
}

export async function deleteUser(userId: string) {
  const me = await requireAdmin();
  if (me.id === userId) throw new Error("Cannot delete your own account");
  const supabaseAdmin = createServiceClient();

  // 1. 刪除此使用者相關的業務資料（例如預約紀錄）
  const { error: bookingsError } = await supabaseAdmin
    .from("bookings")
    .delete()
    .eq("user_id", userId);

  if (bookingsError) {
    throw bookingsError;
  }

  // 2. 刪除 profile（避免 FK 造成 auth.users 無法刪除）
  const { error: profileError } = await supabaseAdmin
    .from("profiles")
    .delete()
    .eq("id", userId);

  if (profileError) {
    throw profileError;
  }

  // 3. 最後刪除 auth.users 帳號
  const { error: authError } =
    await supabaseAdmin.auth.admin.deleteUser(userId);

  if (authError) throw authError;
  revalidatePath("/dashboard/admin/users");
}

export async function toggleAdminRole(userId: string, currentRole: string) {
  const me = await requireAdmin();
  // Also keeps at least one administrator in the system.
  if (me.id === userId) throw new Error("Cannot change your own role");
  const supabaseAdmin = createServiceClient();

  const newRole = currentRole === "admin" ? "user" : "admin";

  const { error } = await supabaseAdmin
    .from("profiles")
    .update({ role: newRole })
    .eq("id", userId);

  if (error) throw error;
  revalidatePath("/dashboard/admin/users");
}

/** Turn "new maintenance request" emails on or off for one person. */
export async function setMaintenanceNotify(userId: string, enabled: boolean) {
  await requireAdmin();
  if (typeof enabled !== "boolean") throw new Error("Invalid value");

  let query = createServiceClient()
    .from("profiles")
    .update({ notify_maintenance: enabled })
    .eq("id", userId);
  // The emails contain reporter details: approved accounts only.
  if (enabled) query = query.eq("is_approved", true);

  const { data, error } = await query.select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("User not found or not approved");

  revalidatePath("/dashboard/admin/users");
}
