// Long settings pages on a phone: every `section.panel` that has an <h2> folds down to its heading; tapping the heading
// opens it. A search box on top finds the section by any word in it (labels and what is typed in its boxes), and one
// button opens or closes everything. A wide screen is left exactly as it was.
//
// The pages wrapped here are built from many separate cards, so the folding is added from outside: the wrapper marks
// the sections it finds (and any that appear later) with data attributes and CSS does the hiding. Nothing is unmounted,
// so half-typed values in a folded section stay where they are.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePrefs } from '../lib/prefs'
import { Icon } from './Icon'

const PHONE = '(max-width:700px)'

export function FoldPanels({ children }: { children: ReactNode }) {
  const { L } = usePrefs()
  const box = useRef<HTMLDivElement>(null)
  const [phone, setPhone] = useState(() => typeof matchMedia === 'function' && matchMedia(PHONE).matches)
  const [q, setQ] = useState('')
  const [stat, setStat] = useState({ all: 0, open: 0, hits: 0 })

  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const m = matchMedia(PHONE), f = () => setPhone(m.matches)
    m.addEventListener('change', f); return () => m.removeEventListener('change', f)
  }, [])

  useEffect(() => {
    const root = box.current; if (!root) return
    const sections = () => [...root.querySelectorAll<HTMLElement>('section.panel')]
    const headOf = (sec: HTMLElement) => { const h = sec.querySelector<HTMLElement>('h2'); return h && h.closest('section.panel') === sec ? h : null }
    if (!phone) {
      // back on a wide screen: take every mark off again
      for (const sec of sections()) { delete sec.dataset.fold; delete sec.dataset.foldMiss
        sec.querySelectorAll<HTMLElement>('[data-fold-head]').forEach(e => delete e.dataset.foldHead)
        sec.querySelectorAll<HTMLElement>('[data-fold-btn]').forEach(h => { delete h.dataset.foldBtn; h.removeAttribute('role'); h.removeAttribute('tabindex'); h.removeAttribute('aria-expanded') }) }
      return
    }
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const textOf = (sec: HTMLElement) => (sec.textContent + ' ' + [...sec.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]):not([type=radio]),textarea')].map(i => i.value).join(' ')).toLowerCase()
    // a link to one section (…#role-pages): that section opens, once, when it has been drawn
    const find = () => { try { return location.hash.length > 1 ? root.querySelector(location.hash) : null } catch { return null /* a hash that is not a selector */ } }
    let went = false
    const dress = () => {
      let all = 0, open = 0, hits = 0
      const wanted = went ? null : find()
      if (wanted) { went = true; setTimeout(() => wanted.scrollIntoView({ block: 'start' }), 60) }
      for (const sec of sections()) {
        const h = headOf(sec); if (!h) continue
        all++
        if (wanted && (sec === wanted || sec.contains(wanted))) sec.dataset.fold = 'open'; else if (!sec.dataset.fold) sec.dataset.fold = 'closed'
        let top: HTMLElement = h; while (top.parentElement && top.parentElement !== sec) top = top.parentElement
        top.dataset.foldHead = ''
        h.dataset.foldBtn = ''; h.setAttribute('role', 'button'); h.tabIndex = 0
        const miss = words.length > 0 && !words.every(w => textOf(sec).includes(w))
        if (miss) sec.dataset.foldMiss = ''; else { delete sec.dataset.foldMiss; hits++ }
        const shown = sec.dataset.fold === 'open' || words.length > 0
        h.setAttribute('aria-expanded', String(shown)); if (sec.dataset.fold === 'open') open++
      }
      setStat(s => s.all === all && s.open === open && s.hits === hits ? s : { all, open, hits })
    }
    dress()
    const mo = new MutationObserver(dress); mo.observe(root, { childList: true, subtree: true })
    const flip = (h: HTMLElement) => { const sec = h.closest<HTMLElement>('section.panel'); if (!sec || words.length) return
      sec.dataset.fold = sec.dataset.fold === 'open' ? 'closed' : 'open'; dress() }
    const click = (e: MouseEvent) => { const h = (e.target as Element | null)?.closest<HTMLElement>('[data-fold-btn]'); if (h && root.contains(h)) flip(h) }
    const key = (e: KeyboardEvent) => { const h = e.target as HTMLElement | null
      if (h?.dataset?.foldBtn !== undefined && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flip(h) } }
    // the same page, another section's link
    const hash = () => { went = false; dress() }
    root.addEventListener('click', click); root.addEventListener('keydown', key); window.addEventListener('hashchange', hash)
    return () => { mo.disconnect(); root.removeEventListener('click', click); root.removeEventListener('keydown', key); window.removeEventListener('hashchange', hash) }
  }, [phone, q])

  const setAll = (to: 'open' | 'closed') => {
    box.current?.querySelectorAll<HTMLElement>('section.panel[data-fold]').forEach(sec => { sec.dataset.fold = to
      sec.querySelector('[data-fold-btn]')?.setAttribute('aria-expanded', String(to === 'open')) })
    setStat(s => ({ ...s, open: to === 'open' ? s.all : 0 }))
  }
  const searching = q.trim().length > 0
  return <>
    {phone && stat.all > 1 && <div className="fold-bar no-print">
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={L('এই পাতায় খুঁজুন…', 'Search this page…')} aria-label={L('এই পাতায় খুঁজুন', 'Search this page')} />
      {!searching && <button type="button" className="secondary sm" onClick={() => setAll(stat.open === stat.all ? 'closed' : 'open')}>
        <Icon name="chev" size={14} />{stat.open === stat.all ? L('সব বন্ধ', 'Close all') : L('সব খুলুন', 'Open all')}</button>}
    </div>}
    {phone && searching && stat.hits === 0 && <p className="muted" role="status">{L('এই নামে কিছু পাওয়া যায়নি।', 'Nothing matches.')}</p>}
    <div ref={box} className="fold-panels" data-searching={phone && searching ? '' : undefined}>{children}</div>
  </>
}
