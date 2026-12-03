"use server"

import { createClient } from "@/utils/supabase/server"
import { createServiceClient } from "@/utils/supabase/service"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAuthContext, requireAdmin } from "@/lib/server/auth"
import { consumeRateLimit, getClientIp } from "@/lib/server/rate-limit"
import { verifyTurnstile } from "@/lib/server/turnstile"
import {
  notifyMaintenanceCreated,
  notifyMaintenanceStatusChanged,
} from "@/lib/server/maintenance-notifications"
import {
  MAINTENANCE_UPLOAD_MAX_BYTES,
  detectAllowedFileType,
} from "@/lib/maintenance-files"

export type MaintenanceRequest = {
  id: string
  user_id: string | null
  applicant_name: string
  affiliation: 'student' | 'teacher' | 'staff'
  unit: string
  phone: string
  email: string
  location: string
  occurrence_time: string | null
  description: string
  attachments: string[]
  status: 'pending' | 'processing' | 'completed' | 'rejected'
  admin_notes: string | null
  created_at: string
  updated_at: string
  is_hidden: boolean
}

export type CreateMaintenanceRequestInput = {
  applicant_name: string
  affiliation: 'student' | 'teacher' | 'staff'
  unit: string
  phone: string
  email: string
  location: string
  occurrence_time?: string
  description: string
  attachments?: string[]
  turnstileToken?: string | null
}

const maintenanceStatusSchema = z.enum(["pending", "processing", "completed", "rejected"])

const createMaintenanceSchema = z.object({
  applicant_name: z.string().trim().min(1, "請輸入姓名").max(100),
  affiliation: z.enum(["student", "teacher", "staff"]),
  unit: z.string().trim().min(1, "請輸入所屬單位/系所").max(100),
  phone: z.string().trim().min(1, "請輸入聯絡電話").max(30),
  email: z.string().trim().email("請輸入有效的 E-mail").max(254),
  location: z.string().trim().min(1, "請輸入發生地點").max(200),
  occurrence_time: z.string().datetime().optional().nullable(),
  description: z.string().trim().min(10, "問題描述至少需要 10 個字").max(5000),
  attachments: z.array(z.string().url()).max(10).optional(),
  turnstileToken: z.string().max(2048).optional().nullable(),
})

/** Only accept attachment URLs that point at this project's maintenance bucket. */
function isOwnMaintenanceFileUrl(url: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "")
  if (!base) return false
  const prefix = `${base}/storage/v1/object/public/maintenance-files/`
  return url.startsWith(prefix) && !url.slice(prefix.length).includes("..")
}

// Visitors and not-yet-approved accounts (anyone can sign up) are treated the
// same: bot check + per-client limits. Approved members get a looser per-user
// limit so a compromised account still can't flood mail or storage.
const ANON_REPORT_LIMIT = { limit: 5, windowSeconds: 3600 }
const ANON_UPLOAD_LIMIT = { limit: 20, windowSeconds: 3600 }
const MEMBER_REPORT_LIMIT = { limit: 20, windowSeconds: 3600 }
const MEMBER_UPLOAD_LIMIT = { limit: 50, windowSeconds: 3600 }

async function checkAbuseLimits(
  kind: "create" | "upload",
  isApproved: boolean,
  userId: string | null,
  turnstileToken?: string | null,
): Promise<string | null> {
  if (isApproved && userId) {
    const limit = kind === "create" ? MEMBER_REPORT_LIMIT : MEMBER_UPLOAD_LIMIT
    const ok = await consumeRateLimit(`maintenance:${kind}:user`, userId, limit.limit, limit.windowSeconds)
    return ok ? null : kind === "create" ? "送出次數過多，請稍後再試" : "上傳次數過多，請稍後再試"
  }

  const ip = await getClientIp()
  if (kind === "create" && !(await verifyTurnstile(turnstileToken, ip))) {
    return "機器人驗證失敗，請重新整理頁面後再試"
  }
  const limit = kind === "create" ? ANON_REPORT_LIMIT : ANON_UPLOAD_LIMIT
  const ok = await consumeRateLimit(`maintenance:${kind}`, ip, limit.limit, limit.windowSeconds)
  return ok ? null : kind === "create" ? "送出次數過多，請稍後再試" : "上傳次數過多，請稍後再試"
}

// Create a new maintenance request
export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string }

// Errors are returned (not thrown) so the message reaches the user: Next.js
// hides thrown server-action messages in production builds.
export async function createMaintenanceRequest(
  data: CreateMaintenanceRequestInput,
): Promise<ActionResult> {
  const parsed = createMaintenanceSchema.safeParse(data)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "資料格式錯誤" }
  }
  const input = parsed.data

  const auth = await getAuthContext()
  const user = auth?.user ?? null

  // This form sends email, so it must not be usable as a relay.
  const limitError = await checkAbuseLimits("create", auth?.isApproved ?? false, user?.id ?? null, input.turnstileToken)
  if (limitError) return { ok: false, error: limitError }

  const attachments = input.attachments ?? []
  if (!attachments.every(isOwnMaintenanceFileUrl)) {
    return { ok: false, error: "附件來源不正確，請重新上傳" }
  }

  // Written by the server only (clients have no INSERT right on this table).
  const { data: created, error } = await createServiceClient()
    .from('maintenance_requests')
    .insert({
      user_id: user?.id || null,
      applicant_name: input.applicant_name,
      affiliation: input.affiliation,
      unit: input.unit,
      phone: input.phone,
      email: input.email,
      location: input.location,
      occurrence_time: input.occurrence_time || null,
      description: input.description,
      attachments,
    })
    .select('id, applicant_name, email, unit, location, description, status, admin_notes, created_at')
    .single()

  if (error || !created) {
    console.error('Error creating maintenance request:', error)
    return { ok: false, error: "提交失敗，請稍後再試" }
  }

  await notifyMaintenanceCreated(created)

  revalidatePath('/dashboard/report')
  revalidatePath('/dashboard/report/records')
  revalidatePath('/dashboard/admin/reports')
  return { ok: true }
}

