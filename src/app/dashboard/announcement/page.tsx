import { Megaphone } from "lucide-react";
import { getAnnouncements } from "@/app/actions/announcements";
import { getAuthContext } from "@/lib/server/auth";
import { AnnouncementBoard } from "./announcement-board";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "公告 | 竹師教育學院空間借用與修繕系統",
};

export default async function AnnouncementPage() {
  const [announcements, auth] = await Promise.all([
    getAnnouncements(),
    getAuthContext(),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center gap-2">
        <Megaphone className="h-6 w-6" />
        <h2 className="text-2xl font-bold tracking-tight">公告</h2>
      </div>
      <AnnouncementBoard
        announcements={announcements}
        isAdmin={auth?.isAdmin ?? false}
      />
    </div>
  );
}
