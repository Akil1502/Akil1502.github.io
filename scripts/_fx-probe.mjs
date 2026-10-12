// Temporary probe for the global FX layer (delete when done).
// node scripts/_fx-probe.mjs [base] [from] [to] [desktop|mobile] [coverTimes] [revealTimes]
// The overlay exposes its timeline when window.__trDebug === 'pause'; we seek it to exact times.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const base = (process.argv[2] || 'http://127.0.0.1:5180').replace(/\/$/, '')
const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const from = process.argv[3] || 'home'
const to = process.argv[4] || 'projects'
const device = process.argv[5] || 'desktop'
const coverTimes = (process.argv[6] || '0.06,0.2,0.36,0.5,0.66,0.9').split(',').map(Number)
const revealTimes = (process.argv[7] || '0.08,0.2,0.32,0.46').split(',').map(Number)
mkdirSync('shots', { recursive: true })
const isMobile = device === 'mobile'
const viewport = isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile, hasTouch: isMobile })
await ctx.addInitScript(() => {
  window.__trDebug = 'pause'
})
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GL Driver'))) errors.push(`[${m.type()}] ${m.text().slice(0, 400)}`)
})
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url()}`)
})

await page.goto(base + ROUTES[from] + '?tier=' + (isMobile ? 'low' : 'high'), { waitUntil: 'load', timeout: 180000 })
await page.waitForSelector('.ld', { state: 'detached', timeout: 60000 }).catch(() => errors.push('loader never finished'))
await page.waitForTimeout(3500)
const tag = `${device}-${from}-${to}`

if (!isMobile && !process.env.NO_CURSOR) {
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    await page.mouse.move(380 + t * 700, 470 + Math.sin(t * 6.28) * 190)
  }
  await page.screenshot({ path: `shots/fx-${tag}-cursor.png`, timeout: 180000 })
}

const target = await page.evaluate((to) => {
  const a = document.querySelector(`.nav-links [data-hero-link="${to}"]`) || document.querySelector(`[data-hero-link="${to}"]`)
  if (!a) return null
  const r = a.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, visible: r.width > 0 && r.top >= 0 && r.top < innerHeight }
}, to)
console.log('target', target)
if (target && target.visible && !isMobile) await page.mouse.click(target.x, target.y)
else await page.evaluate((to) => document.querySelector(`[data-hero-link="${to}"]`)?.click(), to)
console.log('clicked', Date.now())
await page.waitForFunction(() => window.__trPhase === 'cover', null, { timeout: 30000 })
console.log('cover phase', Date.now())
await page.waitForTimeout(600) // let the snapshot arrive (real time)
for (const t of coverTimes) {
  await page.evaluate((t) => { window.__trTL.seek(t, false) }, t)
  await page.waitForTimeout(250)
  console.log('seeked', t, Date.now())
  await page.screenshot({ path: `shots/fx-${tag}-c${String(Math.round(t * 1000)).padStart(4, '0')}.png`, timeout: 180000 })
}
await page.evaluate(() => {
  window.__trPhase = 'covered'
  window.__trTL.play()
})
await page.waitForFunction(() => window.__trPhase === 'reveal', null, { timeout: 60000 })
await page.waitForTimeout(400)
for (const t of revealTimes) {
  await page.evaluate((t) => { window.__trTL.seek(t, false) }, t)
  await page.waitForTimeout(250)
  await page.screenshot({ path: `shots/fx-${tag}-r${String(Math.round(t * 1000)).padStart(4, '0')}.png`, timeout: 180000 })
}
await page.evaluate(() => { window.__trTL.play() })
await page.waitForTimeout(5000)
await page.screenshot({ path: `shots/fx-${tag}-after.png`, timeout: 180000 })
const m = await page.evaluate(() => ({ url: location.pathname, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1, active: document.querySelector('.tr')?.classList.contains('is-active'), shatter: document.documentElement.classList.contains('tr-shattering') }))
console.log(JSON.stringify(m))
console.log(errors.length ? `${errors.length} issues\n  ` + [...new Set(errors)].slice(0, 30).join('\n  ') : 'no console errors')
await browser.close()
