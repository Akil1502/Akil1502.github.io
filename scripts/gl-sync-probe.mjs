// Lists WebGL calls that force the CPU to wait for the GPU (getParameter, getError, getProgramParameter, readPixels…)
// (plus linkProgram: a program first built after the reveal) made after the loader is gone, with call counts and the first JS stack for each — the usual source of one-off
// hitches in an otherwise smooth scene.
// Usage: node scripts/gl-sync-probe.mjs [pageId] [baseUrl] [--secs=12] [--mobile]
import { chromium } from 'playwright'

const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const args = process.argv.slice(2)
const id = args.find((a) => ROUTES[a]) || 'home'
const base = (args.find((a) => /^https?:/.test(a)) || 'http://127.0.0.1:5180').replace(/\/$/, '')
const secs = parseFloat((args.find((a) => a.startsWith('--secs=')) || '--secs=12').split('=')[1])
const mobile = args.includes('--mobile')

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 960, height: 600 }, isMobile: mobile, hasTouch: mobile })
const page = await ctx.newPage()
await page.addInitScript(() => {
  const SYNC = ['getParameter', 'getError', 'getProgramParameter', 'getShaderParameter', 'getProgramInfoLog', 'getShaderInfoLog', 'readPixels', 'finish', 'getBufferSubData', 'clientWaitSync', 'checkFramebufferStatus', 'getUniformLocation', 'getActiveUniform', 'getActiveAttrib', 'getAttribLocation', 'getUniform', 'getSyncParameter', 'getQueryParameter', 'getContextAttributes', 'isContextLost', 'getExtension', 'getSupportedExtensions', 'linkProgram']
  window.__glsync = {}
  window.__glsyncOn = false
  for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
    for (const name of SYNC) {
      const orig = proto[name]
      if (!orig) continue
      proto[name] = function (...a) {
        if (window.__glsyncOn) {
          const key = name + (name === 'getParameter' ? `(0x${Number(a[0]).toString(16)})` : '')
          const rec = (window.__glsync[key] ||= { n: 0, stack: '' })
          rec.n++
          if (!rec.stack) rec.stack = (new Error().stack || '').split('\n').slice(2, 9).map((l) => l.trim().replace(/\?v=\w+/, '').replace(/http:\/\/[^/]+/, '')).join('\n      ')
        }
        return orig.apply(this, a)
      }
    }
  }
  new MutationObserver(() => {
    const ld = document.querySelector('.ld')
    if (ld) window.__ldSeen = true
    if (window.__ldSeen && !ld) window.__glsyncOn = true
  }).observe(document, { childList: true, subtree: true })
})
await page.goto(base + ROUTES[id] + '?tier=high', { waitUntil: 'domcontentloaded', timeout: 120000 })
await page.waitForSelector('.ld', { state: 'attached', timeout: 20000 }).catch(() => {})
await page.waitForSelector('.ld', { state: 'detached', timeout: 90000 })
await page.waitForTimeout(secs * 1000)
const out = await page.evaluate(() => window.__glsync)
const rows = Object.entries(out).sort((a, b) => b[1].n - a[1].n)
console.log(`${id}: ${rows.length} kinds of sync GL calls after the loader (${secs}s)`)
for (const [k, v] of rows) console.log(`  ${k} ×${v.n}\n      ${v.stack}`)
await browser.close()
