import { useEffect, useRef } from 'react'
import gsap from 'gsap'

// Reusable 3D hover for any card: tilt toward the cursor, lift off the page, a specular glare that tracks the
// pointer, optional magnetic pull, and parallax depth for children marked `data-tilt-depth` (0..1, how far above
// the card surface they float). Fine pointers only; reduced motion and touch get nothing (the card stays static).
//
//   const ref = useMagneticTilt({ max: 10, lift: 16, glare: 0.35 })
//   <article ref={ref} className="card"> <h3 data-tilt-depth="0.6">…</h3> </article>
//
// or declaratively, with no ref: <article data-tilt className="card"> (see TiltManager; data-tilt="soft" | "strong",
// data-tilt-glare="0" to drop the glare).
//
// Notes: transforms are written with GSAP (rotationX/rotationY/z/scale/x/y), so they compose with GSAP reveal tweens
// on the same element (y, opacity…). A CSS `transform` on the card itself would be overridden — put those on a child.
// The card's own choreography wins: while another tween is moving it, or it has been posed by page code (an entrance
// that has not played yet), the hover leaves it alone. Perspective and pivot are re-applied on each hover, so a
// page tween that clears the transform (clearProps) does not flatten the tilt.
// The glare is a child <span class="fx-glare"> inserted while attached (absolute, pointer-events: none).

export const TILT_PRESETS = {
  default: {},
  soft: { max: 6, lift: 10, scale: 1.01, glare: 0.22 },
  strong: { max: 12, lift: 22, scale: 1.025, glare: 0.4 },
}

