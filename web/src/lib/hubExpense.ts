import { supabase } from './supabase'

export const expensePath = '/app/hub-registers/expense'
export const expensePermission = 'hk.expense.view'
const bucket = 'hk-expense-vouchers'
const extensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
}

export type ReviewLevel = 'manager' | 'zonal'
export type Category = {
  code: string; en: string; bn: string; note: string; active: boolean
  review_level: ReviewLevel; manager_limit: number | null; allowed: boolean
}
export type Expense = {
  id: string; work_date: string; code: string; category_en: string; category_bn: string
  amount: number; purpose: string; major: boolean; author_name: string; own: boolean; decidable: boolean
  review_level: ReviewLevel; status: 'pending' | 'approved' | 'returned'; vouchers: string[]; review_note: string | null
}
export type Rule = { code: string; subject_type: 'role' | 'person'; subject: string; effect: 'grant' | 'deny' }
export type Settings = { roles: { code: string }[]; people: { id: string; name: string }[]; rules: Rule[] }
export type ExpenseBook = {
  open: boolean; control: boolean; review: boolean; categories: Category[]; entries: Expense[]
  days: { work_date: string; entries: number; pending: number; returned: number; approved_amount: number }[]
  queue: { work_date: string; pending: number }[]; settings: Settings | null
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data as T
}

export const expenseBook = (hub: string, day: string) => rpc<ExpenseBook>('hk_expense_book', { p_hub: hub, p_day: day })

export const submitExpense = (hub: string, day: string, code: string, amount: number, purpose: string,
  vouchers: string[], major: boolean, entry: string | null) => rpc<string>('hk_expense_submit', {
  p_hub: hub, p_day: day, p_code: code, p_amount: amount, p_purpose: purpose, p_vouchers: vouchers, p_major: major, p_entry: entry,
})

export const decideExpense = (hub: string, id: string, decision: 'approved' | 'returned', note: string) =>
  rpc<void>('hk_expense_decide', { p_hub: hub, p_entry: id, p_decision: decision, p_note: note })

export const saveExpenseCategory = (hub: string, category: Omit<Category, 'allowed' | 'code'>, code: string | null) =>
  rpc<string>('hk_expense_set_category', { p_hub: hub, p_code: code, p_en: category.en, p_bn: category.bn,
    p_note: category.note, p_active: category.active, p_review: category.review_level, p_limit: category.manager_limit })

export const saveExpenseRule = (hub: string, code: string, type: Rule['subject_type'], subject: string, effect: Rule['effect'] | null) =>
  rpc<void>('hk_expense_set_rule', { p_hub: hub, p_code: code, p_type: type, p_subject: subject, p_effect: effect })

export const validExpenseFile = (file: File) => Boolean(extensions[file.type]) && file.size > 0 && file.size <= 10 * 1024 * 1024

export async function uploadExpenseVoucher(hub: string, user: string, file: File) {
  if (!validExpenseFile(file)) throw new Error('JPG, PNG, WebP বা PDF দিন। প্রতি ফাইল সর্বোচ্চ ১০ MB।')
  const path = [hub, user, crypto.randomUUID() + '.' + extensions[file.type]].join('/')
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw error
  return path
}

export async function getExpenseVoucher(path: string) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60)
  if (error) throw error
  return data.signedUrl
}

export function expenseError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}
