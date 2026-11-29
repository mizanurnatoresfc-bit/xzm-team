// Bottom of every dashboard (footer-style compact card): app icon, name, version, one green "Download APK" button,
// and small WhatsApp / Share / Copy-link actions.
// The link always points at the public site, so a shared link works even when copied from inside the app.
import { useEffect, useState } from 'react'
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

  return <section className="apk-card no-print" aria-label={L('অ্যান্ড্রয়েড অ্যাপ (APK)', 'Android app (APK)')}>
    <div className="apk-body">
      <div className="apk-id">
        <img className="apk-icon" src="/logo.svg" width={52} height={52} alt="" />
        <div className="apk-meta">
          <b className="apk-name">XZM TEAM</b>
          <span className="apk-sub">{apk?.version ? <span className="apk-ver">v{String(apk.version).replace(/^v/i, '')}</span> : null}Android APK</span>
        </div>
      </div>
      <div className="apk-actions">
        <button type="button" className="apk-main" onClick={() => void openOut(APK_URL)}><Icon name="upload" size={20} className="ic-down" />Download APK</button>
        <div className="apk-tools">
          <button type="button" className="apk-sec" title="WhatsApp" aria-label="WhatsApp" onClick={() => void openOut(`https://wa.me/?text=${encodeURIComponent(text)}`)}><Icon name="wa" size={18} /><span className="apk-lbl">WhatsApp</span></button>
          <button type="button" className="apk-sec" title={L('শেয়ার', 'Share')} aria-label={L('শেয়ার', 'Share')} onClick={() => void share()}><Icon name="swap" size={18} /><span className="apk-lbl">{L('শেয়ার', 'Share')}</span></button>
          <button type="button" className="apk-sec" title={L('লিংক কপি', 'Copy link')} aria-label={L('লিংক কপি', 'Copy link')} onClick={() => void copyLink()}><Icon name="doc" size={18} /><span className="apk-lbl">{L('লিংক কপি', 'Copy link')}</span></button>
        </div>
      </div>
    </div>
    {msg && <p className="apk-toast" role="status">{msg}</p>}
  </section>
}
