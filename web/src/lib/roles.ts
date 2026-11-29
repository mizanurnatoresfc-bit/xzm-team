// Roles and permissions ("who sees what"). Only the Super Admin can save; the database checks it.
import { supabase } from './supabase'
import { HrError } from './hr'

export type RoleRow = { id: string; code: string; name: string; name_bn: string | null; description: string | null
  is_system: boolean; is_super: boolean; status: string; archived_at: string | null
  permission_count: number; user_count: number; permissions: string[] }
export type Permission = { id?: string; code: string; module: string; resource: string; action: string; description: string | null }

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new HrError(error.message, error.code)
  return data as T
}

export const roles = {
  list: () => rpc<RoleRow[]>('role_admin_list'),
  permissions: async (): Promise<Permission[]> => {
    const { data, error } = await supabase.from('permissions').select('id, code, module, resource, action, description').order('code')
    if (error) throw new HrError(error.message, error.code)
    return (data ?? []) as Permission[]
  },
  save: (id: string | null, name: string, nameBn: string, description: string, permissions: string[]) =>
    rpc<string>('role_admin_save', { p_id: id, p_name: name, p_name_bn: nameBn, p_description: description, p_permissions: permissions }),
  archive: (id: string, reason: string) => rpc<void>('role_admin_archive', { p_id: id, p_reason: reason }),
  /** Switch a role off for a while (its holders lose what it gives) or back on. The database refuses this for the built-in roles. */
  setStatus: async (id: string, active: boolean): Promise<void> => {
    const { data, error } = await supabase.from('roles').update({ status: active ? 'active' : 'inactive' }).eq('id', id).select('id')
    if (error) throw new HrError(error.message, error.code)
    if (!data?.length) throw new HrError('Not authorised to change this role.', '42501')
  },
}

