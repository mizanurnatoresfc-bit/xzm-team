import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import './LaunchWaiting.css'

const launchTime = Date.parse('2026-12-03T19:00:00+06:00')
const launchSite = ['xzmteam.com', 'www.xzmteam.com'].includes(window.location.hostname)
const remainingSeconds = () => Math.max(0, Math.ceil((launchTime - Date.now()) / 1000))
const digits = new Intl.NumberFormat('bn-BD', { minimumIntegerDigits: 2, useGrouping: false })

export function useLaunchCountdown() {
  const enabled = launchSite || import.meta.env.VITE_PREVIEW_LAUNCH_COUNTDOWN === '1'
  const [seconds, setSeconds] = useState(() => enabled ? remainingSeconds() : 0)
  const running = seconds > 0
  useEffect(() => {
    if (!running) return
    const interval = window.setInterval(() => setSeconds(remainingSeconds()), 250)
    return () => window.clearInterval(interval)
  }, [running])
  return seconds
}

type LaunchAction = { to: string; title: string; detail: string }

export const launchActions: LaunchAction[] = [
  { to: '/app/me/complete', title: 'নিজের প্রোফাইল ১০০% করুন', detail: 'বাকি তথ্য ও প্রয়োজনীয় নথি জমা দিন।' },
  { to: '/app/workforce/given', title: 'আমার লোক', detail: 'যাঁকে রেফারেন্সে এনেছেন, তাঁর তথ্য দিন।' },
  { to: '/app/workforce/hand', title: 'আমার হাতে লোক আছে', detail: 'নতুন প্রার্থীর নাম, ফোন নম্বর ও পদবি দিন।' },
  { to: '/app/users?bulk=1', title: 'সহকর্মীর লগইন খুলতে সাহায্য করুন', detail: 'যাঁদের লগইন বাকি, তাঁদের আইডি সেটআপ করুন।' },
]

export function LaunchWaiting({ user, seconds, actions }: { user: User; seconds: number; actions: LaunchAction[] }) {
  const userId = user.id
  const [identity, setIdentity] = useState<{ name?: string; position?: string }>({})

  useEffect(() => {
    const request = new AbortController()
    const load = async () => {
      const [employee, profile] = await Promise.all([
        supabase.from('employees').select('full_name,full_name_bn,positions(name,name_bn)')
          .eq('profile_id', userId).is('archived_at', null).abortSignal(request.signal).maybeSingle(),
        supabase.from('profiles').select('full_name')
          .eq('id', userId).abortSignal(request.signal).maybeSingle(),
      ])
      if (request.signal.aborted) return
      const post = employee.data?.positions
      const position = Array.isArray(post) ? post[0] : post
      setIdentity({
        name: employee.data?.full_name_bn || employee.data?.full_name || profile.data?.full_name,
        position: position?.name_bn || position?.name,
      })
    }
    void load().catch(() => undefined)
    return () => request.abort()
  }, [userId])

  const name = identity.name || (typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '')
  const countdown = [
    { label: 'ঘণ্টা', value: Math.floor(seconds / 3600) },
    { label: 'মিনিট', value: Math.floor(seconds / 60) % 60 },
    { label: 'সেকেন্ড', value: seconds % 60 },
  ]

  return <main className="launch-waiting" lang="bn">
    <div className="launch-fireworks" aria-hidden="true">
      <i /><i /><i /><i />
    </div>
    <section className="launch-waiting__card" aria-labelledby="launch-title">
      <img src="/logo-192.png" width="56" height="56" alt="XZM TEAM" />
      <h1 id="launch-title">আগামীকাল সন্ধ্যা ৭টায় দেখা হবে!</h1>
      <p>সবার জন্য প্রস্তুত XZM TEAM। নতুন প্যানেল খুলবে ৩ ডিসেম্বর সন্ধ্যা ৭টায়, বাংলাদেশ সময়।</p>
      {(name || identity.position) && <div className="launch-waiting__identity">
        {name && <strong>{name}</strong>}
        {identity.position && <span>{identity.position}</span>}
      </div>}
      <div className="launch-waiting__clock" role="timer" aria-label="চালু হতে বাকি সময়">
        {countdown.map(({ label, value }) => <div key={label}>
          <strong>{digits.format(value)}</strong><span>{label}</span>
        </div>)}
      </div>
      <nav className="launch-waiting__actions" aria-label="উদ্বোধনের প্রস্তুতি">
        <h2>সাইটের কাজ চলছে</h2>
        {actions.map(({ to, title, detail }) => <Link key={to} to={to}>
          <strong>{title}</strong><span>{detail}</span>
        </Link>)}
      </nav>
    </section>
  </main>
}
