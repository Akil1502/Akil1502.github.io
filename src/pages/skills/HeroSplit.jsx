import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import SplitText from '../../components/SplitText'
import { useReveal } from '../../hooks/useReveal'
import { profile } from '../../data/resume'
import { CORE_COUNT, AI_COUNT, CONCEPTS, pad2 } from './runes'
import { storm, SPLIT_AT, WELD_AT } from './stormBus'

// I · THE STORM, as a pinned run. The hero sticks while you scroll ~1.2 screens:
//   0.00-0.18  at rest: every line readable, the vortex turning overhead
//   0.18-0.50  SPIN-UP: the hammer whirls on its strap, the vortex opens, the page trembles with the charge
//   0.50       THE SPLIT: a bolt drops out of the vortex eye, through the hammer and down the whole viewport
//              (an SVG bolt drawn OVER the DOM, with a white flash). The hero is cut along the bolt's exact path
//              (two copies, clipped to either side of the same jagged polyline, their cut edges glowing hot) and
//              the halves are blasted apart in 3D, swinging away like doors; the scene answers with shock, debris
//              and a camera hit (storm.splitSeq)
//   0.50-1.00  the halves keep drifting apart with scroll while the camera looks up into the open vortex
// Scrolling back above ~0.38 welds the halves together again (and the next pass cuts a new bolt).
// The second copy is aria-hidden + inert and only visible while the page is split.

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
// layout width (excludes a classic scrollbar), the width of the stage, the shards and the fixed bolt overlay
const viewW = () => document.documentElement.clientWidth || window.innerWidth
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function BoltMark({ className = '' }) {
  return (
    <svg className={`sk-boltmark ${className}`} viewBox="0 0 24 40" aria-hidden="true">
      <path d="M15 1 4 22h7l-3 17 13-24h-7l4-14z" />
    </svg>
  )
}

function Quote({ className = '' }) {
  return (
    <figure className={`quote-card sk-quote ${className}`} data-reveal data-tilt>
      <blockquote>“A tool is only worthy once it ships. These are the ones I reach for, every day.”</blockquote>
      <cite>
        {profile.name} <b>Storm log · 03</b>
      </cite>
    </figure>
  )
}

// The hero content (rendered twice: the real one and the clipped twin used for the split). On phones the quote
// card is hidden here (the pinned stage must fit the screen) and the copy at the end of the run is shown instead.
function HeroCopy({ ready, twin = false }) {
  return (
    <>
      <div className="sk-hero-copy">
        <p className="sk-eyebrow" data-reveal>
          <span className="sk-eyebrow-dot" /> 03 · Skills — God of Thunder
        </p>
        <p className="sk-kicker hero-title" data-lamp>
          <span>I</span> The Storm
        </p>
        <SplitText key={ready ? 'live' : 'wait'} as={twin ? 'div' : 'h1'} className="statement sk-statement" lines={['Forged in ', <span className="hl">production.</span>]} start="top 95%" />
        <p className="sk-lede" data-reveal>
          Ten core technologies, three AI tools and five principles: the working kit of a {profile.title.toLowerCase()} shipping across 5 live enterprise portals.
        </p>
        <ul className="sk-tally" data-reveal aria-label={twin ? undefined : 'Skill counts'}>
          <li>
            <b>{pad2(CORE_COUNT)}</b>
            <span>Core runes</span>
          </li>
          <li>
            <b>{pad2(AI_COUNT)}</b>
            <span>AI tools</span>
          </li>
          <li>
            <b>{pad2(CONCEPTS.length)}</b>
            <span>Principles</span>
          </li>
        </ul>
        <p className="sk-hint" data-reveal>
          <BoltMark />
          <span>
            <span className="sk-hint-fine">Click</span>
            <span className="sk-hint-touch">Tap</span> the open sky to call the lightning
          </span>
        </p>
      </div>

      <Quote />

      <div className="sk-scroll" aria-hidden="true">
        <span className="sk-scroll-line" /> Raise the hammer
      </div>
    </>
  )
}

