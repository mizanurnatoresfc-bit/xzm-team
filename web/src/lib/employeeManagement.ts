import { useAuth } from '../auth/AuthProvider'
import { useLoad } from '../pages/accounts/ui'
import { hr, type EmployeeCategory, type EmployeeManagementAccess } from './hr'
import { cached } from './shellCache'

export function useEmployeeManagement() {
  const { session, viewAs } = useAuth()
  const userId = viewAs ? undefined : session?.user.id
  // Every page frame asks this (AppShell): one answer per person per minute while moving between pages (memory only: a full
  // page load asks again). A permission change forgets it (AuthProvider).
  const access = useLoad(async () => ({ userId, contract: userId ? await cached(`emp-access|${userId}`, 60_000, () => hr.employeeManagementAccess()) : null }), [userId])
  return { ...access, data: access.data?.userId === userId ? access.data?.contract ?? null : null }
}

export function employeePage(access: EmployeeManagementAccess | null, category: EmployeeCategory) {
  return Boolean(access && access.view !== 'staff' && access.pages[`${access.view}_${category}`])
}
