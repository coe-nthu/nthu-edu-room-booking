"use server";

import { createClient } from "@/utils/supabase/server";
import { createServiceClient } from "@/utils/supabase/service";
import { revalidatePath } from "next/cache";
import { Room } from "@/utils/supabase/queries";
import {
  normalizeAccessMethods,
  ROOM_ACCESS_OTHER_MAX_LENGTH,
  ROOM_ADMIN_NOTE_MAX_LENGTH,
  ROOM_ALERT_MAX_LENGTH,
} from "@/lib/rooms";
import {
  getPrimaryRoomImage,
  getRoomImageStoragePath,
  normalizeRoomImageList,
  ROOM_IMAGES_BUCKET,
} from "@/lib/room-images";
import { closeObsoleteScheduleConflicts } from "@/lib/server/schedule-conflict-cleanup";

// Check if user is admin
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

  if (profile?.role !== "admin") {
    throw new Error("Forbidden: Admin access required");
  }

  return supabase;
}

function normalizeRoomAdminNote(value: string | null | undefined) {
  const note = value?.trim() || null;
  if (note && note.length > ROOM_ADMIN_NOTE_MAX_LENGTH) {
    throw new Error(`空間備註最多 ${ROOM_ADMIN_NOTE_MAX_LENGTH} 字`);
  }

  return note;
}

function normalizeRoomAlert(value: string | null | undefined) {
  const alert = value?.trim() || null;
  if (alert && alert.length > ROOM_ALERT_MAX_LENGTH) {
    throw new Error(`強力提醒最多 ${ROOM_ALERT_MAX_LENGTH} 字`);
  }
  return alert;
}

function normalizeRoomAccess(data: Partial<Room>) {
  const accessMethods = normalizeAccessMethods(data.access_methods);
  const other = accessMethods.includes("other") ? data.access_other?.trim() || null : null;
  if (other && other.length > ROOM_ACCESS_OTHER_MAX_LENGTH) {
    throw new Error(`「其他」進入方式說明最多 ${ROOM_ACCESS_OTHER_MAX_LENGTH} 字`);
  }
  return { access_methods: accessMethods, access_other: other };
}

export async function createRoom(data: Partial<Room>) {
  const supabase = await requireAdmin();
  const imageUrls = normalizeRoomImageList(data.image_urls, data.image_url);
  const primaryImageUrl = getPrimaryRoomImage(data.image_url, imageUrls);
  const adminNote = normalizeRoomAdminNote(data.admin_note);
  const alertMessage = normalizeRoomAlert(data.alert_message);
  const access = normalizeRoomAccess(data);

  const { error } = await supabase.from("rooms").insert({
    name: data.name,
    room_code: data.room_code,
    capacity: data.capacity,
    floor: data.floor,
    room_type: data.room_type,
    equipment: data.equipment || [],
    unavailable_periods: data.unavailable_periods || [],
    image_url: primaryImageUrl,
    image_urls: imageUrls,
    is_active: data.is_active ?? true,
    allow_noon: data.allow_noon ?? false,
    admin_only: data.admin_only ?? false,
    admin_note: adminNote,
    alert_message: alertMessage,
    ...access,
  });

  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/admin/rooms");
  revalidatePath("/dashboard/spaces");
}