// --- bolt geometry (allocates only when a bolt is cut, never per frame) ---
// midpoint displacement between two points; pushes the points after `a` (up to and including `b`) into out
function displace(out, ax, ay, bx, by, levels, rough) {
  const n = 1 << levels
  const xs = new Float32Array(n + 1)
  const ys = new Float32Array(n + 1)
  xs[0] = ax
  ys[0] = ay
  xs[n] = bx
  ys[n] = by
  const len = Math.hypot(bx - ax, by - ay) || 1
  const px = -(by - ay) / len
  const py = (bx - ax) / len
  let step = n
  let amp = len * rough
  while (step > 1) {
    const half = step / 2
    for (let i = half; i < n; i += step) {
      const o = (Math.random() * 2 - 1) * amp
      xs[i] = (xs[i - half] + xs[i + half]) / 2 + px * o
      ys[i] = (ys[i - half] + ys[i + half]) / 2 + py * o
    }
    amp *= 0.55
    step = half
  }
  for (let i = 1; i <= n; i++) out.push(xs[i], ys[i])
}

const toD = (pts, dy = 0) => {
  let d = ''
  for (let i = 0; i < pts.length; i += 2) d += `${i ? 'L' : 'M'}${pts[i].toFixed(1)} ${(pts[i + 1] + dy).toFixed(1)}`
  return d
}

// The page-splitting bolt in viewport px: from above the top edge, through the vortex eye and the hammer head
// (when they are on screen), through the headline, out of the bottom edge. Returns { main, branches }.
function cutBolt(W, H, title) {
  const narrow = W < 960
  const sc = storm.screen
  // the cut point: through the right half of the headline (the bolt must slice the words)
  let cx = W * 0.4
  let cy = H * 0.5
  if (title && title.width > 0 && title.bottom > 0 && title.top < H) {
    cx = title.left + title.width * (narrow ? 0.56 : 0.7)
    cy = title.top + title.height * 0.62
  }
  const onX = (x) => x > W * 0.2 && x < W * 0.85
  const ex = sc && onX(sc.ex) ? sc.ex : W * (narrow ? 0.6 : 0.58)
  const ctrl = [[ex + (Math.random() - 0.5) * 40, -40]]
  // through the vortex eye and the hammer head when they are on screen ABOVE the cut (the whirling head can be
  // anywhere on its orbit; the headline always wins)
  if (sc && onX(sc.ex) && sc.ey > 24 && sc.ey < cy - 60) ctrl.push([sc.ex, sc.ey])
  if (sc && sc.ok && onX(sc.hx) && sc.hy > 30 && sc.hy < cy - 60 && (!ctrl[1] || sc.hy > ctrl[1][1] + 30)) ctrl.push([sc.hx, sc.hy])
  ctrl.push([cx, cy])
  ctrl.push([cx - W * (narrow ? 0.12 : 0.07) + (Math.random() - 0.5) * W * 0.05, H + 40])
  // keep the bolt travelling downward
  const pts = []
  let last = ctrl[0]
  pts.push(last[0], last[1])
  for (let i = 1; i < ctrl.length; i++) {
    const c = ctrl[i]
    if (c[1] <= last[1] + 20) continue
    const segLen = c[1] - last[1]
    displace(pts, last[0], last[1], c[0], c[1], segLen > H * 0.35 ? 5 : 4, 0.16)
    last = c
  }
  // forks: 2-4 branches leaving the main channel, heading down and outward
  const branches = []
  const nb = narrow ? 2 : 4
  const count = pts.length / 2
  for (let b = 0; b < nb; b++) {
    const k = Math.floor((0.15 + Math.random() * 0.65) * (count - 1))
    const sx = pts[k * 2]
    const sy = pts[k * 2 + 1]
    const side = b % 2 ? 1 : -1
    const ang = Math.PI / 2 + side * (0.45 + Math.random() * 0.55)
    const len = H * (0.07 + Math.random() * 0.13)
    const br = [sx, sy]
    displace(br, sx, sy, sx + Math.cos(ang) * len, sy + Math.sin(ang) * len, 3, 0.28)
    branches.push(br)
  }
  return { main: pts, branches }
}

