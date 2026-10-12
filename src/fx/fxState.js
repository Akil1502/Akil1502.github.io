// Global FX bus shared by the DOM (transition overlay, pointer, living type) and the R3F scene (post FX, particles,
// cursor trail). Mutated in place and read inside useFrame / tickers — never put into React state.
//
//   fireShock(u, v, strength)         radial shock ripple at a screen uv (0..1, y up): post-FX ring + particle burst
//   fireShockAt(clientX, clientY, s)  same, in CSS pixels
//   fx.warp   0..1                    radial "warp speed" streaks on the canvas (driven by the page transition)
//   fx.flash  0..1                    additive accent flash on the canvas (decays automatically)
//   fx.snapshot(scale)                Promise<HTMLCanvasElement|null> — a copy of the last rendered GL frame
//
// Pages may call window.__portfolioShock(clientX, clientY, strength) for a positional ripple; any spike of
// scroll.impulse (window.__portfolioImpulse) also fires one automatically (see src/fx/VelocityEffect.js).

const SHOCKS = 4

export const fx = {
  pointer: {
    x: 0, // NDC -1..1 (y up), raw (unsmoothed)
    y: 0,
    cx: 0, // CSS px
    cy: 0,
    has: false, // a hovering pointer is over the window
    touch: false, // last pointer was touch / pen
    downT: -100, // time (s) of the last pointerdown
    downX: 0,
    downY: 0,
    downSeq: 0, // increments on every pointerdown
  },
  shocks: Array.from({ length: SHOCKS }, () => ({ x: 0.5, y: 0.5, t: -100, s: 0 })),
  shockHead: 0,
  warp: 0,
  flash: 0,
  snapshot: null,
  reduced: false,
}

export const fxNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000

export function fireShock(u = 0.5, v = 0.5, strength = 0.6) {
  if (fx.reduced) return
  const slot = fx.shocks[fx.shockHead]
  fx.shockHead = (fx.shockHead + 1) % SHOCKS
  slot.x = u
  slot.y = v
  slot.t = fxNow()
  slot.s = Math.min(1.2, Math.max(0, strength))
}

export function fireShockAt(clientX, clientY, strength = 0.6) {
  if (typeof window === 'undefined') return
  fireShock(clientX / Math.max(1, window.innerWidth), 1 - clientY / Math.max(1, window.innerHeight), strength)
}

// The most recent pointerdown position if it happened within `withinS` seconds (null otherwise).
export function recentPointerDown(withinS = 0.4) {
  const p = fx.pointer
  return fxNow() - p.downT < withinS ? p : null
}

if (typeof window !== 'undefined') {
  const p = fx.pointer
  try {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    fx.reduced = mq.matches
    mq.addEventListener?.('change', (e) => (fx.reduced = e.matches))
  } catch {
    /* ignore */
  }
  window.addEventListener(
    'pointermove',
    (e) => {
      p.cx = e.clientX
      p.cy = e.clientY
      p.x = (e.clientX / window.innerWidth) * 2 - 1
      p.y = -((e.clientY / window.innerHeight) * 2 - 1)
      p.touch = e.pointerType !== 'mouse'
      p.has = !p.touch
    },
    { passive: true },
  )
  window.addEventListener(
    'pointerdown',
    (e) => {
      p.downT = fxNow()
      p.downX = e.clientX
      p.downY = e.clientY
      p.downSeq++
      p.touch = e.pointerType !== 'mouse'
      p.cx = e.clientX
      p.cy = e.clientY
      p.x = (e.clientX / window.innerWidth) * 2 - 1
      p.y = -((e.clientY / window.innerHeight) * 2 - 1)
      // a ripple where the finger lands (a softer one for mouse clicks)
      fireShockAt(e.clientX, e.clientY, p.touch ? 0.34 : 0.16)
    },
    { passive: true },
  )
  document.addEventListener(
    'mouseout',
    (e) => {
      if (!e.relatedTarget) p.has = false
    },
    { passive: true },
  )
  window.addEventListener('blur', () => (p.has = false))
  window.__portfolioShock = (x, y, s) => fireShockAt(x ?? window.innerWidth / 2, y ?? window.innerHeight / 2, s ?? 0.6)
}