export function attachTilt(
  el,
  {
    max = 9, // degrees of tilt at the card edge
    lift = 14, // px toward the viewer while hovered
    scale = 1.015,
    glare = 0.32, // 0 disables the glare layer
    magnet = 0, // 0..0.3: how far the card follows the cursor (fraction of its half-size)
    depth = 26, // px of parallax for data-tilt-depth="1" children
    perspective = 900,
  } = {},
) {
  if (!el || typeof window === 'undefined') return () => {}
  if (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}

  const cs = getComputedStyle(el)
  let restorePosition = false
  let restorePointer = false
  // the DOM layer lets clicks fall through to the canvas; a tilting card has to receive the pointer itself
  if (cs.pointerEvents === 'none') {
    el.style.pointerEvents = 'auto'
    restorePointer = true
  }
  let glareEl = null
  if (glare > 0) {
    if (cs.position === 'static') {
      el.style.position = 'relative'
      restorePosition = true
    }
    glareEl = document.createElement('span')
    glareEl.className = 'fx-glare'
    glareEl.setAttribute('aria-hidden', 'true')
    Object.assign(glareEl.style, {
      position: 'absolute',
      inset: '0',
      borderRadius: 'inherit',
      pointerEvents: 'none',
      zIndex: '5',
      opacity: '0',
      transition: 'opacity 0.45s cubic-bezier(0.16, 1, 0.3, 1)',
      mixBlendMode: 'screen',
      background:
        'radial-gradient(60% 60% at var(--gx, 50%) var(--gy, 50%), rgba(255,255,255,0.55), rgba(255,255,255,0.08) 45%, rgba(255,255,255,0) 70%),' +
        'linear-gradient(calc(var(--ga, 135deg)), rgba(255,255,255,0) 35%, rgba(255,255,255,0.18) 50%, rgba(255,255,255,0) 65%)',
    })
    el.appendChild(glareEl)
  }

  const q = (target, prop, d = 0.55) => gsap.quickTo(target, prop, { duration: d, ease: 'power3.out' })
  const rx = q(el, 'rotationX')
  const ry = q(el, 'rotationY')
  const tz = q(el, 'z')
  const sx = q(el, 'scaleX')
  const sy = q(el, 'scaleY')
  const sc = (v) => (sx(v), sy(v))
  const mx = magnet ? q(el, 'x', 0.7) : null
  const my = magnet ? q(el, 'y', 0.7) : null
  const own = new Set([rx, ry, tz, sx, sy, mx, my].filter(Boolean).map((f) => f.tween))
  const layers = Array.from(el.querySelectorAll('[data-tilt-depth]')).map((n) => ({
    n,
    d: parseFloat(n.getAttribute('data-tilt-depth')) || 0.5,
    x: q(n, 'x', 0.7),
    y: q(n, 'y', 0.7),
    z: q(n, 'z', 0.7),
  }))

  // someone else is animating the card, or has posed it (an entrance waiting to play): hands off
  const busy = () => {
    const tweens = gsap.getTweensOf(el)
    let mine = false
    for (const t of tweens) {
      if (!t.isActive()) continue
      if (own.has(t)) mine = true
      else return true
    }
    if (mine) return false
    return Math.abs(gsap.getProperty(el, 'z')) > 0.5 || Math.abs(gsap.getProperty(el, 'rotationX')) > 0.5 || Math.abs(gsap.getProperty(el, 'rotationY')) > 0.5
  }

  let rect = null
  let hovering = false
  const invalidate = () => (rect = null)
  const onMove = (e) => {
    if (e.pointerType === 'touch') return
    if (!hovering) {
      if (busy()) return
      hovering = true
      rect = null
      gsap.set(el, { transformPerspective: perspective, transformOrigin: '50% 50%' })
      for (const l of layers) gsap.set(l.n, { transformPerspective: perspective })
      if (glareEl) glareEl.style.opacity = String(glare)
    }
    if (!rect) rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    const nx = px * 2 - 1
    const ny = py * 2 - 1
    rx(-ny * max)
    ry(nx * max)
    tz(lift)
    sc(scale)
    if (mx) {
      mx(nx * rect.width * 0.5 * magnet)
      my(ny * rect.height * 0.5 * magnet)
    }
    for (const l of layers) {
      l.x(nx * l.d * depth * 0.45)
      l.y(ny * l.d * depth * 0.45)
      l.z(l.d * depth)
    }
    if (glareEl) {
      glareEl.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`)
      glareEl.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`)
      glareEl.style.setProperty('--ga', `${(Math.atan2(ny, nx) * 57.3 + 90).toFixed(0)}deg`)
    }
  }
  const onLeave = () => {
    if (!hovering) return
    hovering = false
    rect = null
    rx(0)
    ry(0)
    tz(0)
    sc(1)
    if (mx) {
      mx(0)
      my(0)
    }
    for (const l of layers) {
      l.x(0)
      l.y(0)
      l.z(0)
    }
    if (glareEl) glareEl.style.opacity = '0'
  }
  el.addEventListener('pointermove', onMove, { passive: true })
  el.addEventListener('pointerleave', onLeave, { passive: true })
  window.addEventListener('scroll', invalidate, { passive: true })
  window.addEventListener('resize', invalidate, { passive: true })
  return () => {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('scroll', invalidate)
    window.removeEventListener('resize', invalidate)
    // only undo what the hover itself did (a card still lifted, or settling back): page poses are left alone
    const lifted = hovering || [...own].some((t) => t.isActive())
    for (const t of own) t.kill()
    if (lifted) gsap.set(el, { rotationX: 0, rotationY: 0, z: 0, scale: 1, ...(magnet ? { x: 0, y: 0 } : null) })
    for (const l of layers) {
      l.x.tween.kill()
      l.y.tween.kill()
      l.z.tween.kill()
      if (lifted) gsap.set(l.n, { x: 0, y: 0, z: 0 })
    }
    glareEl?.remove()
    if (restorePosition) el.style.position = ''
    if (restorePointer) el.style.pointerEvents = ''
  }
}

export function useMagneticTilt({ max, lift, scale, glare, magnet, depth, perspective, disabled = false } = {}) {
  const ref = useRef(null)
  useEffect(() => {
    if (disabled) return
    return attachTilt(ref.current, { max, lift, scale, glare, magnet, depth, perspective })
  }, [max, lift, scale, glare, magnet, depth, perspective, disabled])
  return ref
}

export default useMagneticTilt
