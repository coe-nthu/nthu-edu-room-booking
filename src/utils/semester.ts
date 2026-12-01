/**
 * Semester utility functions for booking restrictions
 *
 * All date logic uses the Taiwan calendar so the server (UTC on Vercel) and
 * the browser agree.
 */

import {
  addTaipeiMonths,
  isSameTaipeiDay,
  startOfTaipeiDay,
  toTaipeiDateString,
} from "@/lib/taipei-time"

export type SemesterSetting = {
  id: string
  semester_name: string
  start_date: string
  end_date: string
  is_next_semester_open: boolean
  created_at: string
  updated_at: string
}

/**
 * Check if two dates are on the same Taiwan calendar day (timezone-independent)
 */
export function isSameDay(date1: Date, date2: Date): boolean {
  return isSameTaipeiDay(date1, date2)
}

/**
 * Check if a date is within 4 months from today (Taiwan calendar)
 */
export function isDateWithin4Months(date: Date): boolean {
  return startOfTaipeiDay(date).getTime() <= getMaxBookableDate().getTime()
}

/**
 * Get the maximum bookable date (00:00 Taiwan time, 4 months from today)
 */
export function getMaxBookableDate(): Date {
  return addTaipeiMonths(new Date(), 4)
}

/**
 * Determine if a date falls within a semester's date range (Taiwan calendar,
 * both ends inclusive). start_date / end_date are "YYYY-MM-DD" strings.
 */
export function isDateInSemester(date: Date, semester: SemesterSetting): boolean {
  const target = toTaipeiDateString(date)
  return (
    target >= semester.start_date.slice(0, 10) &&
    target <= semester.end_date.slice(0, 10)
  )
}

/**
 * Get the current semester based on today's date
 * Returns null if not in any semester period
 */
export function getCurrentSemester(semesters: SemesterSetting[]): SemesterSetting | null {
  const today = new Date()
  
  for (const semester of semesters) {
    if (isDateInSemester(today, semester)) {
      return semester
    }
  }
  
  return null
}

/**
 * Get the next semester after the current one
 * If we're in 上學期, return 下學期 and vice versa
 */
export function getNextSemester(semesters: SemesterSetting[], currentSemester: SemesterSetting | null): SemesterSetting | null {
  if (!currentSemester) {
    // If no current semester, find the nearest upcoming one
    const today = toTaipeiDateString(new Date())

    let nearestSemester: SemesterSetting | null = null

    for (const semester of semesters) {
      const startDate = semester.start_date.slice(0, 10)
      if (
        startDate > today &&
        (!nearestSemester || startDate < nearestSemester.start_date.slice(0, 10))
      ) {
        nearestSemester = semester
      }
    }

    return nearestSemester
  }
  
  // Find the other semester
  return semesters.find(s => s.id !== currentSemester.id) || null
}

/**
 * Check if a date is in a locked period (next semester is not open for booking)
 * Returns true if the date should be locked, false if it's bookable
 */
export function isDateInLockedPeriod(
  date: Date, 
  semesters: SemesterSetting[],
  isAdmin: boolean = false
): boolean {
  // Admins can always book
  if (isAdmin) {
    return false
  }
  
  const currentSemester = getCurrentSemester(semesters)
  const nextSemester = getNextSemester(semesters, currentSemester)
  
  // If we found a next semester, check if the date falls within it
  if (nextSemester) {
    const isInNextSemester = isDateInSemester(date, nextSemester)
    
    // If date is in next semester and next semester is not open, it's locked
    if (isInNextSemester && !nextSemester.is_next_semester_open) {
      return true
    }
  }
  
  return false
}

/**
 * Get a message explaining why a date is locked
 */
export function getLockedPeriodMessage(
  date: Date,
  semesters: SemesterSetting[]
): string | null {
  const currentSemester = getCurrentSemester(semesters)
  const nextSemester = getNextSemester(semesters, currentSemester)
  
  if (nextSemester) {
    const isInNextSemester = isDateInSemester(date, nextSemester)
    
    if (isInNextSemester && !nextSemester.is_next_semester_open) {
      return '下學期課表尚未確認，暫不開放預約'
    }
  }
  
  return null
}

/**
 * Check all booking restrictions for a date
 * Returns an object with the restriction status and message
 */
export function checkDateRestrictions(
  date: Date,
  semesters: SemesterSetting[],
  isAdmin: boolean = false
): { isRestricted: boolean; message: string | null } {
  // Check 4-month limit for non-admins
  if (!isAdmin && !isDateWithin4Months(date)) {
    return {
      isRestricted: true,
      message: '一般使用者僅能借用未來 4 個月內的日期'
    }
  }
  
  // Check semester lock
  if (isDateInLockedPeriod(date, semesters, isAdmin)) {
    return {
      isRestricted: true,
      message: '下學期課表尚未確認，暫不開放預約'
    }
  }
  
  return {
    isRestricted: false,
    message: null
  }
}


/** 下學期課表確認前的借用屬「預登記」：日期落在尚未開始的學期內 */
export const PRE_REGISTRATION_NOTICE =
  '此日期屬於尚未開始的學期，該學期課表確認前，所有借用皆為「預登記」。' +
  '課表公布（含加退選調整）後，若與上課時段重疊，上課優先、借用須讓出；' +
  '系統會以 email 及登入提醒通知您，請於期限內到「我的課表衝突」自行改借其他空間或取消。'

export function isDateInUpcomingSemester(
  date: Date,
  semesters: SemesterSetting[],
  now: Date = new Date(),
): boolean {
  const today = toTaipeiDateString(now)
  return semesters.some(
    (semester) => semester.start_date.slice(0, 10) > today && isDateInSemester(date, semester),
  )
}
