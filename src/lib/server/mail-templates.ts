import "server-only";

import { getAppUrl } from "@/lib/server/mailer";

export function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Clip user-provided text so a mail can't be used to relay long spam. */
export function clip(value: string | null | undefined, max = 200) {
  const text = (value ?? "").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export type MailRow = { label: string; value: string };

export function renderMail(options: {
  heading: string;
  greeting?: string;
  paragraphs: string[];
  rows?: MailRow[];
  note?: { label: string; value: string } | null;
  action?: { label: string; path: string };
}) {
  const appUrl = getAppUrl();
  const rows = options.rows ?? [];
  // Only render a button for a real web URL (guards a misconfigured APP_URL).
  const actionUrl =
    options.action && /^https?:\/\//.test(appUrl) ? `${appUrl}${options.action.path}` : null;

  const html = `
    <div style="font-family: -apple-system, 'Noto Sans TC', 'Microsoft JhengHei', sans-serif; color: #0f172a; line-height: 1.6;">
      <h2 style="margin: 0 0 16px;">${escapeHtml(options.heading)}</h2>
      ${options.greeting ? `<p>${escapeHtml(options.greeting)}</p>` : ""}
      ${options.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
      ${
        rows.length
          ? `<ul>${rows
              .map((r) => `<li><strong>${escapeHtml(r.label)}：</strong>${escapeHtml(r.value)}</li>`)
              .join("")}</ul>`
          : ""
      }
      ${
        options.note?.value
          ? `<p><strong>${escapeHtml(options.note.label)}：</strong></p><p style="white-space: pre-wrap;">${escapeHtml(options.note.value)}</p>`
          : ""
      }
      ${
        actionUrl && options.action
          ? `<p><a href="${escapeHtml(actionUrl)}" style="display: inline-block; padding: 10px 20px; background-color: #0f172a; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: bold;">${escapeHtml(options.action.label)}</a></p>`
          : ""
      }
      <hr />
      <p style="font-size: 12px; color: #666;">此信件由竹師教育學院空間借用與修繕系統自動發送，請勿直接回覆。</p>
    </div>
  `;

  const text = [
    options.heading,
    "",
    options.greeting ?? "",
    ...options.paragraphs,
    "",
    ...rows.map((r) => `${r.label}：${r.value}`),
    options.note?.value ? `\n${options.note.label}：\n${options.note.value}` : "",
    actionUrl && options.action ? `\n${options.action.label}：${actionUrl}` : "",
    "",
    "此信件由系統自動發送，請勿直接回覆。",
  ]
    .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
    .join("\n");

  return { html, text };
}
