// Stable action catalogue. Configuration is presentation only; it cannot grant access.
import type { MenuLayout } from './menuLayout'
export type WorkbenchView = 'hub' | 'zone'
export type WorkbenchAction = { to: string; menuKey?: string; icon: string; bn: string; en: string }
export const WORKBENCH: Record<WorkbenchView, readonly WorkbenchAction[]> = {
  hub: [
    { to: '/app/attendance?view=hub', menuKey: '/app/attendance', icon: 'cal', bn: 'হাজিরা', en: 'Attendance' },
    { to: '/app/hub-registers', icon: 'form', bn: 'হাব খাতা', en: 'Hub registers' },
    { to: '/app/staff/list', icon: 'users', bn: 'আমার টিম', en: 'My team' },
    { to: '/app/accounts/daily', icon: 'wallet', bn: 'দৈনিক হিসাব', en: 'Daily accounts' },
  ],
  zone: [
    { to: '/app/zonal/hub-ops', icon: 'hub', bn: 'হাব অপারেশন', en: 'Hub operations' },
    { to: '/app/zonal/requests', icon: 'form', bn: 'অপেক্ষমাণ আবেদন', en: 'Pending requests' },
    { to: '/app/staff/list', icon: 'users', bn: 'কর্মী ব্যবস্থাপনা', en: 'Employee management' },
    { to: '/app/data-entry/live', icon: 'chart', bn: 'ডাটা এন্ট্রি', en: 'Data entry' },
    { to: '/app/hub-registers', icon: 'form', bn: 'হাব খাতা', en: 'Hub registers' },
    { to: '/app/accounts/daily', icon: 'wallet', bn: 'হিসাব', en: 'Accounts' },
  ],
}
export function workbenchActions(view: WorkbenchView, layout: MenuLayout, allowed: (to: string) => boolean, validIcon: (name: unknown) => name is string): WorkbenchAction[] {
  return WORKBENCH[view].map((a, index) => ({ a, index, o: layout.items[a.menuKey ?? a.to] }))
    .filter(({ a, o }) => !o?.hide && allowed(a.to))
    .sort((x, y) => (x.o?.order ?? x.index) - (y.o?.order ?? y.index) || x.index - y.index)
    .map(({ a, o }) => ({ ...a, bn: o?.bn || a.bn, en: o?.en || a.en, icon: validIcon(o?.icon) ? o.icon : a.icon }))
}
