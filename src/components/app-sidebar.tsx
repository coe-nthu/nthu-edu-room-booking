"use client";

import {
  Calendar,
  Home,
  Inbox,
  LogOut,
  User,
  LayoutDashboard,
  BookOpen,
  FileDown,
  Users,
  Cog,
  AlertCircle,
  ClipboardList,
  LogIn,
  ShieldCheck,
  BarChart3,
  Megaphone,
  CalendarX2,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useUser } from "@/hooks/use-user";
import { createClient } from "@/utils/supabase/client";
import { useRouter, usePathname } from "next/navigation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Skeleton } from "@/components/ui/skeleton";
import { countMyOpenScheduleConflicts } from "@/app/actions/my-schedule-conflicts";

const items = [
  {
    title: "公告",
    url: "/dashboard/announcement",
    icon: Megaphone,
    highlight: false,
  },
  {
    title: "借用規則",
    url: "/dashboard/rules",
    icon: BookOpen,
    highlight: true,
  },
  {
    title: "文件下載",
    url: "/dashboard/downloads",
    icon: FileDown,
    highlight: false,
  },
  {
    title: "借用空間",
    url: "/dashboard/spaces",
    icon: Home,
    highlight: false,
  },
  {
    title: "我的預約",
    url: "/dashboard/my-bookings",
    icon: Calendar,
  },
];

const reportItems = [
  {
    title: "線上填報",
    url: "/dashboard/report",
    icon: AlertCircle,
  },
  {
    title: "報修紀錄",
    url: "/dashboard/report/records",
    icon: ClipboardList,
  },
];

const adminItems = [
  {
    title: "預約管理",
    url: "/dashboard/admin/approvals",
    icon: Inbox,
  },
  {
    title: "空間管理",
    url: "/dashboard/admin/rooms",
    icon: LayoutDashboard,
  },
  {
    title: "課表衝突處理",
    url: "/dashboard/admin/schedule-conflicts",
    icon: CalendarX2,
  },
  {
    title: "借用統計",
    url: "/dashboard/admin/room-analytics",
    icon: BarChart3,
  },
  {
    title: "報修系統管理",
    url: "/dashboard/admin/reports",
    icon: ClipboardList,
  },
  {
    title: "人員管理",
    url: "/dashboard/admin/users",
    icon: Users,
  },
  {
    title: "系統設定",
    url: "/dashboard/admin/settings",
    icon: Cog,
  },
  {
    title: "文件下載設定",
    url: "/dashboard/admin/downloads",
    icon: FileDown,
  },
];

// Items for users who are room approvers (non-admin)
const approverItems = [
  {
    title: "多階層審核任務",
    url: "/dashboard/admin/approver-review",
    icon: ShieldCheck,
  },
];

