"use server"

import { createServiceClient } from '@/utils/supabase/service'
import { getAuthContext } from '@/lib/server/auth'
import { canAccessRoom } from '@/lib/rooms'
import { z } from 'zod'

const uuid = z.string().uuid()
import { TimetableEvent } from '@/utils/supabase/queries'

type BookingRow = {
  id: string
  user_id: string
  start_time: string
  end_time: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'cancelled_by_user'
  purpose: string | null
  profiles: {
    full_name: string | null
    username: string | null
  } | null
}

export async function getRoomBookings(roomId: string, excludeBookingId?: string): Promise<TimetableEvent[]> {
  if (!uuid.safeParse(roomId).success) return []
  if (excludeBookingId !== undefined && !uuid.safeParse(excludeBookingId).success) return []

  const auth = await getAuthContext()
  const user = auth?.user ?? null
  const isAdmin = auth?.isAdmin ?? false
  // Booker names are only for approved members (anyone can sign up).
  const canSeeNames = auth?.isApproved ?? false

  // bookings / profiles are not publicly readable any more (RLS), so the
  // timetable is assembled here with the service role and only the fields
  // each audience is allowed to see are returned below.
  const supabase = createServiceClient()

  // Same room visibility as the rest of the site: inactive / admin-only rooms
  // are hidden from non-admins.
  const { data: room } = await supabase
    .from('rooms')
    .select('is_active, admin_only')
    .eq('id', roomId)
    .maybeSingle()
  if (!room || !canAccessRoom(room, isAdmin)) return []

  // Query bookings for the specific room
  // Filter out cancelled bookings
  let query = supabase
    .from('bookings')
    .select(`
      id,
      user_id,
      start_time,
      end_time,
      status,
      purpose,
      profiles:user_id (
        full_name,
        username
      )
    `)
    .eq('room_id', roomId)
    .in('status', ['pending', 'approved']) 
    .gte('end_time', new Date().toISOString())

  // Exclude a specific booking if provided (useful when editing)
  if (excludeBookingId) {
    query = query.neq('id', excludeBookingId)
  }

  const { data, error } = await query
    
  if (error || !data) {
    if (error) {
      console.error('Error fetching room bookings:', error)
    }
    return []
  }

  // Same visibility as before: everyone sees approved slots; pending requests
  // are visible to admins and to their own applicant only.
  const bookings = (data as unknown as BookingRow[]).filter(
    (booking) =>
      isAdmin ||
      booking.status === 'approved' ||
      (user !== null && booking.user_id === user.id),
  )

  return bookings.map((booking) => {
    let title = ''
    let details = ''

    if (isAdmin) {
      const userName = booking.profiles?.full_name || booking.profiles?.username || '未知使用者'
      title = `${userName} - ${booking.purpose}`
      details = `借用人: ${userName}\n事由: ${booking.purpose}\n狀態: ${booking.status === 'approved' ? '已核准' : '待審核'}`
    } else {
      // For regular users
      if (booking.status === 'approved') {
        if (canSeeNames) {
          const userName = booking.profiles?.full_name || booking.profiles?.username || '未知使用者'
          title = `${userName} 預約`
        } else {
          title = '已預約'
        }
      } else if (booking.status === 'pending') {
        title = '審核中'
      }
    }

    return {
      id: booking.id,
      title,
      start: new Date(booking.start_time),
      end: new Date(booking.end_time),
      status: booking.status,
      details: isAdmin ? details : undefined
    }
  })
}

