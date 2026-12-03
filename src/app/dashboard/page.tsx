import { redirect } from "next/navigation";
import { ANNOUNCEMENT_PATH } from "@/lib/announcements";

// Everyone (visitors, members and admins) lands on the announcement board.
export default function DashboardPage() {
  redirect(ANNOUNCEMENT_PATH);
}
