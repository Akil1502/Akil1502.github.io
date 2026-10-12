// Temporary probe: fast-scroll frames (velocity post-FX, living type skew / peel). Delete when done.
// node scripts/_fx-scroll.mjs [base] [pageId] [desktop|mobile] [velocity]
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const base = (process.argv[2] || 'http://127.0.0.1:5180').replace(/\/$/, '')
const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const id = process.argv[3] || 'about'
const device = process.argv[4] || 'desktop'
const vel = parseFloat(process.argv[5] || '70')
mkdirSync('shots', { recursive: true })
const isMobile = device === 'mobile'
const viewport = isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile, hasTouch: isMobile })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GL Driver'))) errors.push(`[${m.type()}] ${m.text().slice(0, 300)}`)
})
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url()}`)
})
await page.goto(base + ROUTES[id] + '?tier=' + (isMobile ? 'low' : 'high'), { waitUntil: 'load', timeout: 180000 })
await page.waitForSelector('.ld', { state: 'detached', timeout: 60000 }).catch(() => errors.push('loader never finished'))
await page.waitForTimeout(3500)
await page.evaluate(async () => {
  const e = performance.getEntriesByType('resource').find((r) => /\/src\/three\/scrollStore\.js/.test(r.name))
  const m = await import(e.name)
  window.__scroll = m.scroll
  const loop = () => {
    if (window.__forceVel != null) {
      m.scroll.velocity = window.__forceVel
      m.scroll.y += (window.__flip = !window.__flip) ? 0.8 : -0.8
    }
    requestAnimationFrame(loop)
  }
  loop()
})
// headings: put the Nth heading's bottom at 14 % of the viewport (peel) and another mid-screen (skew)
const heads = await page.evaluate(() =>
  Array.from(document.querySelectorAll('.st-root')).map((h) => {
    const r = h.getBoundingClientRect()
    return { top: r.top + scrollY, bottom: r.bottom + scrollY, text: h.getAttribute('aria-label') || h.textContent.slice(0, 30) }
  }),
)
console.log('headings', JSON.stringify(heads))
const shots = []
const pick = heads.slice(0, 3)
let n = 0
for (const h of pick) {
  for (const [label, y] of [
    ['mid', h.top - viewport.height * 0.4],
    ['peel', h.bottom - viewport.height * 0.12],
  ]) {
    await page.evaluate((y) => window.__lenis.scrollTo(Math.max(0, y), { immediate: true, force: true }), y)
    await page.waitForTimeout(1500)
    await page.evaluate((v) => (window.__forceVel = v), vel)
    await page.waitForTimeout(900)
    const f = `shots/fxs-${device}-${id}-${n}-${label}.png`
    await page.screenshot({ path: f, timeout: 180000 })
    shots.push(f)
    await page.evaluate(() => (window.__forceVel = null))
    if (label === 'peel') {
      await page.waitForTimeout(6000)
      await page.screenshot({ path: `shots/fxs-${device}-${id}-${n}-rest.png`, timeout: 180000 })
    }
  }
  n++
}
const m = await page.evaluate(() => ({ overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 }))
console.log(JSON.stringify(m), shots.join(' '))
console.log(errors.length ? `${errors.length} issues\n  ` + [...new Set(errors)].slice(0, 30).join('\n  ') : 'no console errors')
await browser.close()
