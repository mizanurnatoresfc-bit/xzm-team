// EM-358 Phase 2 — card and photo pictures, checked and tidied on this phone before they are kept or read.
// Everything here runs on the device: no picture, pixel or recognized text is sent anywhere by this file.
//   measure()       brightness, contrast, sharpness (variance of the Laplacian) and glare of a grey picture
//   qualityIssues() what a person should be told: blurry, dark, too bright / glare, low contrast, too small
//   cardBox()       where the card is in the picture (edge density), only when sure; otherwise null and nothing is cut
//   passportRect()  a 35 × 45 mm (7 : 9) head-and-shoulders crop, around a detected face where the browser finds one
//   prepareCard / preparePhoto / forOcr   the canvas side (browser only)
// The thresholds are deliberately mild: a warning never blocks the form, it only asks for a retake.

export type Gray = { w: number; h: number; px: Uint8ClampedArray }
export type Rect = { x: number; y: number; w: number; h: number }
export type Quality = { width: number; height: number; brightness: number; contrast: number; sharpness: number; glare: number }
export type Issue = 'blurry' | 'dark' | 'bright' | 'glare' | 'low_contrast' | 'small'
export type PaperKind = 'card' | 'photo'

/** Luminance (BT.601) of RGBA pixels. */
export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const px = new Uint8ClampedArray(w * h)
  for (let i = 0, j = 0; i < px.length; i++, j += 4) px[i] = (rgba[j] * 299 + rgba[j + 1] * 587 + rgba[j + 2] * 114) / 1000
  return { w, h, px }
}

/** Brightness and contrast are 0–255; sharpness is the variance of the 4-neighbour Laplacian; glare is the share of burnt-out pixels. */
export function measure(g: Gray): Quality {
  const { w, h, px } = g
  let sum = 0, sq = 0, burnt = 0
  for (let i = 0; i < px.length; i++) { const v = px[i]; sum += v; sq += v * v; if (v >= 250) burnt++ }
  const n = px.length || 1, mean = sum / n
  let ls = 0, lq = 0, m = 0
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    const lap = px[i - 1] + px[i + 1] + px[i - w] + px[i + w] - 4 * px[i]
    ls += lap; lq += lap * lap; m++
  }
  const lm = m ? ls / m : 0
  return { width: w, height: h, brightness: mean, contrast: Math.sqrt(Math.max(0, sq / n - mean * mean)), sharpness: m ? lq / m - lm * lm : 0, glare: burnt / n }
}

/** Measured on the picture scaled to about 800 px on the long side (see prepare*), so the numbers mean the same on every phone. */
export const LIMITS = { sharp: { card: 120, photo: 40 }, dark: 55, bright: 225, glare: 0.12, contrast: 28, minSide: { card: 600, photo: 300 } } as const

export function qualityIssues(q: Quality, kind: PaperKind, original?: { width: number; height: number }): Issue[] {
  const out: Issue[] = []
  const side = Math.min(original?.width ?? q.width, original?.height ?? q.height)
  if (side < LIMITS.minSide[kind]) out.push('small')
  if (q.brightness < LIMITS.dark) out.push('dark')
  else if (q.brightness > LIMITS.bright) out.push('bright')
  if (q.glare > LIMITS.glare && !out.includes('bright')) out.push('glare')
  if (q.contrast < LIMITS.contrast) out.push('low_contrast')
  // a dark or flat picture has few edges anyway: only call it blurry when the light is fine
  else if (q.sharpness < LIMITS.sharp[kind] && !out.includes('dark')) out.push('blurry')
  return out
}

export const ISSUE_TEXT: Record<Issue, readonly [string, string]> = {
  blurry: ['ছবি ঝাপসা — ফোন স্থির রেখে, কার্ডে ফোকাস করে আবার তুলুন', 'Blurry — hold the phone still, focus on the card and retake'],
  dark: ['ছবি অন্ধকার — আলোতে নিয়ে আবার তুলুন', 'Too dark — move to the light and retake'],
  bright: ['ছবি বেশি উজ্জ্বল — সরাসরি আলো এড়িয়ে আবার তুলুন', 'Too bright — avoid direct light and retake'],
  glare: ['কার্ডে আলোর ঝলক — একটু কাত করে আবার তুলুন', 'Glare on the card — tilt it slightly and retake'],
  low_contrast: ['লেখা স্পষ্ট নয় — গাঢ় রঙের কিছুর উপর রেখে আবার তুলুন', 'Text is faint — put it on a dark surface and retake'],
  small: ['ছবি খুব ছোট — কাছে গিয়ে আবার তুলুন', 'Too small — move closer and retake'],
}

const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))]

/** The card's box, from where the strong edges are (text, photo, border). Null unless the box looks like a card:
 *  it covers 20–96 % of the picture and its sides are about 85.6 : 54 (either way round). Nothing is cut on a guess. */
