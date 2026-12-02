// REF-01a — pure rules for the account invite / claim screens (no network; unit-tested in tests/accountInvite.test.mjs).
// The database decides everything again; these only give the person an early, clear answer.

/** 01XXXXXXXXX from "01X…", "+8801X…", "8801X…", spaces or dashes; null when it is not a Bangladeshi mobile.
 *  Same rule as private.invite_phone_key and public.login_resolve. Bangla digits are accepted. */
export function phoneKey(raw: string): string | null {
  const ascii = raw.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
  let d = ascii.replace(/\D/g, '')
  if (/^8801\d{9}$/.test(d)) d = d.slice(2)
  return /^01[3-9]\d{8}$/.test(d) ? d : null
}

/** A token is 48 lowercase hex characters (192 random bits). Accepts it pasted with spaces or in capitals. */
export function tokenKey(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, '')
  return /^[0-9a-f]{48}$/.test(t) ? t : null
}

/** The token from a claim link (…/account/claim?t=<token>) or from the bare token. */
export function tokenFromLink(raw: string): string | null {
  const m = raw.match(/[?&#]t=([0-9a-fA-F\s]{48,60})/)
  return tokenKey(m ? m[1] : raw)
}

export const claimLink = (origin: string, token: string) => `${origin}/account/claim?t=${token}`

/** At least 6 characters, at most 72 (same rule as admin-users and account-claim). */
export const passwordProblem = (pw: string, again: string): 'short' | 'long' | 'mismatch' | null =>
  pw.length < 6 ? 'short' : pw.length > 72 ? 'long' : pw !== again ? 'mismatch' : null

export const sixDigits = (raw: string) => raw.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/\D/g, '').slice(0, 6)

/** Error code from the account-claim function → [Bangla, English]. Unknown codes get the general answer. */
export function claimMessage(code: string, left?: number | null): [string, string] {
  switch (code) {
    case 'invalid': return ['লিংক বা মোবাইল নম্বর মেলেনি, অথবা লিংকের মেয়াদ শেষ/ব্যবহৃত। যিনি লিংক দিয়েছেন তাঁর কাছে নতুন লিংক চান।',
      'The link or mobile number does not match, or the link has expired or was used. Ask the person who sent it for a new link.']
    case 'taken': return ['এই কর্মীর বা এই মোবাইলের অ্যাকাউন্ট ইতিমধ্যে আছে। লগইন পাতায় যান অথবা ম্যানেজারকে জানান।',
      'An account for this employee or this mobile already exists. Go to sign in, or tell your manager.']
    case 'busy': return ['এই লিংক দিয়ে এখন অন্য একটি চেষ্টা চলছে। ৫ মিনিট পর আবার চেষ্টা করুন।', 'Another attempt with this link is in progress. Try again in 5 minutes.']
    case 'wait': return ['কোড একটু আগে পাঠানো হয়েছে। ১ মিনিট পর আবার চাইতে পারবেন।', 'A code was sent a moment ago. You can ask again after 1 minute.']
    case 'too_many': return ['এই লিংকে আর কোড পাঠানো যাবে না। নতুন লিংক চান।', 'No more codes can be sent for this link. Ask for a new link.']
    case 'rate_limited': return ['অল্প সময়ে অনেকবার চেষ্টা হয়েছে। ১০ মিনিট পর আবার চেষ্টা করুন।', 'Too many attempts. Try again in 10 minutes.']
    case 'code_wrong': return [`কোড বা জন্মতারিখ মেলেনি।${left != null ? ` আর ${left} বার চেষ্টা করা যাবে।` : ''}`,
      `The code or date of birth does not match.${left != null ? ` ${left} tries left.` : ''}`]
    case 'code_expired': return ['কোডের মেয়াদ শেষ। নতুন কোড চান।', 'The code has expired. Ask for a new code.']
    case 'locked': return ['পাঁচবার ভুল হওয়ায় লিংকটি বাতিল হয়েছে। নতুন লিংক চান।', 'Five wrong tries cancelled the link. Ask for a new link.']
    case 'weak_password': return ['পাসওয়ার্ড অন্তত ৬ অক্ষরের দিন।', 'Use a password of at least 6 characters.']
    case 'sms_not_configured': return ['SMS এখনো চালু হয়নি — অ্যাকাউন্ট তৈরি আপাতত বন্ধ। ম্যানেজারকে জানান।', 'SMS is not set up yet, so accounts cannot be created for now. Tell your manager.']
    case 'sms_failed': return ['SMS পাঠানো যায়নি। একটু পরে আবার চেষ্টা করুন।', 'The SMS could not be sent. Try again a little later.']
    case 'network': return ['সার্ভারে পৌঁছানো যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।', 'Could not reach the server. Check the internet and try again.']
    default: return ['কিছু একটা ঠিকমতো হয়নি। আবার চেষ্টা করুন।', 'Something went wrong. Please try again.']
  }
}

/** Database error (code / SQLSTATE) from the invite RPCs → [Bangla, English]. */
export function inviteMessage(code: string | undefined, message: string): [string, string] {
  switch (code) {
    case '42501': return /mobile on record|রেকর্ডে মোবাইল নেই/.test(message)
      ? ['কর্মীর রেকর্ডে মোবাইল নেই — আগে HR প্রোফাইলে মোবাইল যোগ করবে।', 'No mobile on the employee’s record — HR must add it to the profile first.']
      : ['এই আইডির কর্মীর জন্য invite তৈরির অনুমতি আপনার নেই (বা আইডি ভুল)।', 'You may not prepare an invite for this ID (or the ID is wrong).']
    case '22023': return /record/.test(message)
      ? ['মোবাইল নম্বরটি কর্মীর রেকর্ডের নম্বর হতে হবে।', 'The mobile must be the one on the employee’s record.']
      : ['সঠিক ১১ অঙ্কের মোবাইল নম্বর দিন (01XXXXXXXXX)।', 'Enter an 11-digit mobile (01XXXXXXXXX).']
    case '23505': return ['এই মোবাইল নম্বর অন্য কর্মী বা অন্য অ্যাকাউন্টের।', 'This mobile belongs to another employee or account.']
    case '55000': return /login|লগইন|অ্যাকাউন্ট/.test(message)
      ? ['এই কর্মীর অ্যাকাউন্ট ইতিমধ্যে আছে।', 'This employee already has an account.']
      : ['শুধু সক্রিয় কর্মীর জন্য, অথবা invite আগেই ব্যবহৃত/বাতিল।', 'Only for an active employee, or the invite was already used / cancelled.']
    case 'P0002': return ['invite পাওয়া যায়নি।', 'Invite not found.']
    default: return ['কিছু একটা ঠিকমতো হয়নি। আবার চেষ্টা করুন।', 'Something went wrong. Please try again.']
  }
}