export const MODULE_LABEL: Record<string, [string, string]> = {
  org: ['প্রতিষ্ঠান ও জোন/হাব', 'Organisation, zones & hubs'],
  hr: ['স্টাফ / কর্মী ব্যবস্থাপনা', 'Employee Management'],
  da: ['দৈনিক হিসাব', 'Daily accounts'],
  ops: ['কুরিয়ার অপারেশন', 'Courier operations'],
  zonal: ['জোনাল ম্যানেজমেন্ট', 'Zonal management'],
  system: ['সিস্টেম ও ইউজার', 'System & users'],
  sorting: ['শটিং সেন্টার', 'Sorting center'],
  office: ['অফিস ম্যানেজমেন্ট', 'Office management'],
  vehicle: ['গাড়ি', 'Vehicles'],
  issue: ['ইস্যু ও হাব গ্রুপ', 'Issues & hub group'],
  nodi: ['নদী AI', 'Nodi AI'],
}
export const ACTION_LABEL: Record<string, [string, string]> = {
  view: ['দেখা', 'View'], create: ['তৈরি / জমা', 'Create'], edit: ['সম্পাদনা', 'Edit'], archive: ['আর্কাইভ', 'Archive'],
  delete: ['মুছে ফেলা', 'Delete'], approve: ['অনুমোদন', 'Approve'], reject: ['বাতিল', 'Reject'], export: ['এক্সপোর্ট', 'Export'],
  print: ['প্রিন্ট', 'Print'], share: ['শেয়ার', 'Share'], configure: ['সেটিংস', 'Configure'],
}
export const ACTIONS = ['view', 'create', 'edit', 'approve', 'reject', 'archive', 'export', 'print', 'configure', 'share', 'delete']
export const RESOURCE_LABEL: Record<string, string> = {
  'org.organization': 'কোম্পানির তথ্য', 'org.zone': 'জোন', 'org.hub': 'হাব', 'org.department': 'বিভাগ', 'org.position': 'পদবি',
  'hr.application': 'আইডি আবেদন', 'hr.attendance': 'হাজিরা, হাজিরা বই ও অনুপস্থিতির আবেদন', 'hr.compensation': 'বেতন / ভাতা', 'hr.document': 'কর্মীর ডকুমেন্ট',
  'hr.employee': 'কর্মী', 'hr.employee_sensitive': 'এনআইডি ও গোপন তথ্য', 'hr.import': 'কর্মী ইমপোর্ট (এক্সেল)', 'hr.leave': 'ছুটি',
  'hr.profile_field': 'প্রোফাইলের ঘর (কাস্টম)', 'hr.salary_sheet': 'বেতন শিট', 'hr.referral': 'রেফারেন্স',
  'da.correction': 'হিসাব সংশোধনে খোলা', 'da.report': 'হিসাবের রিপোর্ট', 'da.settings': 'হিসাব সেটিংস', 'da.sheet': 'দৈনিক হিসাব খাতা',
  'ops.assignment': 'হাব/জোন দায়িত্ব বণ্টন', 'ops.cash': 'হাবের নগদ টাকা', 'ops.delivery': 'ডেলিভারি', 'ops.expense': 'অপারেশন খরচ',
  'ops.handover': 'টাকা হস্তান্তর', 'ops.hub_handover': 'হাব থেকে টাকা গ্রহণ', 'ops.issue': 'পার্সেল সমস্যা', 'ops.merchant': 'মার্চেন্ট',
  'ops.merchant_payment': 'মার্চেন্ট পেমেন্ট', 'ops.parcel': 'পার্সেল', 'ops.pickup': 'পিকআপ অনুমোদন',
  'ops.pickup_as_hub_manager': 'পিকআপ জমা (হাব ম্যানেজার)', 'ops.pickup_as_pickup_manager': 'পিকআপ জমা (পিকআপ ম্যানেজার)',
  'ops.pickup_as_rider': 'নিজের পিকআপ জমা (রাইডার)', 'ops.pickup_verification': 'পিকআপ যাচাই', 'ops.reconciliation': 'দৈনিক নগদ মিলানো',
  'ops.report': 'অপারেশন রিপোর্ট', 'ops.rider_handover': 'রাইডার থেকে টাকা গ্রহণ',
  'system.list_view': 'তালিকার ভিউ বদলানো (টেবিল / কার্ড / তালিকা)', 'system.list_mark': 'তালিকায় সারি চিহ্নিত করা',
  'system.list_tools': 'তালিকার টুলবার দেখানো (ফিল্টার, ভিউ, চিহ্নিত, প্রিন্ট, Excel, PDF)',
  'system.admin_portal': 'অ্যাডমিন পোর্টাল', 'system.audit': 'অডিট লগ', 'system.role': 'রোল', 'system.settings': 'সিস্টেম সেটিংস',
  'system.user': 'ইউজার অ্যাকাউন্ট', 'system.user_role': 'ইউজারকে রোল দেওয়া',
  'zonal.claim': 'যাতায়াত বিল', 'zonal.dashboard': 'জোনাল ড্যাশবোর্ড', 'zonal.hub_metric': 'হাবের দৈনিক হিসাব', 'zonal.planning': 'জনবল পরিকল্পনা',
  'sorting.center': 'শটিং সেন্টার ও রুট', 'sorting.staff': 'শটিং স্টাফ', 'sorting.fuel': 'তেলের স্লিপ ও খরচ',
  'sorting.hub_charge': 'গাড়ি খরচ হাবের খাতায়', 'sorting.parcel': 'পার্সেল আদান-প্রদান', 'sorting.driver': 'ড্রাইভার রিপোর্ট', 'sorting.report': 'শটিং রিপোর্ট',
  'office.property': 'অফিস, রুম ও ডেস্ক', 'office.asset': 'অফিসের রিসোর্স',
  'hr.duty': 'কাজের দায়িত্ব', 'ops.route': 'রাইডার রুট', 'ops.route_setting': 'রুট সেটিং (জোনের রুট ম্যাপ ও নিয়ম)', 'ops.route_plan': 'আজকের পার্সেল পরিকল্পনা (কে কয়টা নেবেন)', 'ops.route_plan_own': 'পরিকল্পনায় নিজের পার্সেল (রাইডার)', 'ops.route_visit': 'রুটে চেক-ইন (রাইডারের স্টপে পৌঁছানো)',
  'ops.staff_daily': 'স্টাফের দৈনিক কাজের হিসাব (পিকআপ, রিটার্ন, ডেলিভারি)',
  'zonal.report': 'জোনাল রিপোর্ট', 'zonal.task': 'কাজ (টাস্ক)', 'zonal.visit': 'হাব ভিজিট',
  'da.import': 'আপডেট রিপোর্ট আপলোড', 'hr.attendance_gap': 'হাজিরার ফাঁকা দিন', 'hr.employee_profile': 'কর্মীর প্রোফাইল পূরণ',
  'hr.reference': 'রেফারেন্স তালিকার অনুমোদন', 'hr.request': 'কর্মী ব্যবস্থাপনা রিকুয়েস্ট', 'hr.transfer': 'হাব বদলি', 'hr.status': 'সক্রিয় / নিষ্ক্রিয় করা',
  'issue.group': 'হাব গ্রুপ', 'issue.issue': 'ইস্যু', 'nodi.assistant': 'নদী AI-র সাথে কথা', 'nodi.settings': 'নদী AI সেটিংস',
  'office.bill': 'ভাড়া, বিদ্যুৎ ও ওয়াইফাই বিল', 'office.notice': 'নষ্ট / লাগবে রিপোর্ট', 'office.secret': 'সিসি / রাউটার পাসওয়ার্ড',
  'org.region': 'রিজিওন', 'system.user_hub': 'নিজের হাবের লগইন', 'zonal.pulse': 'পপআপ প্রশ্ন',
  'vehicle.vehicle': 'গাড়ি', 'vehicle.holder': 'গাড়ি কার দায়িত্বে', 'vehicle.log': 'তেল ও গাড়ির খরচ', 'vehicle.khoraki': 'খোরাকি',
  'vehicle.report': 'হাব রিপোর্ট (ড্রাইভার)', 'vehicle.requisition': 'গাড়ি লাগবে', 'vehicle.document': 'গাড়ির কাগজপত্র', 'vehicle.settings': 'গাড়ির সেটিংস',
}