export function AppSidebar() {
  const { user } = useUser();
  const [isAdmin, setIsAdmin] = useState(false);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [isApprover, setIsApprover] = useState(false);
  const [myConflictCount, setMyConflictCount] = useState(0);
  const [mounted, setMounted] = useState(false);
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  // Close mobile sidebar sheet when navigating
  const handleMobileNavClick = () => {
    setOpenMobile(false);
  };

  // 確保客戶端 hydration 完成後才渲染 Radix UI 組件，避免 ID 不匹配
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const checkAdmin = async () => {
      if (!user) {
        setIsAdmin(false);
        setIsApprover(false);
        setMyConflictCount(0);
        return;
      }

      const [profileResult, approverResult, conflictCount] = await Promise.all([
        supabase.from("profiles").select("role, full_name").eq("id", user.id).single(),
        supabase
          .from("room_approvers")
          .select("id")
          .eq("user_id", user.id)
          .limit(1),
        countMyOpenScheduleConflicts().catch(() => 0),
      ]);

      if (isCancelled) return;

      setIsAdmin(profileResult.data?.role === "admin");
      setDisplayName(profileResult.data?.full_name?.trim() || null);
      setIsApprover(!!approverResult.data && approverResult.data.length > 0);
      setMyConflictCount(conflictCount);
    };

    checkAdmin();

    return () => {
      isCancelled = true;
    };
  }, [user, supabase]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  const handleSignIn = () => {
    router.push("/login");
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-4 py-2 group-data-[collapsible=icon]:px-0">
          <div className="flex aspect-square size-8 items-center justify-center rounded-lg text-sidebar-primary-foreground">
            <Image
              src="/logo.png"
              alt="Logo"
              width={32}
              height={32}
              className="object-contain"
            />
          </div>
          <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate font-semibold">竹師教育學院</span>
            <span className="truncate text-xs">空間借用與修繕系統</span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>空間借用</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {items
                .filter((item) => {
                  if (item.title === "我的預約" && !user) return false;
                  return true;
                })
                .flatMap((item) =>
                  item.title === "我的預約" && myConflictCount > 0
                    ? [
                        item,
                        {
                          title: `課表衝突待處理（${myConflictCount}）`,
                          url: "/dashboard/my-conflicts",
                          icon: CalendarX2,
                          highlight: true,
                        },
                      ]
                    : [item],
                )
                .map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === item.url}
                      className={
                        item.highlight
                          ? "text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:text-red-300 dark:hover:bg-red-950/50"
                          : ""
                      }
                    >
                      <a href={item.url} onClick={handleMobileNavClick}>
                        <item.icon
                          className={
                            item.highlight
                              ? "text-red-600 dark:text-red-400"
                              : ""
                          }
                        />
                        <span>{item.title}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>報修系統</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {reportItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={pathname === item.url}>
                    <a href={item.url} onClick={handleMobileNavClick}>
                      <item.icon />
                      <span>{item.title}</span>
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {isAdmin && (
          <SidebarGroup>
            <SidebarGroupLabel>管理員功能</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {adminItems.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild isActive={pathname === item.url}>
                      <a href={item.url} onClick={handleMobileNavClick}>
                        <item.icon />
                        <span>{item.title}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {isApprover && (
          <SidebarGroup>
            <SidebarGroupLabel>審核管理</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {approverItems.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild isActive={pathname === item.url}>
                      <a href={item.url} onClick={handleMobileNavClick}>
                        <item.icon />
                        <span>{item.title}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            {mounted ? (
              user ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                    >
                      <Avatar className="h-8 w-8 rounded-lg">
                        <AvatarFallback className="rounded-lg">
                          CN
                        </AvatarFallback>
                      </Avatar>
                      <div className="grid flex-1 text-left text-sm leading-tight">
                        <span className="truncate font-semibold">
                          {displayName || user?.email?.split("@")[0] || "User"}
                        </span>
                        <span className="truncate text-xs">
                          {user?.email || ""}
                        </span>
                      </div>
                      <User className="ml-auto size-4" />
                    </SidebarMenuButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
                    side="bottom"
                    align="end"
                    sideOffset={4}
                  >
                    <DropdownMenuItem
                      className="p-0 font-normal focus:bg-transparent"
                      onClick={() => router.push("/dashboard/profile")}
                    >
                      <div className="flex w-full cursor-pointer items-center gap-2 px-1 py-1.5 text-left text-sm">
                        <Avatar className="h-8 w-8 rounded-lg">
                          <AvatarFallback className="rounded-lg">
                            CN
                          </AvatarFallback>
                        </Avatar>
                        <div className="grid flex-1 text-left text-sm leading-tight">
                          <span className="truncate font-semibold">
                            {displayName || user?.email?.split("@")[0] || "User"}
                          </span>
                          <span className="truncate text-xs">
                            {user?.email || ""}
                          </span>
                        </div>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={handleSignOut}>
                      <LogOut className="mr-2 size-4" />
                      登出
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <SidebarMenuButton size="lg" onClick={handleSignIn}>
                  <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                    <LogIn className="size-4" />
                  </div>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">訪客</span>
                    <span className="truncate text-xs">點此登入</span>
                  </div>
                </SidebarMenuButton>
              )
            ) : (
              <SidebarMenuButton size="lg" className="cursor-default">
                <Skeleton className="h-8 w-8 rounded-lg" />
                <div className="grid flex-1 gap-1">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-32" />
                </div>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
