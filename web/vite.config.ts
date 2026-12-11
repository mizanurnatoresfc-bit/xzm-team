import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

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

export default defineConfig({
  plugins: [react(), versionFile(), databaseLine()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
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
