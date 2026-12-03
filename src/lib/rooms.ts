import type { Room } from "@/utils/supabase/queries";

function getFloorSortValue(floor: string | null | undefined) {
  const normalizedFloor = floor?.trim().toUpperCase();

  if (!normalizedFloor) {
    return Number.POSITIVE_INFINITY;
  }

  const basementMatch = normalizedFloor.match(/^B(\d+)F?$/);
  if (basementMatch) {
    return -Number(basementMatch[1]);
  }

  const floorMatch = normalizedFloor.match(/^(\d+)F?$/);
  if (floorMatch) {
    return Number(floorMatch[1]);
  }

  return Number.POSITIVE_INFINITY;
}

export function compareFloors(
  floorA: string | null | undefined,
  floorB: string | null | undefined,
) {
  const floorDiff = getFloorSortValue(floorA) - getFloorSortValue(floorB);

  if (floorDiff !== 0) {
    return floorDiff;
  }

  return String(floorA ?? "").localeCompare(String(floorB ?? ""), undefined, {
    numeric: true,
  });
}

export function compareRoomsByFloor(a: Room, b: Room) {
  const floorDiff = compareFloors(a.floor, b.floor);

  if (floorDiff !== 0) {
    return floorDiff;
  }

  const codeDiff = String(a.room_code ?? "").localeCompare(
    String(b.room_code ?? ""),
    undefined,
    { numeric: true },
  );

  if (codeDiff !== 0) {
    return codeDiff;
  }

  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

export function canAdminAccessRoom(
  room: Pick<Room, "is_active" | "admin_only">,
) {
  return room.is_active !== false || room.admin_only === true;
}

export function canUserAccessRoom(
  room: Pick<Room, "is_active" | "admin_only">,
) {
  return room.is_active !== false && room.admin_only !== true;
}

export function canAccessRoom(
  room: Pick<Room, "is_active" | "admin_only">,
  isAdmin: boolean,
) {
  return isAdmin ? canAdminAccessRoom(room) : canUserAccessRoom(room);
}

/** Maximum length of the admin-written room note (links make notes long). */
export const ROOM_ADMIN_NOTE_MAX_LENGTH = 1000;

/** 強力提醒（借用頁置中彈窗）最多字數。 */
export const ROOM_ALERT_MAX_LENGTH = 500;
/** 強力提醒彈窗至少顯示幾秒才能關閉。 */
export const ROOM_ALERT_MIN_SECONDS = 2;

export const ROOM_ACCESS_METHODS = ["key", "access_control", "other"] as const;
export type RoomAccessMethod = (typeof ROOM_ACCESS_METHODS)[number];
export const ROOM_ACCESS_METHOD_LABELS: Record<RoomAccessMethod, string> = {
  key: "鑰匙",
  access_control: "門禁系統",
  other: "其他",
};
export const ROOM_ACCESS_OTHER_MAX_LENGTH = 100;

/** Valid, de-duplicated access methods in display order; defaults to key. */
export function normalizeAccessMethods(value: unknown): RoomAccessMethod[] {
  const list = Array.isArray(value) ? value : [];
  const methods = ROOM_ACCESS_METHODS.filter((method) => list.includes(method));
  return methods.length > 0 ? methods : ["key"];
}

/** e.g. "鑰匙、門禁系統、其他（向警衛室登記）". */
export function formatAccessMethods(
  room: { access_methods?: unknown; access_other?: string | null },
) {
  return normalizeAccessMethods(room.access_methods)
    .map((method) =>
      method === "other" && room.access_other?.trim()
        ? `其他（${room.access_other.trim()}）`
        : ROOM_ACCESS_METHOD_LABELS[method],
    )
    .join("、");
}
