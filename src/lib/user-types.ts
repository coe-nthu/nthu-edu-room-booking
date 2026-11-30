/**
 * 身分別顯示名稱。助理與行政同仁實際上不同，但在本系統權限相同（老師 2026-11-30）。
 * 學生已停止開放註冊，既有學生帳號保留。
 */
export const USER_TYPE_LABELS: Record<string, string> = {
  teacher: "教師",
  staff: "職員",
  assistant: "助理",
  student: "學生",
};
