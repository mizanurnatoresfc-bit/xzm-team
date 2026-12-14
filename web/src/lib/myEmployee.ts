// "Which employee record is mine" is asked by several parts of one page (the menu, the profile photo, the request forms).
// One question per page view: callers that overlap share it and the answer is reused for a minute (memory only, so a full
// page load always asks again). Keyed by the signed-in person; a failed call is not kept.
import { supabase } from './supabase'
import { cached } from './shellCache'

export async function myEmployeeId(): Promise<string | null> {
  const { data: auth } = await supabase.auth.getSession()   // read from memory, no network
  const ask = async () => {
    const { data, error } = await supabase.rpc('my_employee_id')
    if (error) throw error
    return (data as string | null) ?? null
  }
  const user = auth.session?.user.id
  return user ? cached(`my-emp|${user}`, 60_000, ask) : ask()
}