export async function updateRoom(id: string, data: Partial<Room>) {
  const supabase = await requireAdmin();
  const imageUrls = normalizeRoomImageList(data.image_urls, data.image_url);
  const primaryImageUrl = getPrimaryRoomImage(data.image_url, imageUrls);
  const adminNote = normalizeRoomAdminNote(data.admin_note);
  const alertMessage = normalizeRoomAlert(data.alert_message);
  const access = normalizeRoomAccess(data);

  const { error } = await supabase
    .from("rooms")
    .update({
      name: data.name,
      room_code: data.room_code,
      capacity: data.capacity,
      floor: data.floor,
      room_type: data.room_type,
      equipment: data.equipment,
      unavailable_periods: data.unavailable_periods,
      image_url: primaryImageUrl,
      image_urls: imageUrls,
      allow_noon: data.allow_noon,
      admin_only: data.admin_only,
      admin_note: adminNote,
      alert_message: alertMessage,
      ...access,
    })
    .eq("id", id);

  if (error) throw new Error(error.message);

  // 加退選後課表刪改：已不存在的上課時段，其未處理衝突自動結案並通知借用人
  let closedConflicts = 0;
  let cleanupFailed = false;
  if (data.unavailable_periods !== undefined) {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const cleanup = await closeObsoleteScheduleConflicts(
        createServiceClient(),
        id,
        data.unavailable_periods,
        user?.id ?? null,
      );
      closedConflicts = cleanup.closed;
      if (cleanup.closed > 0) revalidatePath("/dashboard/admin/schedule-conflicts");
    } catch (cleanupError) {
      // The room is saved; the daily job re-checks open conflicts, but the
      // admin should know the "conflict lifted" mails were not sent now.
      console.error("Failed to close obsolete schedule conflicts:", cleanupError);
      cleanupFailed = true;
    }
  }

  revalidatePath("/dashboard/admin/rooms");
  revalidatePath("/dashboard/spaces");
  revalidatePath(`/dashboard/spaces/${id}`);
  return { closedConflicts, cleanupFailed };
}

export async function toggleRoomStatus(id: string, isActive: boolean) {
  const supabase = await requireAdmin();

  const { error } = await supabase
    .from("rooms")
    .update({ is_active: isActive })
    .eq("id", id);

  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/admin/rooms");
  revalidatePath("/dashboard/spaces");
}

export async function deleteRoomImage(
  imageUrl: string,
  options?: {
    roomId?: string;
    imageUrls?: string[];
    primaryImageUrl?: string | null;
  },
) {
  await requireAdmin();
  const serviceSupabase = createServiceClient();
  const trimmedImageUrl = imageUrl.trim();
  if (!trimmedImageUrl) throw new Error("No image URL provided");

  let nextImageUrls: string[] | null = null;
  let nextPrimaryImageUrl: string | null = null;
  const roomId = options?.roomId;

  if (roomId) {
    nextImageUrls = normalizeRoomImageList(
      options?.imageUrls,
      options?.primaryImageUrl,
    ).filter((url) => url !== trimmedImageUrl);
    nextPrimaryImageUrl = getPrimaryRoomImage(
      options?.primaryImageUrl === trimmedImageUrl
        ? null
        : options?.primaryImageUrl,
      nextImageUrls,
    );
  }

  const objectPath = getRoomImageStoragePath(trimmedImageUrl);
  if (!objectPath) {
    throw new Error("Unable to resolve room image storage path");
  }

  const { error: removeError } = await serviceSupabase.storage
    .from(ROOM_IMAGES_BUCKET)
    .remove([objectPath]);

  if (removeError) throw new Error(removeError.message);

  if (roomId && nextImageUrls) {
    const { error: updateError } = await serviceSupabase
      .from("rooms")
      .update({
        image_url: nextPrimaryImageUrl,
        image_urls: nextImageUrls,
      })
      .eq("id", roomId);

    if (updateError) throw new Error(updateError.message);

    revalidatePath("/dashboard/admin/rooms");
    revalidatePath("/dashboard/spaces");
    revalidatePath(`/dashboard/spaces/${roomId}`);
  }

  return {
    image_url: nextPrimaryImageUrl,
    image_urls: nextImageUrls,
  };
}

export async function uploadRoomImage(formData: FormData): Promise<string> {
  const supabase = await requireAdmin();

  const file = formData.get("file") as File;
  if (!file) throw new Error("No file provided");

  const rawFileExt = file.name.split(".").pop() ?? "jpg";
  const fileExt = rawFileExt.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  const fileName = `${Date.now()}-${crypto.randomUUID()}.${fileExt || "jpg"}`;
  const filePath = `${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from(ROOM_IMAGES_BUCKET)
    .upload(filePath, file);

  if (uploadError) throw new Error(uploadError.message);

  const {
    data: { publicUrl },
  } = supabase.storage.from(ROOM_IMAGES_BUCKET).getPublicUrl(filePath);

  return publicUrl;
}
