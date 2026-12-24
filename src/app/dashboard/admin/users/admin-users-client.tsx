"use client"

import { useState } from "react"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  getUsers,
  approveUser,
  deleteUser,
  toggleAdminRole,
  setMaintenanceNotify,
  type AdminUser
} from "@/app/actions/admin-users"
import { Loader2, Trash2, Shield, ShieldOff, CheckCircle, Search, Mail, Phone, Building, User as UserIcon, Calendar } from "lucide-react"
import { format } from "date-fns"
import { toTaipeiWallClock } from "@/lib/taipei-time"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { USER_TYPE_LABELS } from "@/lib/user-types"


export function AdminUsersClient({ initialUsers }: { initialUsers: AdminUser[] }) {
  const [users, setUsers] = useState<AdminUser[]>(initialUsers)
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState("")
  const [roleTarget, setRoleTarget] = useState<AdminUser | null>(null)

  const loadUsers = async () => {
    try {
      const data = await getUsers()
      setUsers(data)
    } catch {
      toast.error("載入使用者失敗")
    } finally {
      setIsLoading(false)
    }
  }

  // We do not fetch automatically on mount anymore, because we get data from server
  // unless we want to poll changes. For now we just use `initialUsers`.

  const filteredUsers = users.filter((user) => {
    const keyword = searchTerm.trim().toLowerCase()
    if (!keyword) return true

    const email = user.email?.toLowerCase() ?? ""
    const fullName = user.full_name?.toLowerCase() ?? ""
    const phone = user.phone?.toLowerCase() ?? ""
    const department = user.department_name?.toLowerCase() ?? ""

    return (
      email.includes(keyword) ||
      fullName.includes(keyword) ||
      phone.includes(keyword) ||
      department.includes(keyword)
    )
  })

  const handleApprove = async (userId: string, email: string) => {
    setActionLoading(userId)
    try {
      await approveUser(userId, email)
      toast.success(`已核准使用者 ${email}`)
      await loadUsers()
    } catch {
      toast.error("核准失敗")
    } finally {
      setActionLoading(null)
    }
  }

  const handleDelete = async (userId: string) => {
    setActionLoading(userId)
    try {
      await deleteUser(userId)
      toast.success("使用者已刪除")
      await loadUsers()
    } catch {
      toast.error("刪除失敗（不能刪除自己的帳號）")
    } finally {
      setActionLoading(null)
    }
  }

  const handleToggleAdmin = async (userId: string, currentRole: string) => {
    setActionLoading(userId)
    try {
      await toggleAdminRole(userId, currentRole)
      toast.success("權限已更新")
      await loadUsers()
    } catch {
      toast.error("更新失敗（不能變更自己的管理員權限）")
    } finally {
      setActionLoading(null)
    }
  }

  const handleToggleNotify = async (user: AdminUser, enabled: boolean) => {
    setActionLoading(user.id)
    try {
      await setMaintenanceNotify(user.id, enabled)
      toast.success(`${user.full_name || user.email} 的收件通知已${enabled ? "開啟" : "關閉"}`)
      await loadUsers()
    } catch {
      toast.error("更新失敗")
    } finally {
      setActionLoading(null)
    }
  }

  const notifyCount = users.filter((user) => user.is_approved && user.notify_maintenance).length

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="space-y-6 p-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">人員管理</h1>
          <div className="mt-1 text-sm text-muted-foreground">
            共 {users.length} 位使用者
            {searchTerm.trim() &&
              `，符合搜尋條件的有 ${filteredUsers.length} 位`}
          </div>
          {notifyCount > 0 ? (
            <div className="text-sm text-muted-foreground">
              收件通知已開啟 {notifyCount} 位，有新報修時會寄 email 給這些人員
            </div>
          ) : (
            <div className="text-sm font-medium text-red-600">
              目前沒有人開啟收件通知，有新報修時不會寄信給任何處理人員
            </div>
          )}
        </div>
        <div className="w-full max-w-xs">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="搜尋姓名、Email、電話或所屬單位..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8"
            />
          </div>
        </div>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>姓名</TableHead>
              <TableHead>所屬單位</TableHead>
              <TableHead>職稱</TableHead>
              <TableHead>註冊時間</TableHead>
              <TableHead>狀態</TableHead>
              <TableHead>權限</TableHead>
              <TableHead>收件通知</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredUsers.map((user) => (
              <TableRow
                key={user.id}
                className="cursor-pointer hover:bg-muted/50"
                onClick={() => setSelectedUser(user)}
              >
                <TableCell className="font-medium">
                  {user.full_name || (
                    <span className="text-muted-foreground">未填寫</span>
                  )}
                </TableCell>
                <TableCell>
                  {user.department_name || (
                    <span className="text-muted-foreground">未設定</span>
                  )}
                </TableCell>
                <TableCell>
                  {user.user_type ? (
                    <div className="flex flex-col gap-1 items-start">
                      <Badge variant="outline">
                        {USER_TYPE_LABELS[user.user_type] ?? user.user_type}
                      </Badge>
                      {user.user_type === 'student' && user.supervisor_name && (
                        <span className="text-xs text-muted-foreground">
                          {user.supervisor_name}老師
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">未設定</span>
                  )}
                </TableCell>
                <TableCell>{format(toTaipeiWallClock(user.created_at), 'yyyy/MM/dd HH:mm')}</TableCell>
                <TableCell>
                  {user.is_approved ? (
                    <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">
                      已核准
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="bg-yellow-50 text-yellow-700 border-yellow-200">
                      待審核
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  {user.role === 'admin' ? (
                    <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100">
                      管理員
                    </Badge>
                  ) : (
                    <Badge variant="outline">
                      一般用戶
                    </Badge>
                  )}
                </TableCell>
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <Switch
                    checked={user.notify_maintenance}
                    onCheckedChange={(checked) => handleToggleNotify(user, checked)}
                    disabled={actionLoading === user.id || (!user.is_approved && !user.notify_maintenance)}
                    aria-label={`${user.full_name || user.email} 收件通知`}
                    title={user.is_approved ? "有新報修時寄 email 通知" : "帳號核准後才能開啟"}
                  />
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                    {!user.is_approved && (
                      <Button
                        size="sm"
                        className="bg-green-600 hover:bg-green-700"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleApprove(user.id, user.email)
                        }}
                        disabled={actionLoading === user.id}
                      >
                        {actionLoading === user.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <CheckCircle className="mr-1 h-4 w-4" />
                            核准
                          </>
                        )}
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRoleTarget(user)
                      }}
                      disabled={actionLoading === user.id}
                      title={user.role === 'admin' ? "移除管理員權限" : "設為管理員"}
                    >
                      {user.role === 'admin' ? (
                        <ShieldOff className="h-4 w-4" />
                      ) : (
                        <Shield className="h-4 w-4" />
                      )}
                    </Button>

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={actionLoading === user.id}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>確定要刪除此使用者？</AlertDialogTitle>
                          <AlertDialogDescription>
                            此操作無法復原，將會刪除該使用者的所有資料（包含預約紀錄）。
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel onClick={(e) => e.stopPropagation()}>取消</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDelete(user.id)
                            }}
                            className="bg-red-600 hover:bg-red-700"
                          >
                            刪除
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <AlertDialog open={!!roleTarget} onOpenChange={(open) => !open && setRoleTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {roleTarget?.role === 'admin' ? "確定要取消管理員權限？" : "確定要設為管理員？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {roleTarget?.full_name || "未填寫姓名"}（{roleTarget?.email}）
              {roleTarget?.role === 'admin'
                ? "將無法再使用管理功能。"
                : "將可以查看所有人的資料，並管理預約、空間與帳號。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (roleTarget) handleToggleAdmin(roleTarget.id, roleTarget.role)
                setRoleTarget(null)
              }}
            >
              確定
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!selectedUser} onOpenChange={(open) => !open && setSelectedUser(null)}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>使用者詳細資料</DialogTitle>
          </DialogHeader>
          {selectedUser && (
            <div className="space-y-6">
              <div className="grid gap-4 py-4">
                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <UserIcon className="h-4 w-4" />
                    姓名
                  </div>
                  <div className="col-span-4 sm:col-span-3 font-medium text-base">
                    {selectedUser.full_name || "未填寫"}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Mail className="h-4 w-4" />
                    Email
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.email}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Phone className="h-4 w-4" />
                    聯絡電話
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.phone || "未填寫"}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Building className="h-4 w-4" />
                    所屬單位
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.department_name || "未設定"}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <UserIcon className="h-4 w-4" />
                    職稱
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    <div className="flex flex-col gap-1">
                      <span>{selectedUser.user_type ? USER_TYPE_LABELS[selectedUser.user_type] ?? selectedUser.user_type : "未設定"}</span>
                      {selectedUser.user_type === 'student' && selectedUser.supervisor_name && (
                        <span className="text-sm text-muted-foreground">上司老師：{selectedUser.supervisor_name}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Calendar className="h-4 w-4" />
                    註冊時間
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {format(toTaipeiWallClock(selectedUser.created_at), 'yyyy/MM/dd HH:mm')}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <CheckCircle className="h-4 w-4" />
                    狀態
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.is_approved ? (
                      <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">
                        已核准
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="bg-yellow-50 text-yellow-700 border-yellow-200">
                        待審核
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Shield className="h-4 w-4" />
                    權限
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.role === 'admin' ? (
                      <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100">
                        管理員
                      </Badge>
                    ) : (
                      <Badge variant="outline">
                        一般用戶
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-4 items-center gap-4">
                  <div className="flex items-center gap-2 col-span-4 sm:col-span-1 text-sm font-medium text-muted-foreground">
                    <Mail className="h-4 w-4" />
                    收件通知
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    {selectedUser.notify_maintenance ? "開啟（有新報修時寄 email）" : "關閉"}
                  </div>
                </div>
              </div>

              <DialogFooter className="flex-col sm:flex-row gap-2">
                <div className="flex w-full justify-between gap-2">
                  <div className="flex gap-2">
                    {!selectedUser.is_approved && (
                      <Button
                        className="bg-green-600 hover:bg-green-700 flex-1 sm:flex-none"
                        onClick={() => {
                          handleApprove(selectedUser.id, selectedUser.email)
                          setSelectedUser(null)
                        }}
                        disabled={actionLoading === selectedUser.id}
                      >
                        <CheckCircle className="mr-1 h-4 w-4" />
                        核准
                      </Button>
                    )}

                    <Button
                      variant="outline"
                      className="flex-1 sm:flex-none"
                      onClick={() => {
                        setRoleTarget(selectedUser)
                        setSelectedUser(null)
                      }}
                      disabled={actionLoading === selectedUser.id}
                    >
                      {selectedUser.role === 'admin' ? (
                        <>
                          <ShieldOff className="mr-1 h-4 w-4" />
                          取消管理員
                        </>
                      ) : (
                        <>
                          <Shield className="mr-1 h-4 w-4" />
                          設為管理員
                        </>
                      )}
                    </Button>
                  </div>

                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="destructive"
                        disabled={actionLoading === selectedUser.id}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        刪除
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>確定要刪除此使用者？</AlertDialogTitle>
                        <AlertDialogDescription>
                          此操作無法復原，將會刪除該使用者的所有資料（包含預約紀錄）。
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            handleDelete(selectedUser.id)
                            setSelectedUser(null)
                          }}
                          className="bg-red-600 hover:bg-red-700"
                        >
                          刪除
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

