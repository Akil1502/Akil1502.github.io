// Hovers every data-tilt card on the given pages and reports whether it tilted (and settled back), with a crop of
// each hovered card in shots/tilt-<page>-<n>.png.
// Usage: node scripts/tilt-check.mjs [baseUrl] [pageIds comma list]
import { chromium } from 'playwright'

const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const base = (process.argv[2] || 'http://127.0.0.1:5180').replace(/\/$/, '')
const only = (process.argv[3] || Object.keys(ROUTES).join(',')).split(',').filter((k) => ROUTES[k])
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)))

for (const id of only) {
  await page.goto(base + ROUTES[id] + '?tier=low', { waitUntil: 'domcontentloaded', timeout: 120000 })
  await page.waitForSelector('.ld', { state: 'attached', timeout: 20000 }).catch(() => {})
  await page.waitForSelector('.ld', { state: 'detached', timeout: 90000 })
  await page.waitForTimeout(3000)
  const n = await page.evaluate(() => document.querySelectorAll('[data-tilt]').length)
  const rows = []
  for (let i = 0; i < n; i++) {
    const r = await page.evaluate((i) => {
      const el = document.querySelectorAll('[data-tilt]')[i]
      const top = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.35
      window.__lenis ? window.__lenis.scrollTo(Math.max(0, top), { immediate: true, force: true }) : window.scrollTo(0, top)
      return null
    }, i)
    await page.waitForTimeout(2600)
    const box = await page.evaluate((i) => {
      const el = document.querySelectorAll('[data-tilt]')[i]
      const b = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return { x: b.x, y: b.y, w: b.width, h: b.height, cls: el.className.split(' ').slice(0, 2).join('.'), vis: cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05 }
    }, i)
    if (!box.vis || box.w < 4 || box.y + box.h < 0 || box.y > 900) {
      rows.push(`${box.cls}: not visible here (skipped)`)
      continue
    }
    await page.mouse.move(Math.max(2, box.x + box.w * 0.15), Math.max(2, box.y + box.h * 0.2))
    await page.mouse.move(box.x + box.w * 0.85, box.y + box.h * 0.8, { steps: 6 })
    await page.waitForTimeout(1000)
    const tf = await page.evaluate((i) => document.querySelectorAll('[data-tilt]')[i].style.transform, i)
    await page.screenshot({ path: `shots/tilt-${id}-${i}.png`, clip: { x: Math.max(0, box.x - 30), y: Math.max(0, box.y - 30), width: Math.min(1440 - Math.max(0, box.x - 30), box.w + 60), height: Math.min(900 - Math.max(0, box.y - 30), box.h + 60) } })
    await page.mouse.move(4, 450, { steps: 3 })
    await page.waitForTimeout(900)
    const back = await page.evaluate((i) => document.querySelectorAll('[data-tilt]')[i].style.transform, i)
    rows.push(`${box.cls}: ${/rotate/.test(tf) ? 'TILT' : 'no tilt'} [${tf}] → after [${back}]`)
  }
  console.log(`${id}: ${n} tilt cards\n  ` + rows.join('\n  '))
}
console.log(errors.length ? 'errors:\n  ' + [...new Set(errors)].join('\n  ') : 'no console errors')
await browser.close()
