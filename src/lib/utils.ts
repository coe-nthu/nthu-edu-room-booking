import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { toTaipeiWallClock } from "@/lib/taipei-time"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Helper to format date in Taipei time (UTC+8) for server-side rendering
// This ensures that server-side formatting matches the user's local time (Taipei)
// regardless of the server's actual timezone (e.g. UTC on Vercel).
// Plain arithmetic (no Intl): some runtimes report midnight as hour "24" with
// hour12: false, which would push the date one day ahead.
export function toTaipeiTime(dateInput: Date | string): Date {
  return toTaipeiWallClock(dateInput)
}