export function cardBox(g: Gray): (Rect & { turned: boolean }) | null {
  const { w, h, px } = g
  if (w < 40 || h < 40) return null
  const xs: number[] = [], ys: number[] = []
  const step = Math.max(1, Math.round(Math.max(w, h) / 400))
  for (let y = 1; y < h - 1; y += step) for (let x = 1; x < w - 1; x += step) {
    const i = y * w + x
    if (Math.abs(px[i + 1] - px[i - 1]) + Math.abs(px[i + w] - px[i - w]) > 60) { xs.push(x); ys.push(y) }
  }
  if (xs.length < 50) return null
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b)
  const x0 = pct(xs, 0.01), x1 = pct(xs, 0.99), y0 = pct(ys, 0.01), y1 = pct(ys, 0.99)
  const padX = (x1 - x0) * 0.04, padY = (y1 - y0) * 0.04
  const r = { x: Math.max(0, Math.round(x0 - padX)), y: Math.max(0, Math.round(y0 - padY)) } as Rect
  r.w = Math.min(w, Math.round(x1 + padX)) - r.x; r.h = Math.min(h, Math.round(y1 + padY)) - r.y
  const share = (r.w * r.h) / (w * h), ratio = r.w / r.h
  const turned = ratio < 1
  const card = turned ? 1 / ratio : ratio
  if (share < 0.2 || share > 0.96 || card < 1.3 || card > 1.95) return null
  return { ...r, turned }
}

/** 35 × 45 mm. Around a face when one is known (face about half the height, eyes a little above the middle), otherwise the
 *  top-centre of the picture, where a phone photo of a person keeps the head. Always inside the picture. */
export const PASSPORT = { ratio: 7 / 9, w: 420, h: 540 } as const
export function passportRect(w: number, h: number, face?: Rect | null): Rect {
  let cw: number, ch: number, cx: number, cy: number
  if (face && face.w > 0 && face.h > 0) {
    ch = Math.min(h, face.h * 2.1); cw = ch * PASSPORT.ratio
    if (cw > w) { cw = w; ch = cw / PASSPORT.ratio }
    cx = face.x + face.w / 2; cy = face.y + face.h * 0.62
  } else {
    cw = Math.min(w, h * PASSPORT.ratio); ch = cw / PASSPORT.ratio
    cx = w / 2; cy = Math.min(h / 2, ch / 2 + h * 0.04)
  }
  const x = Math.round(Math.min(Math.max(0, cx - cw / 2), w - cw)), y = Math.round(Math.min(Math.max(0, cy - ch / 2), h - ch))
  return { x, y, w: Math.round(cw), h: Math.round(ch) }
}

/** Grey levels stretched so the 2nd–98th percentile fill 0–255: faint card text reads better. Returns a new picture. */
export function stretch(g: Gray): Gray {
  const hist = new Array<number>(256).fill(0)
  for (const v of g.px) hist[v]++
  const n = g.px.length, at = (p: number) => { let c = 0; for (let i = 0; i < 256; i++) { c += hist[i]; if (c >= p * n) return i } return 255 }
  const lo = at(0.02), hi = at(0.98)
  if (hi - lo < 10) return { ...g, px: new Uint8ClampedArray(g.px) }
  const k = 255 / (hi - lo), px = new Uint8ClampedArray(n)
  for (let i = 0; i < n; i++) px[i] = (g.px[i] - lo) * k
  return { ...g, px }
}

/** The JPEG quality to try next, so a file lands under `limit` bytes without going below 0.5 (faces and text stay readable). */
export function nextQuality(q: number, size: number, limit: number): number | null {
  if (size <= limit || q <= 0.5) return null
  return Math.max(0.5, Math.round((q - (size > limit * 1.6 ? 0.15 : 0.07)) * 100) / 100)
}

// ------------------------------------------------------------------ browser side ------------------------------------------------------------------

export type Prepared = { file: File; preview: string; issues: Issue[]; quality: Quality; cropped: boolean; turned: number }

function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }
const blobOf = (c: HTMLCanvasElement, q: number) => new Promise<Blob | null>(res => c.toBlob(res, 'image/jpeg', q))

async function jpeg(c: HTMLCanvasElement, name: string, limit: number): Promise<File> {
  let q = 0.88, blob = await blobOf(c, q)
  for (let next = blob ? nextQuality(q, blob.size, limit) : null; blob && next !== null; next = blob ? nextQuality(q, blob.size, limit) : null) {
    q = next; blob = await blobOf(c, q)
  }
  if (!blob) throw new Error('ছবি তৈরি করা গেল না')
  return new File([blob], name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}

/** The picture the right way up (the browser applies the camera's EXIF turn), then turned a further 90° × `turns`. */
async function draw(file: File, turns = 0, maxSide = 2000): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions)
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
  const t = ((turns % 4) + 4) % 4, c = t % 2 ? canvas(h, w) : canvas(w, h), x = c.getContext('2d')!
  x.translate(c.width / 2, c.height / 2); x.rotate((t * Math.PI) / 2); x.drawImage(bmp, -w / 2, -h / 2, w, h)
  bmp.close?.()
  return c
}

