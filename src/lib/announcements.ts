export const ANNOUNCEMENT_PATH = "/dashboard/announcement";

export const ANNOUNCEMENT_TITLE_MAX = 200;
export const ANNOUNCEMENT_BODY_MAX = 10000;

export type Announcement = {
  id: string;
  title: string;
  body: string;
  is_pinned: boolean;
  is_published: boolean;
  created_at: string;
  updated_at: string;
};

/** Pinned first, then newest first. */
export function sortAnnouncements<T extends Pick<Announcement, "is_pinned" | "created_at">>(
  list: T[],
): T[] {
  return [...list].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
}