export default function HeroSplit({ ready = true, flashRef }) {
  const sec = useReveal({ selector: '[data-reveal]', y: 26, stagger: 0.1, start: 'top 90%', delay: 0.35 })
  const stage = useRef(null)
  const shardA = useRef(null)
  const shardB = useRef(null)
  const bolt = useRef(null)
  const readyRef = useRef(ready)
  readyRef.current = ready

  useEffect(() => {
    const host = sec.current
    const st = stage.current
    const A = shardA.current
    const B = shardB.current
    const svg = bolt.current
    if (!host || !st || !A || !B || !svg) return
    const reduced = reducedMotion()
    const seams = [A.querySelector('.sk-seam'), B.querySelector('.sk-seam')]
    const boltPaths = svg.querySelectorAll('path')
    const kick = { v: 0 }
    const shake = { v: 0 }
    let split = false
    let kickTw = null
    let tl = null
    let last = ''
    let lastB = ''
    let lastOp = -1
    let stageH = st.offsetHeight
    let cutMain = null

    const applyClip = (main) => {
      cutMain = main
      const r = st.getBoundingClientRect()
      const dy = -r.top
      const h = st.offsetHeight
      const n = main.length
      let left = `polygon(-60px -60px, ${main[0].toFixed(1)}px -60px`
      let right = `polygon(${main[0].toFixed(1)}px -60px`
      for (let i = 0; i < n; i += 2) {
        const seg = `, ${main[i].toFixed(1)}px ${(main[i + 1] + dy).toFixed(1)}px`
        left += seg
        right += seg
      }
      const w = viewW()
      left += `, ${main[n - 2].toFixed(1)}px ${h + 60}px, -60px ${h + 60}px)`
      right += `, ${main[n - 2].toFixed(1)}px ${h + 60}px, ${w + 60}px ${h + 60}px, ${w + 60}px -60px)`
      A.style.clipPath = left
      B.style.clipPath = right
      const d = toD(main, dy)
      seams.forEach((s) => {
        if (!s) return
        s.setAttribute('viewBox', `0 0 ${w} ${h}`)
        s.querySelectorAll('path').forEach((p) => p.setAttribute('d', d))
      })
    }

    const doSplit = (visible) => {
      split = true
      tl?.kill()
      kickTw?.kill()
      const W = viewW()
      const H = window.innerHeight
      const title = A.querySelector('.sk-statement')?.getBoundingClientRect()
      const { main, branches } = cutBolt(W, H, title)
      applyClip(main)
      B.style.visibility = 'visible'
      storm.splitLoud = visible && !reduced
      storm.splitSeq++
      if (!visible || reduced) {
        kick.v = 1
        return
      }
      // the bolt over the DOM: the leader races down, then the return stroke flickers out
      let d = toD(main)
      for (const b of branches) d += toD(b)
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
      boltPaths.forEach((p) => p.setAttribute('d', d))
      const core = boltPaths[boltPaths.length - 1]
      const len = core.getTotalLength ? core.getTotalLength() : 4000
      tl = gsap.timeline()
      tl.set(svg, { opacity: 1 })
      tl.fromTo(boltPaths, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration: 0.11, ease: 'none' }, 0)
      tl.to(svg, { keyframes: { opacity: [1, 0.3, 1, 0.55, 1, 0.2, 0.7, 0], easeEach: 'none' }, duration: 0.62, ease: 'none' }, 0.11)
      const fl = flashRef?.current
      // a real strike: an instant peak that falls off fast, so the bolt (drawn above the flash) reads through it
      if (fl) tl.fromTo(fl, { opacity: 0.85 }, { opacity: 0, duration: 0.6, ease: 'power3.out' }, 0.1)
      tl.call(() => seams.forEach((s) => s && (s.classList.remove('is-hot', 'is-weld'), void s.getBoundingClientRect(), s.classList.add('is-hot'))), null, 0.1)
      kickTw = gsap.fromTo(kick, { v: 0 }, { v: 1, duration: 1.15, ease: 'expo.out', delay: 0.1 })
      gsap.fromTo(shake, { v: 1 }, { v: 0, duration: 0.6, ease: 'power2.out', delay: 0.1 })
    }

    const doWeld = () => {
      split = false
      tl?.kill()
      kickTw?.kill()
      gsap.set(svg, { opacity: 0 })
      kickTw = gsap.to(kick, {
        v: 0,
        duration: reduced ? 0.01 : 0.6,
        ease: 'power3.inOut',
        onComplete: () => {
          if (split) return
          A.style.clipPath = ''
          B.style.clipPath = ''
          B.style.visibility = 'hidden'
          cutMain = null
          storm.weldSeq++
          seams.forEach((s) => s && (s.classList.remove('is-hot', 'is-weld'), void s.getBoundingClientRect(), s.classList.add('is-weld')))
        },
      })
    }

    const tick = () => {
      const r = host.getBoundingClientRect()
      const vh = window.innerHeight
      const lead = Math.max(0, stageH - vh)
      // a stage taller than the viewport (phones, short laptops) scrolls through first, then sticks by its bottom
      const top = `${-lead}px`
      if (st.style.top !== top) st.style.top = top
      const run = Math.max(1, r.height - vh - lead)
      const p = Math.min(1, Math.max(0, (-r.top - lead) / run))
      storm.heroP = p
      // reduced motion: no cut, the hero simply fades as the run is scrolled
      if (readyRef.current && !reduced) {
        if (!split && p >= SPLIT_AT) doSplit(r.bottom > vh * 0.6)
        else if (split && p < WELD_AT) doWeld()
      }
      const W = viewW()
      const k = kick.v
      storm.split = k
      const s = smooth(SPLIT_AT, 0.98, p)
      // tension before the strike: the whole hero trembles with the charge
      const tension = reduced ? 0 : smooth(0.24, SPLIT_AT, p) * (1 - k)
      const j = (tension * tension * 2.2 + shake.v * 9) * (reduced ? 0 : 1)
      const jx = j ? (Math.random() - 0.5) * j : 0
      const jy = j ? (Math.random() - 0.5) * j : 0
      let tA
      let tB
      if (reduced || k < 0.0005) {
        tA = jx || jy ? `translate3d(${jx.toFixed(1)}px, ${jy.toFixed(1)}px, 0)` : ''
        tB = ''
      } else {
        const fx = k * (0.06 + s * 0.5)
        const fy = k * (0.015 + s * 0.12)
        const rz = k * (2.2 + s * 7)
        const ry = k * (9 + s * 34)
        tA = `translate3d(${(-fx * W + jx).toFixed(1)}px, ${(fy * vh + jy).toFixed(1)}px, 0) rotateY(${ry.toFixed(2)}deg) rotate(${(-rz).toFixed(2)}deg)`
        tB = `translate3d(${(fx * W * 1.1 - jx).toFixed(1)}px, ${(fy * vh * 1.4 - jy).toFixed(1)}px, 0) rotateY(${(-ry * 1.1).toFixed(2)}deg) rotate(${(rz * 1.2).toFixed(2)}deg)`
      }
      if (tA !== last) {
        A.style.transform = tA
        last = tA
      }
      if (tB !== lastB) {
        B.style.transform = tB
        lastB = tB
      }
      const op = reduced ? 1 - smooth(0.4, 0.9, p) : 1 - smooth(0.62, 0.95, p) * k
      if (Math.abs(op - lastOp) > 0.004) {
        A.style.opacity = B.style.opacity = op.toFixed(3)
        lastOp = op
      }
    }

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            stageH = st.offsetHeight
            if (cutMain) applyClip(cutMain)
          })
        : null
    ro?.observe(st)
    gsap.ticker.add(tick)
    return () => {
      gsap.ticker.remove(tick)
      ro?.disconnect()
      tl?.kill()
      kickTw?.kill()
      gsap.killTweensOf(shake)
      storm.heroP = 0
      storm.split = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <section ref={sec} className="section sk-hero" data-section="skills-hero">
      <div ref={stage} className="sk-hero-stage">
        <div ref={shardA} className="sk-shard sk-shard-a">
          <HeroCopy ready={ready} />
          <svg className="sk-seam" aria-hidden="true" preserveAspectRatio="none">
            <path className="sk-seam-glow" />
            <path className="sk-seam-core" />
          </svg>
        </div>
        <div ref={shardB} className="sk-shard sk-shard-b" aria-hidden="true" inert>
          <HeroCopy ready={ready} twin />
          <svg className="sk-seam" aria-hidden="true" preserveAspectRatio="none">
            <path className="sk-seam-glow" />
            <path className="sk-seam-core" />
          </svg>
        </div>
      </div>
      <div className="sk-hero-run">
        <Quote className="sk-quote-flow" />
      </div>
      <svg ref={bolt} className="sk-bolt" aria-hidden="true" preserveAspectRatio="none">
        <path className="sk-bolt-glow" />
        <path className="sk-bolt-halo" />
        <path className="sk-bolt-core" />
      </svg>
    </section>
  )
}
