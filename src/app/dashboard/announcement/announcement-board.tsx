"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pin, Pencil, Plus, Trash2, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Linkify } from "@/components/linkify";
import {
  createAnnouncement,
  deleteAnnouncement,
  updateAnnouncement,
} from "@/app/actions/announcements";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type Announcement,
} from "@/lib/announcements";
import { toTaipeiTime } from "@/lib/utils";

type Draft = {
  title: string;
  body: string;
  is_pinned: boolean;
  is_published: boolean;
};

const EMPTY_DRAFT: Draft = {
  title: "",
  body: "",
  is_pinned: false,
  is_published: true,
};

function formatDate(value: string) {
  return format(toTaipeiTime(value), "yyyy/MM/dd HH:mm");
}

export function AnnouncementBoard({
  announcements,
  isAdmin,
}: {
  announcements: Announcement[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [deleting, setDeleting] = useState<Announcement | null>(null);

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setIsFormOpen(true);
  };

  const openEdit = (announcement: Announcement) => {
    setEditing(announcement);
    setDraft({
      title: announcement.title,
      body: announcement.body,
      is_pinned: announcement.is_pinned,
      is_published: announcement.is_published,
    });
    setIsFormOpen(true);
  };

  const save = () => {
    if (!draft.title.trim()) {
      toast.error("請輸入標題");
      return;
    }
    startTransition(async () => {
      try {
        const result = editing
          ? await updateAnnouncement(editing.id, draft)
          : await createAnnouncement(draft);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(editing ? "公告已更新" : "公告已儲存");
        setIsFormOpen(false);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "儲存失敗");
      }
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const target = deleting;
    startTransition(async () => {
      try {
        const result = await deleteAnnouncement(target.id);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success("公告已刪除");
        setDeleting(null);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "刪除失敗");
      }
    });
  };

  return (
    <div className="space-y-4">
      {isAdmin && (
        <div className="flex justify-end">
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            新增公告
          </Button>
        </div>
      )}

      {announcements.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            目前沒有公告
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-4" aria-label="公告列表">
          {announcements.map((announcement) => (
            <li key={announcement.id}>
              <Card
                className={
                  announcement.is_pinned
                    ? "border-amber-300 dark:border-amber-700"
                    : undefined
                }
              >
                <CardHeader className="gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-lg leading-snug">
                      {announcement.is_pinned && (
                        <Badge className="bg-amber-500 hover:bg-amber-500">
                          <Pin className="mr-1 h-3 w-3" />
                          置頂
                        </Badge>
                      )}
                      {!announcement.is_published && (
                        <Badge variant="outline">
                          <EyeOff className="mr-1 h-3 w-3" />
                          未發布（僅管理員可見）
                        </Badge>
                      )}
                      <span className="break-words">{announcement.title}</span>
                    </CardTitle>
                    {isAdmin && (
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEdit(announcement)}
                          aria-label={`編輯「${announcement.title}」`}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 hover:text-red-700"
                          onClick={() => setDeleting(announcement)}
                          aria-label={`刪除「${announcement.title}」`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    發布於 {formatDate(announcement.created_at)}
                    {announcement.updated_at !== announcement.created_at &&
                      `・更新於 ${formatDate(announcement.updated_at)}`}
                  </p>
                </CardHeader>
                {announcement.body && (
                  <CardContent className="text-sm leading-7">
                    <Linkify text={announcement.body} />
                  </CardContent>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {isAdmin && (
        <>
          <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
            <DialogContent className="sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>{editing ? "編輯公告" : "新增公告"}</DialogTitle>
                <DialogDescription>
                  內容為純文字；網址（http:// 或 https://）會自動變成連結。
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="announcement-title">標題</Label>
                  <Input
                    id="announcement-title"
                    value={draft.title}
                    maxLength={ANNOUNCEMENT_TITLE_MAX}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, title: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="announcement-body">內容</Label>
                    <span className="text-xs text-muted-foreground">
                      {draft.body.length}/{ANNOUNCEMENT_BODY_MAX}
                    </span>
                  </div>
                  <Textarea
                    id="announcement-body"
                    value={draft.body}
                    maxLength={ANNOUNCEMENT_BODY_MAX}
                    className="min-h-[200px]"
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, body: e.target.value }))
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-6">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="announcement-pinned"
                      checked={draft.is_pinned}
                      onCheckedChange={(checked) =>
                        setDraft((d) => ({ ...d, is_pinned: checked }))
                      }
                    />
                    <Label htmlFor="announcement-pinned">置頂</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      id="announcement-published"
                      checked={draft.is_published}
                      onCheckedChange={(checked) =>
                        setDraft((d) => ({ ...d, is_published: checked }))
                      }
                    />
                    <Label htmlFor="announcement-published">
                      發布（關閉則只有管理員看得到）
                    </Label>
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setIsFormOpen(false)}
                  disabled={isPending}
                >
                  取消
                </Button>
                <Button onClick={save} disabled={isPending}>
                  {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  儲存
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <AlertDialog
            open={deleting !== null}
            onOpenChange={(open) => !open && setDeleting(null)}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>刪除公告？</AlertDialogTitle>
                <AlertDialogDescription>
                  「{deleting?.title}」刪除後無法復原。若只是暫時不顯示，可改用「編輯 → 取消發布」。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isPending}>取消</AlertDialogCancel>
                <AlertDialogAction
                  onClick={confirmDelete}
                  className="bg-red-600 hover:bg-red-700"
                  disabled={isPending}
                >
                  刪除
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
}
