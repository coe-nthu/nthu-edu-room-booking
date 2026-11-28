import { redirect } from "next/navigation"
import { getSafeRedirectPath } from "@/lib/safe-redirect"
import { ANNOUNCEMENT_PATH } from "@/lib/announcements"

interface HomePageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams
  const code = params.code

  // 如果 URL 中有 code 參數（來自 Supabase 確認郵件），重定向到 callback 路由
  if (code && typeof code === 'string') {
    const type = typeof params.type === 'string' ? params.type : 'signup'
    const next = getSafeRedirectPath(params.next)
    const query = new URLSearchParams({ code, type, next })
    redirect(`/auth/callback?${query.toString()}`)
  }

  // 所有人進入系統先看公告
  redirect(ANNOUNCEMENT_PATH)
}
