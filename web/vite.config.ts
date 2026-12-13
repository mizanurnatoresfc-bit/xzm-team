import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Every build gets an id; the app compares its own id with /version.json to offer "আপডেট করুন".
const BUILD_ID = (process.env.GITHUB_SHA ?? '').slice(0, 10) || `local-${Date.now().toString(36)}`
const versionFile = (): Plugin => ({
  name: 'xzm-version-file',
  generateBundle(_options, bundle) {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, at: new Date().toISOString() }) })
    // every file of the app, so the service worker (public/sw.js) can keep them all for use with no internet
    this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify({ build: BUILD_ID, files: Object.keys(bundle).filter(f => f.startsWith('assets/')).map(f => `/${f}`).sort() }) })
  },
})

// Says in the build log which database this build talks to (the address is public). A branch preview must say the staging project:
// Cloudflare's non-production build gets VITE_SUPABASE_URL as a build variable, which wins over .env.production.
const databaseLine = (): Plugin => ({
  name: 'xzm-database-line',
  configResolved(config) {
    if (config.command !== 'build') return
    let host = '(not set)'
    try { host = new URL(String(config.env.VITE_SUPABASE_URL ?? '')).host } catch { /* not set */ }
    console.log(`[xzm] this build talks to the database at ${host}`)
  },
})

// #383: the OCR engine is served by this site, not by a CDN. Its worker, WASM core (with and without SIMD) and the Bangla + English
// models are copied from the pinned npm packages into /ocr/<versions>/ — outside /assets, so the service worker does not fetch
// 12 MB onto every phone; only a phone that reads a card or a slip downloads the ~8 MB it needs, once.
const need = createRequire(import.meta.url)
const pkgDir = (name: string) => dirname(need.resolve(`${name}/package.json`))
const pkgVersion = (name: string) => JSON.parse(readFileSync(join(pkgDir(name), 'package.json'), 'utf8')).version as string
const OCR_DIR = `/ocr/${pkgVersion('tesseract.js')}-${pkgVersion('tesseract.js-core')}-${pkgVersion('@tesseract.js-data/ben')}`
const OCR_FILES: Record<string, [string, string, string]> = {
  'worker.min.js': ['tesseract.js', 'dist/worker.min.js', 'text/javascript'],
  'tesseract-core-simd-lstm.wasm.js': ['tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js', 'text/javascript'],
  'tesseract-core-lstm.wasm.js': ['tesseract.js-core', 'tesseract-core-lstm.wasm.js', 'text/javascript'],
  'ben.traineddata.gz': ['@tesseract.js-data/ben', '4.0.0_best_int/ben.traineddata.gz', 'application/gzip'],
  'eng.traineddata.gz': ['@tesseract.js-data/eng', '4.0.0_best_int/eng.traineddata.gz', 'application/gzip'],
}
const ocrFile = (name: string) => readFileSync(join(pkgDir(OCR_FILES[name][0]), OCR_FILES[name][1]))
const ocrEngine = (): Plugin => ({
  name: 'xzm-ocr-engine',
  generateBundle() {
    for (const name of Object.keys(OCR_FILES)) this.emitFile({ type: 'asset', fileName: `${OCR_DIR.slice(1)}/${name}`, source: ocrFile(name) })
  },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const name = (req.url ?? '').split('?')[0].startsWith(`${OCR_DIR}/`) ? (req.url ?? '').split('?')[0].slice(OCR_DIR.length + 1) : ''
      if (!OCR_FILES[name]) return next()
      res.setHeader('Content-Type', OCR_FILES[name][2]); res.end(ocrFile(name))
    })
  },
})

export default defineConfig({
  plugins: [react(), versionFile(), databaseLine(), ocrEngine()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID), __OCR_DIR__: JSON.stringify(OCR_DIR) },
  server: { host: '0.0.0.0' },
  build: {
    // Libraries change rarely: keep them in their own files so phones keep them cached between updates.
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
})
