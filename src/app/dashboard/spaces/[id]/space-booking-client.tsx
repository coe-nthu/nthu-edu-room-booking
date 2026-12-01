"use client";

import { useState } from "react";
import { Room } from "@/utils/supabase/queries";
import {
  SemesterSetting,
  PRE_REGISTRATION_NOTICE,
  isDateInUpcomingSemester,
} from "@/utils/semester";
import { BookingWidget } from "./booking-widget";
import { RoomTimetable } from "@/components/booking/room-timetable";
import { RoomImageGallery } from "./room-detail-image";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import Link from "next/link";
import { Linkify } from "@/components/linkify";
import { Users, Layers, ArrowLeft, StickyNote, KeyRound, CalendarClock } from "lucide-react";
import { StrongAlertDialog } from "@/components/strong-alert-dialog";
import { formatAccessMethods } from "@/lib/rooms";

type SpaceBookingClientProps = {
  room: Room;
  semesters: SemesterSetting[];
  isAdmin: boolean;
};

export function SpaceBookingClient({
  room,
  semesters,
  isAdmin,
}: SpaceBookingClientProps) {
  const [selectedSlot, setSelectedSlot] = useState<{
    start: Date;
    end: Date;
  } | null>(null);
  // 強力提醒：有設定才彈出，每次打開借用頁都要看一次
  const alertMessage = room.alert_message?.trim() || "";
  const [alertOpen, setAlertOpen] = useState(alertMessage.length > 0);
  // 選到尚未開始學期的日期 → 預登記提醒（Meeting 空間沒有課表，不需要）
  const isPreRegistration =
    !!selectedSlot &&
    room.room_type !== "Meeting" &&
    isDateInUpcomingSemester(selectedSlot.start, semesters);

  return (
    <div className="space-y-6">
      {alertMessage && (
        <StrongAlertDialog
          open={alertOpen}
          title={`${room.name} 使用提醒`}
          onConfirm={() => setAlertOpen(false)}
        >
          <Linkify text={alertMessage} className="text-lg font-semibold" />
        </StrongAlertDialog>
      )}
      <Button variant="ghost" asChild className="pl-0">
        <Link href="/dashboard/spaces">
          <ArrowLeft className="mr-2 h-4 w-4" /> 返回空間一覽
        </Link>
      </Button>

      {/* 空間備註：整頁最上方、橫跨兩欄，手機與桌機都第一眼看到 */}
      {room.admin_note?.trim() && (
        <section
          aria-labelledby="room-admin-note"
          data-testid="room-admin-note"
          className="rounded-lg border-[3px] border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-50"
        >
          <h3
            id="room-admin-note"
            className="mb-2 flex items-center gap-2 font-semibold"
          >
            <StickyNote className="h-4 w-4" />
            空間備註
          </h3>
          <Linkify text={room.admin_note} />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[380px_1fr] items-start">
        <div className="space-y-6">
          <div className="flex justify-between items-start mb-4">
            <div>
              <h1 className="text-3xl font-bold mb-2">{room.name}</h1>
              <div className="flex gap-2">
                {room.room_type && (
                  <Badge variant="secondary">{room.room_type}</Badge>
                )}
                <Badge variant="outline">{room.room_code}</Badge>
              </div>
            </div>
            <div className="flex flex-col gap-2 items-end pt-1">
              <div className="flex items-center gap-2 text-muted-foreground">
                <Users className="h-4 w-4" />
                <span className="text-sm">可容納 {room.capacity} 人</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Layers className="h-4 w-4" />
                <span className="text-sm">位於 {room.floor}</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <KeyRound className="h-4 w-4" />
                <span className="text-sm" data-testid="room-access">
                  進入方式：{formatAccessMethods(room)}
                </span>
              </div>
              <div className="pt-2">
                <span className="text-sm text-red-500 font-medium whitespace-nowrap">
                  ※ 淺紅色區域為禁止借用時段
                </span>
              </div>
            </div>
          </div>
          {/* Image & Basic Info */}
          <RoomImageGallery room={room} />

          <div>
            {/* Booking Widget */}
            <BookingWidget
              room={room}
              semesters={semesters}
              isAdmin={isAdmin}
              selectedSlot={selectedSlot}
              onChange={setSelectedSlot}
            />
            {isPreRegistration && (
              <div
                role="note"
                data-testid="pre-registration-notice"
                className="mt-4 flex gap-2 rounded-lg border-2 border-sky-400 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-50"
              >
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  <strong>預登記提醒：</strong>
                  {PRE_REGISTRATION_NOTICE}
                </p>
              </div>
            )}
          </div>

          <Separator className="my-4" />

          <h3 className="font-semibold mb-2">空間設備</h3>
          <div className="text-sm text-muted-foreground mb-6">
            {Array.isArray(room.equipment) && room.equipment.length > 0 ? (
              <ul className="list-disc list-inside">
                {room.equipment.map((item: unknown, i: number) => (
                  <li key={i}>
                    {typeof item === "string" ? item : JSON.stringify(item)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>無特別標註設備</p>
            )}
          </div>
        </div>

        {/* Timetable */}
        <div className="space-y-4">
          <RoomTimetable
            roomId={room.id}
            onSelectSlot={setSelectedSlot}
            selectedSlot={selectedSlot}
            unavailablePeriods={room.unavailable_periods}
          />
        </div>
      </div>
    </div>
  );
}
