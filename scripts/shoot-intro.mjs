// Frame-by-frame capture of a page's arrival (what plays right after the loader / transition).
// Usage: node scripts/shoot-intro.mjs <pageId> [baseUrl] [--mobile] [--frames=16] [--every=400] [--from=home]
//   --from=<pageId>  load that page first and arrive through the real page transition (nav click)
// Saves shots/intro-<device>-<page>-<nn>.png and prints sim stats (fps) + console errors.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const args = process.argv.slice(2)
const id = args[0] || 'about'
const base = (args.find((a) => /^https?:/.test(a)) || 'http://127.0.0.1:5180').replace(/\/$/, '')
const mobile = args.includes('--mobile')
const opt = (k, d) => {
  const a = args.find((x) => x.startsWith(`--${k}=`))
  return a ? a.split('=')[1] : d
}
const FRAMES = parseInt(opt('frames', '16'), 10)
const EVERY = parseInt(opt('every', '400'), 10)
const from = opt('from', '')
const device = mobile ? 'mobile' : 'desktop'
mkdirSync('shots', { recursive: true })

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({
  viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: mobile,
  hasTouch: mobile,
})
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GL Driver'))) errors.push(`[${m.type()}] ${m.text().slice(0, 300)}`)
})
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))

await page.goto(base + ROUTES[from || id] + '?tier=high', { waitUntil: 'domcontentloaded', timeout: 120000 })
await page.waitForSelector('.ld', { state: 'attached', timeout: 20000 }).catch(() => {})
await page.waitForSelector('.ld', { state: 'detached', timeout: 60000 }).catch(() => errors.push('loader never finished'))
if (from) {
  await page.waitForTimeout(2500)
  await page.evaluate((to) => document.querySelector(`[data-hero-link="${to}"]`)?.click(), id)
}
const t0 = Date.now()
for (let n = 0; n < FRAMES; n++) {
  await page.screenshot({ path: `shots/intro-${device}-${id}-${String(n).padStart(2, '0')}.png`, timeout: 180000 })
  const wait = EVERY - ((Date.now() - t0) % EVERY)
  await page.waitForTimeout(Math.max(30, wait))
}
console.log(`${device} ${id}: ${FRAMES} frames over ${((Date.now() - t0) / 1000).toFixed(1)}s, url ${page.url()}`)
console.log(errors.length ? `${errors.length} issues\n  ` + [...new Set(errors)].slice(0, 20).join('\n  ') : 'no console errors')
await browser.close()
