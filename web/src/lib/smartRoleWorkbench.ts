// Stable action catalogue. Configuration is presentation only; it cannot grant access.
import type { MenuLayout } from './menuLayout'
export type WorkbenchView = 'hub' | 'zone'
export type WorkbenchAction = { to: string; menuKey?: string; keepActionLabel?: boolean; icon: string; bn: string; en: string }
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
  return filterActions(WORKBENCH[view], layout, allowed, validIcon)
}

/** Staff shortcuts use actual assignment signals already loaded by StaffPanel, never a guessed designation. */
export function staffWorkbenchActions(assignment: { vehicle: boolean; sorting: boolean }, layout: MenuLayout, allowed: (to: string) => boolean, validIcon: (name: unknown) => name is string): WorkbenchAction[] {
  const actions: WorkbenchAction[] = [
    { to: '/app/attendance', icon: 'cal', bn: 'আমার হাজিরা', en: 'My attendance' },
    { to: '/app/accounts/mine', icon: 'wallet', bn: 'আমার হিসাব', en: 'My accounts' },
    { to: '/app/accounts/mine?bill=1', menuKey: '/app/accounts/mine', keepActionLabel: true, icon: 'receipt', bn: 'বিল দিন', en: 'Submit bill' },
    { to: '/app/issues?tab=mine', menuKey: '/app/issues', icon: 'tasks', bn: 'আমার ইস্যু', en: 'My issues' },
    { to: '/app/notifications', icon: 'bell', bn: 'নোটিফিকেশন', en: 'Notifications' },
  ]
  if (assignment.vehicle || assignment.sorting) actions.unshift({ to: '/app/fleet/mine', icon: 'truck', bn: assignment.vehicle ? 'আমার গাড়ি' : 'আমার সর্টিং ডিউটি', en: assignment.vehicle ? 'My vehicle' : 'My sorting duty' })
  return filterActions(actions, layout, allowed, validIcon)
}

function filterActions(actions: readonly WorkbenchAction[], layout: MenuLayout, allowed: (to: string) => boolean, validIcon: (name: unknown) => name is string): WorkbenchAction[] {
  return actions.map((a, index) => ({ a, index, o: layout.items[a.menuKey ?? a.to] }))
    .filter(({ a, o }) => !o?.hide && allowed(a.to))
    .sort((x, y) => (x.o?.order ?? x.index) - (y.o?.order ?? y.index) || x.index - y.index)
    // A bill shares account visibility and ordering, but has its own label and icon.
    .map(({ a, o }) => a.keepActionLabel ? { ...a } : ({ ...a, bn: o?.bn || a.bn, en: o?.en || a.en, icon: validIcon(o?.icon) ? o.icon : a.icon }))
}

/** Four-tab presentation, no permission or route changes. My work uses the existing menu drawer. */
export function smartMobileSection(pathname: string, level: 0 | 1 | 2): 'home' | 'work' | 'notifications' | 'profile' {
  const p = pathname.replace(/\/+$/, '')
  if (p === '/app' || (level === 0 && p === '/app/staff')) return 'home'
  if (p === '/app/notifications' || p.startsWith('/app/notifications/')) return 'notifications'
  if (p === '/app/me' || p.startsWith('/app/me/')) return 'profile'
  return 'work'
}
