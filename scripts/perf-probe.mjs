// Main-thread hitch probe: records a Chrome trace while a page arrives and plays its intro, then lists every long
// main-thread task (> --min ms, default 40) after the loader with what dominated it (script url / GC / layout …).
// Usage: node scripts/perf-probe.mjs [pageId] [baseUrl] [--secs=14] [--min=40] [--mobile]
// Software GL (SwiftShader) makes GPU work slow, so read the JS / layout / GC / compile rows, not frame times.
import { chromium } from 'playwright'

const ROUTES = { home: '/', about: '/about', skills: '/skills', experience: '/experience', projects: '/projects', certifications: '/certifications', contact: '/contact' }
const args = process.argv.slice(2)
const id = args.find((a) => ROUTES[a]) || 'home'
const base = (args.find((a) => /^https?:/.test(a)) || 'http://127.0.0.1:5180').replace(/\/$/, '')
const opt = (k, d) => {
  const a = args.find((x) => x.startsWith(`--${k}=`))
  return a ? a.split('=')[1] : d
}
const SECS = parseFloat(opt('secs', '14'))
const MIN = parseFloat(opt('min', '40'))
const mobile = args.includes('--mobile')

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })
const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 960, height: 600 }, isMobile: mobile, hasTouch: mobile })
const page = await ctx.newPage()
await page.addInitScript(() => {
  window.__marks = []
  const mark = (n) => window.__marks.push([n, performance.now()])
  window.__mark = mark
  new MutationObserver(() => {
    const ld = document.querySelector('.ld')
    if (ld) window.__ldSeen = true
    if (window.__ldSeen && !window.__ldGone && !ld) {
      window.__ldGone = true
      mark('loader-gone')
      console.timeStamp('loader-gone')
    }
  }).observe(document, { childList: true, subtree: true })
})
const cdp = await ctx.newCDPSession(page)
const chunks = []
cdp.on('Tracing.dataCollected', (e) => chunks.push(...e.value))
const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
await cdp.send('Tracing.start', {
  categories: 'devtools.timeline,v8,v8.execute,disabled-by-default-devtools.timeline,blink.user_timing,gpu',
  transferMode: 'ReportEvents',
})
await page.goto(base + ROUTES[id] + '?tier=high', { waitUntil: 'domcontentloaded', timeout: 120000 })
await page.waitForSelector('.ld', { state: 'detached', timeout: 90000 }).catch(() => console.log('loader never finished'))
await page.waitForTimeout(SECS * 1000)
const marks = await page.evaluate(() => ({ marks: window.__marks, origin: performance.timeOrigin }))
await cdp.send('Tracing.end')
await done

// main renderer thread = the one with the most RunTask events in the page's renderer process
const runTasks = chunks.filter((e) => e.name === 'RunTask' && e.ph === 'X')
const byThread = new Map()
for (const e of runTasks) byThread.set(`${e.pid}:${e.tid}`, (byThread.get(`${e.pid}:${e.tid}`) || 0) + 1)
const tn = chunks.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
const mains = new Set(tn.map((e) => `${e.pid}:${e.tid}`))
let main = [...byThread.entries()].filter(([k]) => mains.has(k)).sort((a, b) => b[1] - a[1])[0]?.[0]
const [mpid, mtid] = main.split(':').map(Number)
const evs = chunks.filter((e) => e.pid === mpid && e.tid === mtid && e.ph === 'X')
// trace clock → performance.now(): use the navigationStart-ish mark via TimeStamp? approximate with the first marker
const nav = chunks.find((e) => e.name === 'navigationStart' || e.name === 'markAsMainFrame')
const ld = marks.marks.find((m) => m[0] === 'loader-gone')
const ldTs = chunks.find((e) => e.name === 'TimeStamp' && e.args?.data?.message === 'loader-gone')?.ts
const tasks = evs.filter((e) => e.name === 'RunTask' && e.dur / 1000 >= MIN).sort((a, b) => a.ts - b.ts)
const firstTs = evs.reduce((m, e) => Math.min(m, e.ts), Infinity)
const label = (task) => {
  const inside = evs.filter((e) => e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e !== task)
  const agg = new Map()
  for (const e of inside) {
    let k = e.name
    if (e.name === 'FunctionCall' || e.name === 'EvaluateScript' || e.name === 'v8.compile' || e.name === 'v8.parseOnBackground') {
      const d = e.args?.data || {}
      const url = (d.url || d.fileName || '').replace(base, '').replace(/\?.*$/, '')
      k = `${e.name}${url ? ' ' + url.split('/').slice(-2).join('/') : ''}${d.functionName ? ' ' + d.functionName : ''}`
    }
    if (/^(MinorGC|MajorGC|V8\.GC|BlinkGC)/.test(e.name)) k = 'GC ' + e.name
    agg.set(k, (agg.get(k) || 0) + e.dur / 1000)
  }
  return [...agg.entries()]
    .filter(([k]) => !/^(RunTask|ThreadControllerImpl|v8\.run|V8\.Execute|ProfileChunk)/.test(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, v]) => `${k} ${v.toFixed(0)}ms`)
    .join(' | ')
}
console.log(`${id}: ${tasks.length} main-thread tasks >= ${MIN}ms in the trace (t = s since trace start; loader gone at ~${ld ? (ld[1] / 1000).toFixed(1) : '?'}s page time)`)
if (ldTs) console.log(`  (loader gone at t=${((ldTs - firstTs) / 1e6).toFixed(2)}s)`)
for (const t of tasks) console.log(`  t=${((t.ts - firstTs) / 1e6).toFixed(2)}s ${(t.dur / 1000).toFixed(0)}ms  ${label(t)}`)
const gcs = evs.filter((e) => /MajorGC|V8.GC_MARK_COMPACTOR/.test(e.name))
console.log(`major GCs: ${gcs.length}${gcs.length ? ' (' + gcs.map((g) => (g.dur / 1000).toFixed(0) + 'ms').join(', ') + ')' : ''}`)
await browser.close()
