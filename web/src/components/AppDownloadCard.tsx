// The link always points at the public site, so a shared link works even when copied from inside the app.
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { apkInfo, type ApkInfo } from '../lib/update'
import { usePrefs } from '../lib/prefs'
import { Icon } from './Icon'

export const SITE = 'https://xzmteam.com'
export const APK_URL = `${SITE}/download/XZM-TEAM.apk`

type CapBrowser = { open: (o: { url: string }) => Promise<void> }
const browser = () => (window as unknown as { Capacitor?: { Plugins?: { Browser?: CapBrowser } } }).Capacitor?.Plugins?.Browser

/** Open outside the app (Android: Chrome, which downloads the APK / opens WhatsApp). */
async function openOut(url: string) {
  const b = browser()
  if (b) { try { await b.open({ url }); return } catch { /* fall through */ } }
  window.open(url, '_blank', 'noopener')
}

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* older WebView */ }
  try {
    const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0'
    document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok
  } catch { return false }
}

export function AppDownloadCard() {
  const { pathname } = useLocation()
  return /^\/app\/?$/.test(pathname) ? <DownloadFooter /> : null
}

const actionStyle = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  minWidth: 36, minHeight: 40, padding: 0, border: 0, borderRadius: 8,
  background: 'transparent', color: 'inherit', cursor: 'pointer',
} as const

function DownloadFooter() {
  const { L } = usePrefs()
  const [apk, setApk] = useState<ApkInfo | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { let on = true; void apkInfo().then(a => { if (on) setApk(a) }); return () => { on = false } }, [])
  useEffect(() => { if (!msg) return; const t = window.setTimeout(() => setMsg(null), 3000); return () => window.clearTimeout(t) }, [msg])

  const text = L(`XZM TEAM অ্যান্ড্রয়েড অ্যাপ ডাউনলোড করুন: ${APK_URL}\nওয়েবসাইট: ${SITE}`, `Download the XZM TEAM Android app: ${APK_URL}\nWebsite: ${SITE}`)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function share() {
    if (canShare) { try { await navigator.share({ title: 'XZM TEAM', text, url: APK_URL }); return } catch (e) { if ((e as Error)?.name === 'AbortError') return } }
    setMsg(await copy(text) ? L('লিংক কপি হয়েছে', 'Link copied') : APK_URL)
  }
  async function copyLink() { setMsg(await copy(APK_URL) ? L('লিংক কপি হয়েছে', 'Link copied') : APK_URL) }

  return <footer className="no-print" aria-label={L('অ্যান্ড্রয়েড অ্যাপ', 'Android app')}
    style={{ marginTop: 12, paddingBlock: 4, borderTop: '1px solid #82978c40', fontSize: 12 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 6 }}>
      <img src="/logo.svg" width={22} height={22} alt="" />
      <strong>XZM TEAM</strong>
      {apk?.version && <span>v{String(apk.version).replace(/^v/i, '')}</span>}
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <button type="button" aria-label={L('APK ডাউনলোড', 'Download APK')} title="Download APK"
          style={{ ...actionStyle, gap: 4, paddingInline: 9, background: '#147747', color: 'white', fontSize: 12 }}
          onClick={() => void openOut(APK_URL)}><Icon name="upload" size={16} className="ic-down" />APK</button>
        <button type="button" style={actionStyle} title="WhatsApp" aria-label="WhatsApp" onClick={() => void openOut(`https://wa.me/?text=${encodeURIComponent(text)}`)}><Icon name="wa" size={18} /></button>
        <button type="button" style={actionStyle} title={L('শেয়ার', 'Share')} aria-label={L('শেয়ার', 'Share')} onClick={() => void share()}><Icon name="swap" size={18} /></button>
        <button type="button" style={actionStyle} title={L('লিংক কপি', 'Copy link')} aria-label={L('লিংক কপি', 'Copy link')} onClick={() => void copyLink()}><Icon name="doc" size={18} /></button>
      </div>
    </div>
    {msg && <p style={{ textAlign: 'center', overflowWrap: 'anywhere' }} role="status">{msg}</p>}
  </footer>
}
