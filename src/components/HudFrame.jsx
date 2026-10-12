import { useEffect, useRef } from 'react'
import { scroll } from '../three/scrollStore'
import { PAGES } from '../data/heroes'

// Reference-style cinematic HUD frame fixed over every page: corner brackets, a live telemetry readout
// (top-right, jitters like a real instrument), a channel label (top-left), a scroll-scrubbed frame counter
// "SEQ 001 / 180" (bottom-left), a status line (bottom-centre) and a scroll cue (bottom-right).
const FRAMES = 180

// Elements with a visible box of their own (not just text) that should also push a label aside.
const BOXES = 'button, .btn, .chip, img, input, textarea, .quote-card, .holo-card'

// The labels step aside for the page: whenever page content scrolls into a label's row underneath it, that label
// fades out until the content has passed (otherwise text and buttons collide with the fixed telemetry). One
// IntersectionObserver per row (top / bottom) whose root is shrunk to that row; the hits keep their x-range so each
// label only yields to content actually under it. Text-bearing elements are collected from the text nodes
// (split headings count once, as their .st-root) and re-collected when lazy sections mount.
function useYieldingLabels(page, labelRefs) {
  useEffect(() => {
    if (!page || typeof IntersectionObserver === 'undefined') return
    const layer = document.querySelector('.dom-layer')
    if (!layer) return
    const rows = []
    let targets = new Set()

    const update = (row) => {
      for (const lab of row.labels) {
        let hit = false
        for (const [l, r] of row.hits.values()) {
          if (r > lab.l - 12 && l < lab.r + 12) {
            hit = true
            break
          }
        }
        if (hit !== lab.on) {
          lab.on = hit
          lab.el.classList.toggle('is-yield', hit)
        }
      }
    }
    const build = () => {
      for (const row of rows) {
        row.io.disconnect()
        for (const lab of row.labels) lab.el.classList.remove('is-yield')
      }
      rows.length = 0
      const vh = window.innerHeight
      for (const keys of [['tl', 'tr'], ['bl', 'bm', 'br']]) {
        const labels = keys
          .map((k) => labelRefs.current[k])
          .filter(Boolean)
          .map((el) => ({ el, rect: el.getBoundingClientRect(), on: false }))
          .filter((lab) => lab.rect.width > 0)
          .map((lab) => ({ el: lab.el, l: lab.rect.left, r: lab.rect.right, top: lab.rect.top, bottom: lab.rect.bottom, on: false }))
        if (!labels.length) continue
        const top = Math.max(0, Math.min(...labels.map((l) => l.top)) - 6)
        const bottom = Math.min(vh, Math.max(...labels.map((l) => l.bottom)) + 6)
        const row = { labels, hits: new Map() }
        row.io = new IntersectionObserver(
          (entries) => {
            for (const e of entries) {
              if (e.isIntersecting) row.hits.set(e.target, [e.boundingClientRect.left, e.boundingClientRect.right])
              else row.hits.delete(e.target)
            }
            update(row)
          },
          { rootMargin: `${-Math.round(top)}px 0px ${-Math.round(vh - bottom)}px 0px`, threshold: 0 },
        )
        targets.forEach((t) => row.io.observe(t))
        rows.push(row)
      }
    }
    const collect = () => {
      const next = new Set()
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.nodeValue.trim()) continue
        const el = n.parentElement
        if (!el || el.closest('.visually-hidden')) continue
        next.add(el.closest('.st-root') || el)
      }
      layer.querySelectorAll(BOXES).forEach((el) => next.add(el))
      for (const el of next) if (!targets.has(el)) for (const row of rows) row.io.observe(el)
      for (const el of targets) {
        if (next.has(el)) continue
        for (const row of rows) {
          row.io.unobserve(el)
          row.hits.delete(el)
        }
      }
      targets = next
      rows.forEach(update)
    }

    build()
    collect()
    let collectT = 0
    let buildT = 0
    // only new elements matter (live counters and typed readouts rewrite their text every frame: ignore those)
    const mo = new MutationObserver((records) => {
      if (collectT || !records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1))) return
      collectT = setTimeout(() => ((collectT = 0), collect()), 600)
    })
    mo.observe(layer, { childList: true, subtree: true })
    const onResize = () => {
      clearTimeout(buildT)
      buildT = setTimeout(build, 250)
    }
    window.addEventListener('resize', onResize)
    let dead = false
    document.fonts?.ready.then(() => !dead && onResize())
    return () => {
      dead = true
      mo.disconnect()
      clearTimeout(collectT)
      clearTimeout(buildT)
      window.removeEventListener('resize', onResize)
      for (const row of rows) {
        row.io.disconnect()
        for (const lab of row.labels) lab.el.classList.remove('is-yield')
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])
}

export default function HudFrame({ page, ready }) {
  const labels = useRef({})
  const lab = (k) => (el) => (labels.current[k] = el)
  useYieldingLabels(page, labels)
  const meter = useRef(null)
  const seq = useRef(null)
  const bar = useRef(null)
  useEffect(() => {
    if (!page) return
    let raf
    let t = 0
    let lastSeq = ''
    let lastBar = ''
    const base = page.hud.meter
    const big = base > 1000
    const decimals = big ? 0 : base < 10 ? 2 : 1
    const loop = () => {
      t += 1
      if (meter.current && t % 6 === 0) {
        const jitter = big ? 0 : (Math.sin(t * 0.05) * 0.4 + (Math.random() - 0.5) * 0.3) * (base < 10 ? 0.02 : 0.6)
        const v = Math.min(base === 100 ? 100 : Infinity, base + jitter)
        meter.current.textContent = (big ? Math.round(v).toLocaleString('en-US') : v.toFixed(decimals)) + page.hud.meterUnit
      }
      const p = Math.max(0, Math.min(1, scroll.progress || 0))
      // write only on change: an unchanged rewrite still dirties style / layout every frame
      const sq = `${String(1 + Math.round(p * (FRAMES - 1))).padStart(3, '0')} / ${FRAMES}`
      if (seq.current && sq !== lastSeq) seq.current.textContent = lastSeq = sq
      const tf = `scaleX(${p.toFixed(4)})`
      if (bar.current && tf !== lastBar) bar.current.style.transform = lastBar = tf
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [page])

  if (!page) return null
  const idx = PAGES.indexOf(page) + 1
  return (
    <div className={`hud-frame ${ready ? 'is-ready' : ''}`} aria-hidden="true">
      <span className="hf-corner hf-tl" />
      <span className="hf-corner hf-tr" />
      <span className="hf-corner hf-bl" />
      <span className="hf-corner hf-br" />
      <div className="hf-top">
        <span ref={lab('tl')} className="hf-label">
          <i className="hf-dot" /> {page.hud.topLeft}
        </span>
        <span ref={lab('tr')} className="hf-label hf-right">
          {page.hud.topRight} <b ref={meter}>{page.hud.meter}</b> <i className="hf-dot" />
        </span>
      </div>
      <div className="hf-bottom">
        <span ref={lab('bl')} className="hf-label">
          {page.hud.bottomLeft} <b ref={seq}>001 / {FRAMES}</b>
        </span>
        <span ref={lab('bm')} className="hf-label hf-mid">{page.hud.bottomMid}</span>
        <span ref={lab('br')} className="hf-label hf-right">
          {String(idx).padStart(2, '0')} / {String(PAGES.length).padStart(2, '0')} · SCROLL ↓
        </span>
      </div>
      <span className="hf-progress">
        <span ref={bar} />
      </span>
    </div>
  )
}
