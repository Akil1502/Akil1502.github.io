import gsap from 'gsap'
import { scroll } from '../three/scrollStore'

// G4 · living type. One shared ticker drives every registered SplitText heading:
//  - while the page scrolls fast, its lines skew and stretch with the scroll velocity (.st-moving → CSS vars);
//  - while a heading leaves through the top of the viewport, its characters peel away in 3D (.st-peeling).
// Both are gated by motion: when the scroll comes to rest everything eases back to flat, so every heading is fully
// readable at rest. Only headings intersecting the viewport are measured; nothing is written when values settle.
const items = new Map()
let list = [] // items.values() as a plain array, so the ticker never allocates iterators
let io = null
let running = false
let sv = 0
let gate = 0
let lastY = 0
let still = 0 // seconds since the page last actually moved

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

function tick(_time, deltaMs) {
  // real elapsed time (not frame-capped) so the type always settles back to flat promptly, even at low fps
  const dt = Math.min((deltaMs || 16) / 1000, 0.5)
  const y = scroll.y || 0
  if (Math.abs(y - lastY) > 0.5) still = 0
  else still += dt
  lastY = y
  const v = still > 0.18 ? 0 : scroll.velocity || 0
  sv += (v - sv) * (1 - Math.exp(-dt * 12))
  const speed = Math.abs(sv)
  const want = speed > 0.8 ? 1 : 0
  gate += (want - gate) * (1 - Math.exp(-dt * (want ? 9 : 2.6)))
  const vh = window.innerHeight || 1

  // read phase (all layout reads before any write)
  for (let i = 0; i < list.length; i++) {
    const it = list[i]
    if (!it.visible || gate < 0.002) {
      it.nextPeel = 0
      continue
    }
    const r = it.el.getBoundingClientRect()
    // 0 while the heading's bottom edge is below 24 % of the viewport, 1 once it has left through the top
    const p = clamp01((vh * 0.24 - r.bottom) / (vh * 0.27))
    it.nextPeel = p * p * (3 - 2 * p) * gate
  }

  // write phase
  const skew = Math.max(-6, Math.min(6, -sv * 0.075)) * gate
  const stretch = 1 + Math.min(speed / 700, 0.09) * gate
  const moving = Math.abs(skew) > 0.04
  for (let i = 0; i < list.length; i++) {
    const it = list[i]
    const m = moving && it.visible && it.lines
    if (m !== it.moving) {
      it.moving = m
      it.el.classList.toggle('st-moving', m)
    }
    if (m && (Math.abs(skew - it.skew) > 0.03 || Math.abs(stretch - it.stretch) > 0.002)) {
      it.skew = skew
      it.stretch = stretch
      it.el.style.setProperty('--fx-skew', `${skew.toFixed(2)}deg`)
      it.el.style.setProperty('--fx-stretch', stretch.toFixed(3))
      it.el.style.setProperty('--fx-origin', sv > 0 ? '50% 100%' : '50% 0%')
    }
    const peel = it.nextPeel
    const peeling = peel > 0.003
    if (peeling !== it.peeling) {
      it.peeling = peeling
      it.el.classList.toggle('st-peeling', peeling)
      if (!peeling) it.peel = -1
    }
    if (peeling && Math.abs(peel - it.peel) > 0.004) {
      it.peel = peel
      it.el.style.setProperty('--fx-peel', peel.toFixed(3))
    }
  }
}

export function registerLivingType(el, { lines = true } = {}) {
  if (!el || typeof window === 'undefined') return () => {}
  if (!io && 'IntersectionObserver' in window) {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const it = items.get(e.target)
          if (it) it.visible = e.isIntersecting
        }
      },
      { rootMargin: '15% 0px 15% 0px' },
    )
  }
  const it = { el, lines, visible: !io, moving: false, peeling: false, skew: 0, stretch: 1, peel: -1, nextPeel: 0 }
  items.set(el, it)
  list = Array.from(items.values())
  io?.observe(el)
  if (!running) {
    running = true
    gsap.ticker.add(tick)
  }
  return () => {
    io?.unobserve(el)
    items.delete(el)
    list = Array.from(items.values())
    el.classList.remove('st-moving', 'st-peeling')
    el.style.removeProperty('--fx-skew')
    el.style.removeProperty('--fx-stretch')
    el.style.removeProperty('--fx-origin')
    el.style.removeProperty('--fx-peel')
    if (!items.size && running) {
      running = false
      gsap.ticker.remove(tick)
      sv = 0
      gate = 0
    }
  }
}
