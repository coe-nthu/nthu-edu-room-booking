import "server-only";

import { createServiceClient } from "@/utils/supabase/service";
import { isDeliverableAddress, sendMail } from "@/lib/server/mailer";
import { clip, renderMail } from "@/lib/server/mail-templates";

export type MaintenanceStatus = "pending" | "processing" | "completed" | "rejected";

export const MAINTENANCE_STATUS_LABELS: Record<MaintenanceStatus, string> = {
  pending: "待處理",
  processing: "處理中",
  completed: "已完成",
  rejected: "已駁回",
};

type RequestForMail = {
  id: string;
  applicant_name: string;
  email: string | null;
  unit: string;
  location: string;
  description: string;
  status: MaintenanceStatus;
  admin_notes: string | null;
  created_at: string;
};

type ServiceClient = ReturnType<typeof createServiceClient>;

function formatTaipei(value: string) {
  return new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
}

function caseNumber(id: string) {
  return id.slice(0, 8).toUpperCase();
}

/**
 * Send one notification at most once per (request, event, recipient kind, recipient).
 * Returns the stored status.
 */
async function deliverOnce(
  client: ServiceClient,
  options: {
    requestId: string;
    event: string;
    recipientKind: "reporter" | "admin";
    recipient: string;
    build: () => { subject: string; html: string; text: string; tag: string };
  },
) {
  const { data: claimed, error: claimError } = await client
    .from("maintenance_notifications")
    .upsert(
      {
        request_id: options.requestId,
        event: options.event,
        recipient_kind: options.recipientKind,
        recipient: options.recipient,
        status: "sending",
      },
      { onConflict: "request_id,event,recipient_kind,recipient", ignoreDuplicates: true },
    )
    .select("id");

  if (claimError) {
    console.error("Failed to record maintenance notification:", claimError.message);
    return "failed" as const;
  }
  // Already sent (or being sent) before → don't send again.
  if (!claimed || claimed.length === 0) return "skipped" as const;

  const mail = options.build();
  const result = await sendMail({ to: options.recipient, ...mail });

  await client
    .from("maintenance_notifications")
    .update({
      status: result.ok ? "sent" : "failed",
      error: result.ok ? null : result.error.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("id", claimed[0].id);

  return result.ok ? ("sent" as const) : ("failed" as const);
}

/** "已受理" mail to the reporter + "有新報修" mail to people with 收件通知 on. */
export async function notifyMaintenanceCreated(request: RequestForMail) {
  const client = createServiceClient();
  const number = caseNumber(request.id);
  const rows = [
    { label: "案件編號", value: number },
    { label: "報修地點", value: clip(request.location, 100) },
    { label: "提交時間", value: formatTaipei(request.created_at) },
    { label: "目前狀態", value: MAINTENANCE_STATUS_LABELS.pending },
  ];

  const jobs: Promise<unknown>[] = [];

  if (isDeliverableAddress(request.email)) {
    jobs.push(
      deliverOnce(client, {
        requestId: request.id,
        event: "created",
        recipientKind: "reporter",
        recipient: request.email,
        build: () => ({
          subject: `【報修已受理】案件 ${number}`,
          tag: "maintenance.created",
          ...renderMail({
            heading: "報修案件已受理",
            greeting: `${clip(request.applicant_name, 50)} 您好：`,
            paragraphs: ["我們已收到您的報修，處理進度更新時會再以 email 通知您。"],
            rows,
            action: { label: "查看報修紀錄", path: "/dashboard/report/records" },
          }),
        }),
      }),
    );
  }

  for (const { email, isAdmin } of await getMaintenanceRecipients(client)) {
    jobs.push(
      deliverOnce(client, {
        requestId: request.id,
        event: "created",
        recipientKind: "admin",
        recipient: email,
        build: () => ({
          subject: `【新報修】${clip(request.location, 40)}（${number}）`,
          tag: "maintenance.admin_new",
          ...renderMail({
            heading: "有新的報修案件",
            paragraphs: [isAdmin ? "請至報修系統管理查看並處理。" : "系統收到一筆新的報修，內容如下。"],
            rows: [
              ...rows.slice(0, 3),
              { label: "報修人", value: `${clip(request.applicant_name, 50)}（${clip(request.unit, 50)}）` },
              { label: "問題描述", value: clip(request.description, 300) },
            ],
            // The management page is for administrators only.
            action: isAdmin
              ? { label: "前往報修系統管理", path: "/dashboard/admin/reports" }
              : { label: "查看報修紀錄", path: "/dashboard/report/records" },
          }),
        }),
      }),
    );
  }

  await Promise.allSettled(jobs);
}

/** Mail the reporter when the status actually changes. */
export async function notifyMaintenanceStatusChanged(request: RequestForMail) {
  if (!isDeliverableAddress(request.email)) return "skipped" as const;

  const client = createServiceClient();
  const number = caseNumber(request.id);
  const label = MAINTENANCE_STATUS_LABELS[request.status];

  const intro: Record<MaintenanceStatus, string> = {
    pending: "您的報修案件已重新列為待處理。",
    processing: "您的報修案件已開始處理。",
    completed: "您的報修案件已處理完成。",
    rejected: "您的報修案件經評估後無法受理，原因請見下方管理員備註。",
  };

  return deliverOnce(client, {
    requestId: request.id,
    // Callers only notify on a real status change. The minute-stamped key
    // additionally de-duplicates double submissions of the same change, while
    // a later genuine re-entry into a status (processing → pending →
    // processing) still notifies again.
    event: `status:${request.status}:${new Date().toISOString().slice(0, 16)}`,
    recipientKind: "reporter",
    recipient: request.email,
    build: () => ({
      subject: `【報修進度：${label}】案件 ${number}`,
      tag: `maintenance.status.${request.status}`,
      ...renderMail({
        heading: `報修進度更新：${label}`,
        greeting: `${clip(request.applicant_name, 50)} 您好：`,
        paragraphs: [intro[request.status]],
        rows: [
          { label: "案件編號", value: number },
          { label: "報修地點", value: clip(request.location, 100) },
          { label: "提交時間", value: formatTaipei(request.created_at) },
          { label: "目前狀態", value: label },
        ],
        // 每一階段都附管理員備註；沒有填寫時寫「無」（老師 2026-11-30）
        note: { label: "管理員備註", value: request.admin_notes?.trim() ? clip(request.admin_notes, 2000) : "無" },
        action: { label: "查看報修紀錄", path: "/dashboard/report/records" },
      }),
    }),
  });
}

type MaintenanceRecipient = { email: string; isAdmin: boolean };

/** Approved people whose "收件通知" setting is on (人員管理). */
async function getMaintenanceRecipients(client: ServiceClient): Promise<MaintenanceRecipient[]> {
  const { data: people, error } = await client
    .from("profiles")
    .select("id, role")
    .eq("notify_maintenance", true)
    .eq("is_approved", true);
  if (error) {
    console.error("Failed to load maintenance notification recipients:", error.message);
    return [];
  }

  const recipients = await Promise.all(
    (people ?? []).map(async ({ id, role }) => {
      const { data } = await client.auth.admin.getUserById(id);
      return { email: data.user?.email ?? null, isAdmin: role === "admin" };
    }),
  );
  return recipients.filter((person): person is MaintenanceRecipient => isDeliverableAddress(person.email));
}