// Upload file for maintenance request
export async function uploadMaintenanceFile(
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  const auth = await getAuthContext()
  const user = auth?.user ?? null

  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "請選擇檔案" }
  }
  if (file.size > MAINTENANCE_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "檔案超過 10MB 限制" }
  }

  const limitError = await checkAbuseLimits("upload", auth?.isApproved ?? false, user?.id ?? null)
  if (limitError) return { ok: false, error: limitError }

  // Trust the file's actual bytes, not its name or declared type.
  const bytes = new Uint8Array(await file.arrayBuffer())
  const detected = detectAllowedFileType(bytes)
  if (!detected) {
    return { ok: false, error: "僅接受 JPG、PNG、GIF、WebP 圖片或 PDF 檔" }
  }

  const folder = user?.id || 'anonymous'
  const fileName = `${folder}/${Date.now()}-${crypto.randomUUID()}.${detected.ext}`

  // Uploaded by the server only (no client upload policy on this bucket).
  const storageClient = createServiceClient()

  const { error } = await storageClient.storage
    .from('maintenance-files')
    .upload(fileName, bytes, { contentType: detected.mime, upsert: false })

  if (error) {
    console.error('Error uploading file:', error)
    return { ok: false, error: "檔案上傳失敗" }
  }

  const { data: { publicUrl } } = storageClient.storage
    .from('maintenance-files')
    .getPublicUrl(fileName)

  return { ok: true, data: { url: publicUrl } }
}

// Get all maintenance requests (admin only)
export async function getMaintenanceRequests(status?: string): Promise<MaintenanceRequest[]> {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) {
    return []
  }

  // Check if user is admin
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    return []
  }

  let query = supabase
    .from('maintenance_requests')
    .select('*')
    .order('created_at', { ascending: false })

  if (status && status !== 'all') {
    query = query.eq('status', status)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error fetching maintenance requests:', error)
    return []
  }

  return data as MaintenanceRequest[]
}

// Get user's own maintenance requests
export async function getUserMaintenanceRequests(): Promise<MaintenanceRequest[]> {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) {
    return []
  }

  const { data, error } = await supabase
    .from('maintenance_requests')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching user maintenance requests:', error)
    return []
  }

  return data as MaintenanceRequest[]
}

// Update maintenance request status (admin only)
export async function updateMaintenanceStatus(
  id: string,
  status: 'pending' | 'processing' | 'completed' | 'rejected',
  adminNotes?: string,
  isHidden?: boolean
) {
  const { supabase } = await requireAdmin()
  const nextStatus = maintenanceStatusSchema.parse(status)

  const { data: existingRequest, error: existingError } = await supabase
    .from('maintenance_requests')
    .select('id, status')
    .eq('id', id)
    .single()

  if (existingError || !existingRequest) {
    console.error('Error fetching maintenance request before update:', existingError)
    throw new Error("找不到報修案件")
  }

  const updateData: { status: string; admin_notes?: string; is_hidden?: boolean } = { status: nextStatus }
  if (adminNotes !== undefined) {
    updateData.admin_notes = adminNotes.slice(0, 5000)
  }
  if (isHidden !== undefined) {
    updateData.is_hidden = isHidden
  }

  const { data: updatedRequest, error } = await supabase
    .from('maintenance_requests')
    .update(updateData)
    .eq('id', id)
    .select('id, applicant_name, email, unit, location, description, status, admin_notes, created_at')
    .single()

  if (error || !updatedRequest) {
    console.error('Error updating maintenance request:', error)
    throw new Error("更新失敗")
  }

  // 需求 8: every stage change is emailed to the reporter.
  if (existingRequest.status !== updatedRequest.status) {
    await notifyMaintenanceStatusChanged(updatedRequest)
  }

  revalidatePath('/dashboard/admin/reports')
  revalidatePath('/dashboard/report/records')
}

export type MaintenanceNotification = {
  id: string
  event: string
  recipient_kind: 'reporter' | 'admin'
  recipient: string
  status: 'sending' | 'sent' | 'failed' | 'skipped'
  error: string | null
  created_at: string
}

// Notification history for one request (admin only)
export async function getMaintenanceNotifications(requestId: string): Promise<MaintenanceNotification[]> {
  const { supabase } = await requireAdmin()
  const { data, error } = await supabase
    .from('maintenance_notifications')
    .select('id, event, recipient_kind, recipient, status, error, created_at')
    .eq('request_id', requestId)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching maintenance notifications:', error)
    return []
  }
  return data as MaintenanceNotification[]
}

// Get single maintenance request by ID
export async function getMaintenanceRequestById(id: string): Promise<MaintenanceRequest | null> {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) {
    return null
  }

  const { data, error } = await supabase
    .from('maintenance_requests')
    .select('*')
    .eq('id', id)
    .single()

  if (error) {
    console.error('Error fetching maintenance request:', error)
    return null
  }

  return data as MaintenanceRequest
}
