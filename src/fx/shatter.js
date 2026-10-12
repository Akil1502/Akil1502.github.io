// Radial glass-fracture tessellation of the viewport around an impact point: jittered rays out of the impact,
// crossed by jittered rings (shared vertices, so the cells tile the screen with no gaps). Inner cells are small
// triangles fanning from the impact, outer cells are quads, the outermost ring is split into triangles.
// Every edge is broken into a short jagged polyline; neighbouring cells (and the crack lines) share it exactly.
// Returns { cells: [{ pts, cx, cy, ring, k, bx, by, bw, bh }], cracks: { rays: [[[x,y]...]], rings: [[[x,y]...]] }, R }

export function buildShatter(w, h, ix, iy, { rays = 8, rings = [0.12, 0.34, 0.66, 1.4], split = true, rand = Math.random } = {}) {
  const R = Math.max(Math.hypot(ix, iy), Math.hypot(w - ix, iy), Math.hypot(ix, h - iy), Math.hypot(w - ix, h - iy))
  const step = (Math.PI * 2) / rays
  const a0 = rand() * step
  const angles = []
  for (let j = 0; j < rays; j++) angles.push(a0 + j * step + (rand() - 0.5) * step * 0.5)
  const last = rings.length - 1
  // P[i][j] : i = 0 is the impact itself, i = 1.. are the rings
  const P = [angles.map(() => [ix, iy])]
  rings.forEach((f, i) => {
    P.push(
      angles.map((a) => {
        const r = R * f * (i === last ? 1 : 0.8 + rand() * 0.4)
        const aa = a + (i === last ? 0 : (rand() - 0.5) * step * 0.22)
        return [ix + Math.cos(aa) * r, iy + Math.sin(aa) * r]
      }),
    )
  })

  // jagged edges, cached per undirected edge so both neighbours (and the crack drawing) use the same points
  const cache = new Map()
  const key = (p) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`
  const mids = (p, q) => {
    const kp = key(p)
    const kq = key(q)
    const fwd = kp < kq
    const k = fwd ? `${kp}|${kq}` : `${kq}|${kp}`
    let m = cache.get(k)
    if (!m) {
      const a = fwd ? p : q
      const b = fwd ? q : p
      const dx = b[0] - a[0]
      const dy = b[1] - a[1]
      const len = Math.hypot(dx, dy) || 1
      const nx = -dy / len
      const ny = dx / len
      const n = len > 320 ? 3 : len > 110 ? 2 : len > 40 ? 1 : 0
      m = []
      for (let i = 1; i <= n; i++) {
        const t = i / (n + 1) + ((rand() - 0.5) * 0.3) / (n + 1)
        const off = (rand() - 0.5) * Math.min(len * 0.08, 18)
        m.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off])
      }
      cache.set(k, m)
    }
    return fwd ? m : m.slice().reverse()
  }
  const poly = (pts) => {
    const out = []
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      const q = pts[(i + 1) % pts.length]
      out.push(p, ...mids(p, q))
    }
    return out
  }
  const line = (pts) => {
    const out = [pts[0]]
    for (let i = 1; i < pts.length; i++) out.push(...mids(pts[i - 1], pts[i]), pts[i])
    return out
  }

  const cells = []
  const segs = []
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j < rays; j++) {
      const j2 = (j + 1) % rays
      if (i === 0) {
        cells.push({ pts: poly([[ix, iy], P[1][j], P[1][j2]]), ring: 0 })
        continue
      }
      const a = P[i][j]
      const b = P[i][j2]
      const c = P[i + 1][j2]
      const d = P[i + 1][j]
      segs.push(line([a, b]))
      if (split && i === last && i >= 2) {
        // two triangles along a random diagonal
        if (rand() < 0.5) {
          cells.push({ pts: poly([a, b, c]), ring: i }, { pts: poly([a, c, d]), ring: i })
          segs.push(line([a, c]))
        } else {
          cells.push({ pts: poly([a, b, d]), ring: i }, { pts: poly([b, c, d]), ring: i })
          segs.push(line([b, d]))
        }
      } else cells.push({ pts: poly([a, b, c, d]), ring: i })
    }
  }

  const out = []
  for (const cell of cells) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let cx = 0
    let cy = 0
    for (const [x, y] of cell.pts) {
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      cx += x
      cy += y
    }
    cx /= cell.pts.length
    cy /= cell.pts.length
    // clip the box to the viewport (the polygon may extend past it; clip-path handles the rest)
    const bx = Math.max(0, Math.floor(minX))
    const by = Math.max(0, Math.floor(minY))
    const bw = Math.min(w, Math.ceil(maxX)) - bx
    const bh = Math.min(h, Math.ceil(maxY)) - by
    if (bw < 2 || bh < 2) continue
    out.push({ ...cell, cx, cy, bx, by, bw, bh, k: Math.min(1, Math.hypot(cx - ix, cy - iy) / R) })
  }
  return {
    R,
    cells: out,
    cracks: { rays: angles.map((_, j) => line(P.map((row) => row[j]))), rings: segs },
  }
}
