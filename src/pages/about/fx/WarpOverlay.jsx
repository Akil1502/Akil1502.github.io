import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import gsap from 'gsap'
import { warp } from '../three/warpState'
import { prefersReduced } from '../parts'

/* ------------------------------------------------------------------------------------------------
 * WARP OVERLAY — the near field of the star tunnel, drawn IN FRONT of the page.
 * The WebGL canvas sits behind the DOM, so on its own nothing can pass over the text. At warp speed this
 * 2D canvas (above the page, below the HUD, never interactive) draws the streaks that are closest to the
 * lens, projected with the scene camera's maths, so they rush past the viewer across the content.
 * It costs nothing at rest: below a small warp amount the canvas is cleared once and the tick returns.
 * ---------------------------------------------------------------------------------------------- */

const TAN_HALF = Math.tan((42 / 2) * (Math.PI / 180)) // scene camera fov 42
const CAM_Z = 10
const Z_FAR = -14
const Z_NEAR = 9.7
const SPAN = Z_NEAR - Z_FAR
const COLORS = ['#ffffff', '#eef2ff', '#dfe7ff', '#ffffff', '#ff4655', '#6f9bff']

export default function WarpOverlay({ tier = 'high' }) {
  const canvas = useRef(null)

  useEffect(() => {
    const c = canvas.current
    if (!c || prefersReduced()) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const n = tier === 'high' ? 56 : tier === 'medium' ? 38 : 18
    const S = new Float32Array(n * 4) // x, y, z, seed
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const r = 0.5 + Math.pow(Math.random(), 0.8) * 2.2
      S[i * 4] = Math.cos(a) * r * 1.4
      S[i * 4 + 1] = Math.sin(a) * r
      S[i * 4 + 2] = Z_FAR + Math.random() * SPAN
      S[i * 4 + 3] = Math.random()
    }
    let W = 0
    let H = 0
    let f = 1
    const resize = () => {
      W = window.innerWidth
      H = window.innerHeight
      c.width = W
      c.height = H
      f = H / 2 / TAN_HALF
    }
    resize()
    window.addEventListener('resize', resize)

    let drawn = false
    const tick = (_t, deltaMs) => {
      // a stalled scene (lost context, hidden tab) stops refreshing warp: treat stale as zero
      const k = performance.now() - warp.t > 250 ? 0 : warp.k
      if (k < 0.05) {
        if (drawn) {
          ctx.clearRect(0, 0, W, H)
          drawn = false
        }
        return
      }
      drawn = true
      const dt = Math.min(deltaMs / 1000, 0.05)
      const dir = warp.dir
      const speed = (6 + k * 46) * dir
      const len = 0.15 + k * k * 4.2
      const vx = W / 2 - warp.mx * 36
      const vy = H / 2 + warp.my * 22
      ctx.clearRect(0, 0, W, H)
      ctx.globalCompositeOperation = 'lighter'
      ctx.lineCap = 'round'
      for (let i = 0; i < n; i++) {
        const o = i * 4
        const seed = S[o + 3]
        let z = S[o + 2] + speed * dt * (0.7 + 0.6 * seed)
        if (z > Z_NEAR) z -= SPAN
        else if (z < Z_FAR) z += SPAN
        S[o + 2] = z
        const d = CAM_Z - z
        if (d < 0.25) continue
        const z2 = z - len * dir * (0.6 + 0.8 * seed)
        const d2 = Math.max(0.25, CAM_Z - z2)
        const x = S[o]
        const y = S[o + 1]
        const hx = vx + (x / d) * f
        const hy = vy - (y / d) * f
        const tx = vx + (x / d2) * f
        const ty = vy - (y / d2) * f
        const fade = Math.min(1, (z - Z_FAR) / 6) * Math.min(1, (Z_NEAR - z) / 0.8)
        const a = k * fade
        if (a <= 0.01) continue
        const w = Math.min(7, Math.max(0.7, (0.022 * f) / d))
        ctx.strokeStyle = COLORS[(seed * COLORS.length) | 0]
        // soft sheath, then the hot core
        ctx.globalAlpha = a * 0.1
        ctx.lineWidth = w * 3.2
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(hx, hy)
        ctx.stroke()
        ctx.globalAlpha = a * 0.6
        ctx.lineWidth = w
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }
    gsap.ticker.add(tick)
    return () => {
      gsap.ticker.remove(tick)
      window.removeEventListener('resize', resize)
      ctx.clearRect(0, 0, W, H)
    }
  }, [tier])

  if (typeof document === 'undefined') return null
  return createPortal(<canvas ref={canvas} className="ab-warp-overlay" aria-hidden="true" />, document.body)
}
