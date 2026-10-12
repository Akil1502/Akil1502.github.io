// Disintegration effect: text elements crumble into particles that drift away and fade.
// dissolveElements([el, ...], { duration, step }) rasterises each element's text, samples it into particles and
// animates them on a full-screen canvas; resolves when done (at resolveAt). The caller hides the real elements.
//
// Built to stay off the critical path while the 3D scene is busy:
//  - the text is rasterised on a small CPU-backed canvas covering only the elements (willReadFrequently), so reading
//    the pixels back never waits on the GPU (a getImageData on an accelerated full-screen canvas forces a GPU sync —
//    a visible hitch right as a page starts animating);
//  - the particle count is capped (the sampling step grows for big text), colours are quantised into a small palette
//    and drawn in batches, so a frame is a few thousand fillRects with almost no style changes or allocations.
const MAX_PARTS = 4200
const ALPHA_STEPS = 24

export function dissolveElements(elements, { duration = 1.6, step = 3, drift = 1, resolveAt = 0.75 } = {}) {
  return new Promise((resolve) => {
    const els = Array.from(elements).filter(Boolean)
    if (!els.length || typeof document === 'undefined') return resolve()
    const W = window.innerWidth
    const H = window.innerHeight

    // 1. rasterise every element's text in place, on a canvas covering just their union (CSS px, CPU-backed)
    const rects = els.map((el) => el.getBoundingClientRect())
    const pad = 8
    const bx = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.left)) - pad))
    const by = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.top)) - pad))
    const bw = Math.min(W, Math.ceil(Math.max(...rects.map((r) => r.right)) + pad)) - bx
    const bh = Math.min(H, Math.ceil(Math.max(...rects.map((r) => r.bottom)) + pad)) - by
    if (bw < 2 || bh < 2) return resolve()
    const src = document.createElement('canvas')
    src.width = bw
    src.height = bh
    const sctx = src.getContext('2d', { willReadFrequently: true })
    els.forEach((el, i) => {
      const r = rects[i]
      const cs = getComputedStyle(el)
      sctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      sctx.fillStyle = cs.color
      sctx.textAlign = 'center'
      sctx.textBaseline = 'middle'
      sctx.fillText(el.textContent || '', r.left - bx + r.width / 2, r.top - by + r.height / 2 + parseFloat(cs.fontSize) * 0.04)
    })
    const img = sctx.getImageData(0, 0, bw, bh).data
    src.width = src.height = 0

    // 2. sample pixels into particles (step grows until the budget fits)
    let inked = 0
    for (let i = 3; i < img.length; i += 16) if (img[i] >= 40) inked++
    const s = Math.max(step, Math.ceil(Math.sqrt((inked * 4) / MAX_PARTS)))
    const palette = []
    const paletteKey = new Map()
    const xs = []
    const ys = []
    const as = []
    const cols = []
    const seeds = []
    let minX = Infinity
    let maxX = -Infinity
    for (let y = 0; y < bh; y += s) {
      for (let x = 0; x < bw; x += s) {
        const i = (y * bw + x) * 4
        const a = img[i + 3]
        if (a < 40) continue
        // quantise to 32 levels per channel: text is a handful of colours plus anti-aliasing
        const key = ((img[i] >> 3) << 10) | ((img[i + 1] >> 3) << 5) | (img[i + 2] >> 3)
        let c = paletteKey.get(key)
        if (c === undefined) {
          c = palette.length
          paletteKey.set(key, c)
          palette.push(`rgb(${img[i]},${img[i + 1]},${img[i + 2]})`)
        }
        const px = x + bx
        xs.push(px)
        ys.push(y + by)
        as.push(a / 255)
        cols.push(c)
        seeds.push(Math.random(), Math.random())
        if (px < minX) minX = px
        if (px > maxX) maxX = px
      }
    }
    const n = xs.length
    if (!n) return resolve()
    // draw order: grouped by colour (one fillStyle per group), left → right inside a group (alpha changes slowly)
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => cols[a] - cols[b] || xs[a] - xs[b])
    const span = Math.max(1, maxX - minX)
    const delay = new Float32Array(n)
    for (let i = 0; i < n; i++) delay[i] = ((xs[i] - minX) / span) * duration * 0.55 + seeds[i * 2] * duration * 0.2
    const life = duration * 0.45

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(W * dpr)
    canvas.height = Math.floor(H * dpr)
    Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '10001' })
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)

    let start = null
    let resolved = false
    const frame = (now) => {
      if (start === null) start = now
      const t = (now - start) / 1000
      ctx.clearRect(0, 0, W, H)
      let alive = 0
      let col = -1
      let alpha = -1
      for (let j = 0; j < n; j++) {
        const i = order[j]
        // dissolve sweeps left → right with per-particle jitter
        const k = (t - delay[i]) / life
        if (k >= 1) continue
        alive++
        let x = xs[i]
        let y = ys[i]
        let a = as[i]
        let sz = s
        if (k > 0) {
          const e = k * k
          const ps = seeds[i * 2]
          const pt = seeds[i * 2 + 1]
          x += (40 + ps * 160) * e * drift + Math.sin(t * 6 + pt * 12) * 6 * k
          y += (-30 - pt * 90) * e * drift + Math.cos(t * 5 + ps * 9) * 5 * k
          a *= (1 - k) * (1 - k)
          sz = s * (1 - k * 0.6)
        }
        const q = Math.round(a * ALPHA_STEPS)
        if (q <= 0) continue
        if (cols[i] !== col) {
          col = cols[i]
          ctx.fillStyle = palette[col]
        }
        if (q !== alpha) {
          alpha = q
          ctx.globalAlpha = q / ALPHA_STEPS
        }
        ctx.fillRect(x, y, sz, sz)
      }
      if (!resolved && t > duration * resolveAt) {
        resolved = true
        resolve()
      }
      if (alive > 0 && t < duration * 1.3) requestAnimationFrame(frame)
      else {
        canvas.width = canvas.height = 0
        canvas.remove()
      }
    }
    requestAnimationFrame(frame)
  })
}
