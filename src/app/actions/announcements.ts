"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createServiceClient } from "@/utils/supabase/service";
import { requireAdmin } from "@/lib/server/auth";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_PATH,
  ANNOUNCEMENT_TITLE_MAX,
  sortAnnouncements,
  type Announcement,
} from "@/lib/announcements";

const COLUMNS =
  "id, title, body, is_pinned, is_published, created_at, updated_at";

const announcementSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "請輸入標題")
    .max(ANNOUNCEMENT_TITLE_MAX, `標題最多 ${ANNOUNCEMENT_TITLE_MAX} 字`),
  body: z
    .string()
    .max(ANNOUNCEMENT_BODY_MAX, `內容最多 ${ANNOUNCEMENT_BODY_MAX} 字`),
  is_pinned: z.boolean(),
  is_published: z.boolean(),
});

export type AnnouncementInput = z.infer<typeof announcementSchema>;

function parseInput(input: unknown): AnnouncementInput {
  const result = announcementSchema.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues[0]?.message ?? "資料格式錯誤");
  }
  return { ...result.data, body: result.data.body.trim() };
}

const idSchema = z.string().uuid();

/**
 * Announcements visible to the current viewer: everyone sees published ones;
 * admins also see drafts (enforced by RLS).
 */
export async function getAnnouncements(): Promise<Announcement[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("announcements")
    .select(COLUMNS)
    .order("is_pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    console.error("Error fetching announcements:", error);
    return [];
  }

  return sortAnnouncements((data ?? []) as Announcement[]);
}

export async function createAnnouncement(input: AnnouncementInput) {
  const { user } = await requireAdmin();
  const values = parseInput(input);

  const { error } = await createServiceClient()
    .from("announcements")
    .insert({ ...values, created_by: user.id, updated_by: user.id });

  if (error) throw new Error(error.message);
  revalidatePath(ANNOUNCEMENT_PATH);
}

export async function updateAnnouncement(id: string, input: AnnouncementInput) {
  const { user } = await requireAdmin();
  const values = parseInput(input);

  const { error } = await createServiceClient()
    .from("announcements")
    .update({ ...values, updated_by: user.id })
    .eq("id", idSchema.parse(id));

  if (error) throw new Error(error.message);
  revalidatePath(ANNOUNCEMENT_PATH);
}

export async function deleteAnnouncement(id: string) {
  await requireAdmin();

  const { error } = await createServiceClient()
    .from("announcements")
    .delete()
    .eq("id", idSchema.parse(id));

  if (error) throw new Error(error.message);
  revalidatePath(ANNOUNCEMENT_PATH);
}
