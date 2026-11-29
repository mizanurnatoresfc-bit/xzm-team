import { useAuth } from '../auth/AuthProvider'
import { useLoad } from '../pages/accounts/ui'
import { hr, type EmployeeCategory, type EmployeeManagementAccess } from './hr'

export function useEmployeeManagement() {
  const { session, viewAs } = useAuth()
  const userId = viewAs ? undefined : session?.user.id
  const access = useLoad(async () => ({ userId, contract: userId ? await hr.employeeManagementAccess() : null }), [userId])
  return { ...access, data: access.data?.userId === userId ? access.data?.contract ?? null : null }
}

export function employeePage(access: EmployeeManagementAccess | null, category: EmployeeCategory) {
  return Boolean(access && access.view !== 'staff' && access.pages[`${access.view}_${category}`])
}