function grayOf(c: HTMLCanvasElement, maxSide = 800): Gray {
  const k = Math.min(1, maxSide / Math.max(c.width, c.height)), s = canvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k)))
  const x = s.getContext('2d', { willReadFrequently: true })!
  x.drawImage(c, 0, 0, s.width, s.height)
  return toGray(x.getImageData(0, 0, s.width, s.height).data, s.width, s.height)
}

function cut(c: HTMLCanvasElement, r: Rect, w = r.w, h = r.h): HTMLCanvasElement {
  const o = canvas(w, h); o.getContext('2d')!.drawImage(c, r.x, r.y, r.w, r.h, 0, 0, w, h); return o
}

/** A NID or birth certificate picture: right way up, cut to the card when sure, landscape, ≤ 1600 px and ≤ 600 KB. */
export async function prepareCard(file: File, turns = 0, crop = true): Promise<Prepared> {
  let c = await draw(file, turns)
  const original = { width: c.width, height: c.height }
  let g = grayOf(c), cropped = false, turned = turns
  const box = crop ? cardBox(g) : null
  if (box) {
    const k = c.width / g.w
    c = cut(c, { x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k }); cropped = true
    // a card photographed standing up: lay it down so the text runs left to right (the person can still turn it again)
    if (box.turned) { c = await draw(new File([(await blobOf(c, 0.95))!], 'card.jpg', { type: 'image/jpeg' }), 1, 1600); turned += 1 }
    g = grayOf(c)
  }
  if (Math.max(c.width, c.height) > 1600) { const k = 1600 / Math.max(c.width, c.height); c = cut(c, { x: 0, y: 0, w: c.width, h: c.height }, Math.round(c.width * k), Math.round(c.height * k)) }
  const quality = measure(g)
  const out = await jpeg(c, file.name, 600_000)
  return { file: out, preview: URL.createObjectURL(out), issues: qualityIssues(quality, 'card', original), quality, cropped, turned }
}

type FaceDetectorLike = { detect: (src: ImageBitmapSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>> }
async function face(c: HTMLCanvasElement): Promise<Rect | null> {
  const Ctor = (window as unknown as { FaceDetector?: new (o?: { maxDetectedFaces?: number; fastMode?: boolean }) => FaceDetectorLike }).FaceDetector
  if (!Ctor) return null
  try {
    const faces = await new Ctor({ maxDetectedFaces: 1, fastMode: true }).detect(c)
    const b = faces[0]?.boundingBox
    return b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null
  } catch { return null }
}

/** The employee photo: passport size (35 × 45 mm, 420 × 540 px), ≤ 150 KB. */
export async function preparePhoto(file: File, turns = 0): Promise<Prepared & { face: boolean }> {
  const c = await draw(file, turns, 1600)
  const original = { width: c.width, height: c.height }
  const f = await face(c)
  const r = passportRect(c.width, c.height, f)
  const out = cut(c, r, PASSPORT.w, PASSPORT.h)
  const quality = measure(grayOf(out))
  const small = await jpeg(out, file.name, 150_000)
  // the source must hold at least the passport crop at full size; a thumbnail scaled up is "small"
  const issues = qualityIssues(quality, 'photo', { width: Math.min(original.width, r.w * 1.6), height: Math.min(original.height, r.h * 1.6) })
  return { file: small, preview: URL.createObjectURL(small), issues, quality, cropped: true, turned: turns, face: !!f }
}

/** A copy made only for reading the text (grey, contrast stretched, about 1600 px wide); it is never kept or uploaded. */
export async function forOcr(file: File, turns = 0): Promise<File> {
  const c = await draw(file, turns, 1800)
  const k = c.width < 1200 ? 1600 / c.width : 1
  const s = canvas(Math.round(c.width * k), Math.round(c.height * k)), x = s.getContext('2d', { willReadFrequently: true })!
  x.drawImage(c, 0, 0, s.width, s.height)
  const img = x.getImageData(0, 0, s.width, s.height), g = stretch(toGray(img.data, s.width, s.height))
  for (let i = 0, j = 0; i < g.px.length; i++, j += 4) { img.data[j] = img.data[j + 1] = img.data[j + 2] = g.px[i] }
  x.putImageData(img, 0, 0)
  const blob = await blobOf(s, 0.92)
  return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.ocr.jpg', { type: 'image/jpeg' }) : file
}
