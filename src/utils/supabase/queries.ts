import { createClient } from '@/utils/supabase/server'
import { createServiceClient } from '@/utils/supabase/service'

export const ROOM_CARD_COLUMNS = `
  id,
  name,
  room_code,
  capacity,
  floor,
  room_type,
  image_url,
  image_urls,
  is_active,
  admin_only,
  admin_note,
  alert_message,
  access_methods,
  access_other
`

export const ROOM_DETAIL_COLUMNS = `
  id,
  name,
  room_code,
  capacity,
  unavailable_periods,
  equipment,
  floor,
  room_type,
  image_url,
  image_urls,
  is_active,
  allow_noon,
  admin_only,
  admin_note,
  alert_message,
  access_methods,
  access_other
`

export type Room = {
  id: string
  name: string
  room_code: string | null
  capacity: number | null
  unavailable_periods: {
    day: number
    start: string
    end: string
  }[] | null
  equipment: unknown[] | null
  floor: string | null
  room_type: string | null
  image_url: string | null
  image_urls: string[] | null
  is_active: boolean | null
  allow_noon: boolean | null
  admin_only: boolean | null
  admin_note?: string | null
  alert_message?: string | null
  access_methods?: string[] | null
  access_other?: string | null
}

 
export async function getRooms(includeInactive = false): Promise<Room[]> {
  const supabase = await createClient()
  let query = supabase
    .from('rooms')
    .select(ROOM_DETAIL_COLUMNS)
    .order('name')
  
  if (!includeInactive) {
    query = query.eq('is_active', true)
  }
  
  const { data, error } = await query
  
  if (error) {
    console.error('Error fetching rooms:', error)
    return []
  }
  
  return data as Room[]
}

export async function getRoomCards(includeInactive = false): Promise<Room[]> {
  const supabase = await createClient()
  let query = supabase
    .from('rooms')
    .select(ROOM_CARD_COLUMNS)
    .order('name')

  if (!includeInactive) {
    query = query.eq('is_active', true)
  }

  const { data, error } = await query

  if (error) {
    console.error('Error fetching room cards:', error)
    return []
  }

  return data as Room[]
}

export async function getRoomById(id: string): Promise<Room | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('rooms')
    .select(ROOM_DETAIL_COLUMNS)
    .eq('id', id)
    .single()
  
  if (error) {
    console.error('Error fetching room:', error)
    return null
  }
  
  return data as Room
}

export type Booking = {
  id: string
  room_id?: string
  room: {
    id?: string
    name: string
    room_code: string | null
    capacity: number | null
    floor: string | null
    room_type: string | null
  }
  start_time: string
  end_time: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'cancelled_by_user'
  purpose: string
  created_at: string
  user_name?: string // Optional, for admin view
}

export type MaintenanceRecord = {
  id: string
  created_at: string
  applicant_name: string
  unit: string
  location: string
  description: string
  status: 'pending' | 'processing' | 'completed' | 'rejected'
  admin_notes: string | null
  image_url: string | null
  is_hidden: boolean
}

// Public "報修紀錄" page. The raw table is not readable by visitors (it holds
// the reporter's email / phone), so read an explicit list of safe columns
// server-side with the service role.
export const PUBLIC_MAINTENANCE_COLUMNS =
  'id, created_at, applicant_name, unit, location, description, status, admin_notes, attachments, is_hidden'

export async function getMaintenanceRecords(): Promise<MaintenanceRecord[]> {
  const supabase = createServiceClient()

  const { data, error } = await supabase
    .from('maintenance_requests')
    .select(PUBLIC_MAINTENANCE_COLUMNS)
    .eq('is_hidden', false)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching maintenance records:', error)
    return []
  }

  return data as unknown as MaintenanceRecord[]
}

export async function getUserBookings(): Promise<Booking[]> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return []

  const { data, error } = await supabase
    .from('bookings')
    .select(`
      id,
      room_id,
      start_time,
      end_time,
      status,
      purpose,
      created_at,
      room:rooms (
        id,
        name,
        room_code,
        capacity,
        floor,
        room_type
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching bookings:', error)
    return []
  }

  return data as unknown as Booking[]
}

export type TimetableEvent = {
  id: string
  title: string
  start: Date
  end: Date
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'cancelled_by_user'
  resourceId?: string
  details?: string // For admin to see extra details
}
