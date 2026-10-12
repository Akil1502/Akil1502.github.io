import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import { registerOverlay } from './controller'
import Emblem from '../components/Emblem'
import { PAGES } from '../data/heroes'
import { fx, fireShock, recentPointerDown } from '../fx/fxState'
import { buildShatter } from '../fx/shatter'

// G1 · Shatter-portal transition.
// cover(page):  the click point cracks (light races along the fractures, the canvas fires a shock ripple), the
//               screen — a snapshot of the live 3D frame cut into ~40 clip-path shards — breaks away and tumbles
//               toward the camera and past it, while the destination hero's colour floods in from the impact point
//               and a CSS-3D warp tunnel (rings + star streaks) rushes at the viewer. The section name assembles
//               out of glass fragments flying in from depth, locks with a 3D shockwave ring + impact.
// reveal():     the title fragments blast outward past the camera, a jagged portal tears open from the centre
//               onto the new page while the canvas decelerates out of warp speed (fx.warp) with a ripple + flash.
// Reduced motion: a plain colour fade with the title card. Same API as before: registerOverlay({ cover, reveal }).
const SVGNS = 'http://www.w3.org/2000/svg'
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/#'
const IRIS_N = 60

export default function TransitionOverlay() {
  const root = useRef(null)
  const bg = useRef(null)
  const bloom = useRef(null)
  const tunnel = useRef(null)
  const shardsHost = useRef(null)
  const cracks = useRef(null)
  const burst = useRef(null)
  const center = useRef(null)
  const name = useRef(null)
  const label = useRef(null)
  const emblemWrap = useRef(null)
  const ring = useRef(null)
  const shock = useRef(null)
  const rim = useRef(null)

  useEffect(() => {
    const el = root.current
    const html = document.documentElement
    const reducedQ = window.matchMedia('(prefers-reduced-motion: reduce)')
    const lite = window.innerWidth < 760 || window.matchMedia('(pointer: coarse)').matches
    const canPath = typeof CSS !== 'undefined' && CSS.supports?.('clip-path', 'path(evenodd, "M0 0H1V1Z")')
    let tl = null
    let token = 0
    let snapUrl = null
    let frags = []
    let shards = []
    let failsafe = 0
    const irisJit = new Float32Array(IRIS_N)
    const rimPolys = Array.from(rim.current.querySelectorAll('polygon'))

    // ---------- CSS-3D warp tunnel (built once, animated only while a transition runs) ----------
    const RINGS = lite ? 5 : 8
    const STARS = lite ? 16 : 36
    const PERSP = 700
    const FAR = -4200
    const tun = { speed: 0, phase: 0, alpha: 0, running: false }
    const tunnelEls = []
    {
      const host = tunnel.current
      const span = Math.min(window.innerWidth, window.innerHeight) * 0.5
      for (let k = 0; k < RINGS; k++) {
        const n = document.createElement('i')
        n.className = 'tr-tring'
        host.appendChild(n)
        tunnelEls.push({ n, ring: true, off: k / RINGS, rate: 1, len: 0 })
      }
      for (let k = 0; k < STARS; k++) {
        const n = document.createElement('i')
        n.className = 'tr-star'
        const phi = Math.random() * Math.PI * 2
        const rho = span * (0.25 + Math.pow(Math.random(), 0.7) * 1.1)
        const len = 160 + Math.random() * 380
        n.style.width = `${len.toFixed(0)}px`
        host.appendChild(n)
        tunnelEls.push({ n, ring: false, off: Math.random(), rate: 1.2 + Math.random() * 0.9, len, x: Math.cos(phi) * rho, y: Math.sin(phi) * rho, phi })
      }
    }
    const tunnelTick = (_t, dms) => {
      const dt = Math.min((dms || 16) / 1000, 0.05)
      tun.phase += dt * tun.speed
      for (const t of tunnelEls) {
        const near = PERSP - 40 - t.len
        const u = (t.off + tun.phase * t.rate) % 1
        const z = FAR + u * (near - FAR)
        const o = Math.min(1, (z - FAR) / 1600) * tun.alpha
        t.n.style.opacity = o.toFixed(3)
        t.n.style.transform = t.ring
          ? `translate(-50%, -50%) translateZ(${z.toFixed(0)}px)`
          : `translate3d(${t.x.toFixed(0)}px, ${t.y.toFixed(0)}px, ${z.toFixed(0)}px) rotateZ(${t.phi.toFixed(3)}rad) rotateY(-90deg)`
      }
    }
    const startTunnel = () => {
      if (tun.running) return
      tun.running = true
      gsap.ticker.add(tunnelTick)
    }
    const stopTunnel = () => {
      if (!tun.running) return
      tun.running = false
      gsap.ticker.remove(tunnelTick)
      tun.speed = 0
      tun.alpha = 0
      for (const t of tunnelEls) t.n.style.opacity = '0'
    }

    // ---------- helpers ----------
    const ghosts = () => name.current.querySelectorAll('.tr-ghost')
    // opt-in hook for frame-accurate captures (scripts set window.__trDebug = 'pause' and seek the timeline)
    const debugHook = (t, phase) => {
      if (!window.__trDebug) return
      window.__trTL = t
      window.__trPhase = phase
      if (window.__trDebug === 'pause') t.pause()
    }
    const revokeSnap = () => {
      if (snapUrl) URL.revokeObjectURL(snapUrl)
      snapUrl = null
      shardsHost.current?.style.removeProperty('--tr-snap')
    }
    const clearShards = () => {
      shards.forEach((s) => s.el.remove())
      shards = []
      if (shardsHost.current) shardsHost.current.style.visibility = 'hidden'
      revokeSnap()
    }
    const clearCracks = () => {
      const svg = cracks.current
      while (svg.firstChild) svg.removeChild(svg.firstChild)
      svg.style.opacity = '1'
    }
    const scramble = (node, text, duration) => {
      const o = { p: 0 }
      return gsap.to(o, {
        p: 1,
        duration,
        ease: 'none',
        onUpdate: () => {
          const n = Math.floor(o.p * text.length)
          let s = text.slice(0, n)
          for (let i = n; i < text.length; i++) s += text[i] === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0]
          node.textContent = s
        },
        onComplete: () => (node.textContent = text),
      })
    }

    // title = the section name cut into glass fragments (each glyph is drawn 2–3 times, every copy clipped to one
    // band of the glyph box with slanted cuts that share their end points, so the bands tile the glyph exactly)
    const buildTitle = (title) => {
      const host = name.current
      host.textContent = ''
      frags = []
      const pieces = lite ? 2 : 3
      for (const ch of Array.from(title)) {
        const box = document.createElement('span')
        box.className = 'tr-ch'
        if (ch === ' ') {
          box.textContent = ' '
          host.appendChild(box)
          continue
        }
        const ghost = document.createElement('span')
        ghost.className = 'tr-ghost'
        ghost.textContent = ch
        box.appendChild(ghost)
        const cuts = [-40]
        for (let c = 1; c < pieces; c++) {
          const base = (c / pieces) * 100
          cuts.push([base + (Math.random() - 0.5) * 22, base + (Math.random() - 0.5) * 22])
        }
        cuts.push(140)
        for (let c = 0; c < pieces; c++) {
          const top = cuts[c]
          const bot = cuts[c + 1]
          const tl_ = Array.isArray(top) ? top[0] : top
          const tr_ = Array.isArray(top) ? top[1] : top
          const bl = Array.isArray(bot) ? bot[0] : bot
          const br = Array.isArray(bot) ? bot[1] : bot
          const f = document.createElement('span')
          f.className = 'tr-frag'
          f.textContent = ch
          f.style.clipPath = `polygon(-30% ${tl_.toFixed(1)}%, 130% ${tr_.toFixed(1)}%, 130% ${br.toFixed(1)}%, -30% ${bl.toFixed(1)}%)`
          box.appendChild(f)
          frags.push(f)
        }
        host.appendChild(box)
      }
    }

    const paint = (page) => {
      // remember the outgoing page's colours for the glass fallback before the theme switches
      const cs = getComputedStyle(html)
      el.style.setProperty('--tr-old-bg', cs.getPropertyValue('--bg').trim() || '#07060a')
      el.style.setProperty('--tr-old-bg2', cs.getPropertyValue('--bg-2').trim() || '#120609')
      el.style.setProperty('--tr-a', page.theme.primary)
      el.style.setProperty('--tr-b', page.theme.bg2)
      el.style.setProperty('--tr-c', page.theme.accent)
      el.style.setProperty('--tr-d', page.theme.accent2)
      el.style.setProperty('--tr-bg', page.theme.bg)
      el.style.setProperty('--tr-font', page.theme.heroFont)
      // the section's own name is the title card (HOME, ABOUT, … PROJECTS); the hero lives on in colours + emblem
      const title = page.label.toUpperCase()
      el.style.setProperty('--tr-len', String(Math.max(4, title.length)))
      buildTitle(title)
      label.current.dataset.text = `SECTION ${String(PAGES.indexOf(page) + 1).padStart(2, '0')} / ${String(PAGES.length).padStart(2, '0')}`
      label.current.textContent = ''
      emblemWrap.current.dataset.emblem = page.emblem
      emblemWrap.current.querySelectorAll('.tr-emblem').forEach((n) => (n.style.display = n.dataset.id === page.emblem ? 'block' : 'none'))
    }

    const drawCracks = (geo, W, H) => {
      clearCracks()
      const svg = cracks.current
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
      const glow = document.createElementNS(SVGNS, 'g')
      glow.setAttribute('class', 'tr-crack-glow')
      const core = document.createElementNS(SVGNS, 'g')
      core.setAttribute('class', 'tr-crack-core')
      const rays = []
      const segs = []
      const add = (d, isRay) => {
        for (const g of [glow, core]) {
          const p = document.createElementNS(SVGNS, 'path')
          p.setAttribute('d', d)
          if (isRay) {
            p.setAttribute('pathLength', '1')
            p.setAttribute('class', 'tr-crack-ray')
            rays.push(p)
          } else {
            p.setAttribute('class', 'tr-crack-seg')
            segs.push(p)
          }
          g.appendChild(p)
        }
      }
      for (const ray of geo.cracks.rays) add('M' + ray.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L'), true)
      for (const seg of geo.cracks.rings) add('M' + seg.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L'), false)
      svg.appendChild(glow)
      svg.appendChild(core)
      return { rays, segs }
    }

    const makeShards = (geo, W, H) => {
      clearShards()
      const host = shardsHost.current
      const frag = document.createDocumentFragment()
      shards = geo.cells.map((c) => {
        const d = document.createElement('div')
        d.className = 'tr-shard'
        const pts = c.pts.map(([x, y]) => `${(x - c.bx).toFixed(1)}px ${(y - c.by).toFixed(1)}px`).join(',')
        d.style.cssText =
          `left:${c.bx}px;top:${c.by}px;width:${c.bw}px;height:${c.bh}px;clip-path:polygon(${pts});` +
          `background-size:${W}px ${H}px;background-position:${-c.bx}px ${-c.by}px;` +
          `transform-origin:${(c.cx - c.bx).toFixed(1)}px ${(c.cy - c.by).toFixed(1)}px`
        const s = document.createElement('i')
        s.className = 'tr-sheen'
        s.style.setProperty('--sa', `${(Math.random() * 180) | 0}deg`)
        d.appendChild(s)
        frag.appendChild(d)
        return { el: d, sheen: s, c }
      })
      host.appendChild(frag)
    }

    const drawIris = (r, time) => {
      const W = window.innerWidth
      const H = window.innerHeight
      const cx = W / 2
      const cy = H / 2
      let d = `M0 0H${W}V${H}H0Z`
      let pts = ''
      for (let i = 0; i < IRIS_N; i++) {
        const a = (i / IRIS_N) * Math.PI * 2
        const rr = Math.max(0, r * (1 + irisJit[i] * 0.1 + Math.sin(a * 7 + time * 26) * 0.025))
        const x = (cx + Math.cos(a) * rr).toFixed(1)
        const y = (cy + Math.sin(a) * rr).toFixed(1)
        d += `${i === 0 ? 'M' : 'L'}${x} ${y}`
        pts += `${x},${y} `
      }
      d += 'Z'
      if (canPath) bg.current.style.clipPath = `path(evenodd, "${d}")`
      for (const p of rimPolys) p.setAttribute('points', pts)
    }

    const resetStage = () => {
      gsap.killTweensOf([bg.current, bloom.current, burst.current, center.current, emblemWrap.current, ring.current, shock.current, label.current, cracks.current, rim.current])
      gsap.set([bg.current, center.current], { opacity: 0 })
      bg.current.style.clipPath = ''
      gsap.set(rim.current, { opacity: 0 })
      gsap.set([burst.current, ring.current, shock.current], { opacity: 0 })
      gsap.set(emblemWrap.current, { opacity: 0 })
      gsap.set(label.current, { opacity: 1 })
    }

    // ---------- cover ----------
    const cover = (page) =>
      new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(failsafe)
          resolve()
        }
        clearTimeout(failsafe)
        if (window.__trDebug !== 'pause') failsafe = setTimeout(finish, 2600)
        tl?.kill()
        token++
        fx.warp = 0
        resetStage()
        paint(page)
        el.classList.add('is-active')
        const W = window.innerWidth
        const H = window.innerHeight

        if (reducedQ.matches) {
          gsap.set(emblemWrap.current, { clearProps: 'transform' })
          label.current.textContent = label.current.dataset.text
          tl = gsap.timeline({ onComplete: finish })
          tl.to(bg.current, { opacity: 1, duration: 0.28, ease: 'power1.out' }).to([center.current, emblemWrap.current], { opacity: 1, duration: 0.22 }, 0.08)
          return
        }

        const hit = recentPointerDown(0.9)
        const ix = hit ? Math.min(W, Math.max(0, hit.downX)) : W / 2
        const iy = hit ? Math.min(H, Math.max(0, hit.downY)) : H / 2
        const geo = buildShatter(W, H, ix, iy, lite ? { rays: 7, rings: [0.16, 0.46, 1.45] } : { rays: 8, rings: [0.12, 0.34, 0.66, 1.4] })
        makeShards(geo, W, H)
        const { rays, segs } = drawCracks(geo, W, H)
        html.classList.add('tr-shattering')

        // a clean copy of the live 3D frame for the glass, then the GL impact (ripple + flash + shake)
        const my = token
        let snapReady = false
        const snap = fx.snapshot ? fx.snapshot(lite ? 0.5 : 0.75) : Promise.resolve(null)
        snap.then((canvas) => {
          if (my !== token) return
          fireShock(ix / W, 1 - iy / H, 0.95)
          fx.flash = Math.max(fx.flash, 0.28)
          window.__portfolioImpulse?.(0.35)
          if (!canvas) {
            snapReady = true
            return
          }
          try {
            canvas.toBlob(
              (blob) => {
                if (my !== token) return
                if (blob) {
                  revokeSnap()
                  snapUrl = URL.createObjectURL(blob)
                  const img = new Image()
                  img.onload = img.onerror = () => {
                    if (my !== token) return
                    shardsHost.current?.style.setProperty('--tr-snap', `url("${snapUrl}")`)
                    snapReady = true
                  }
                  img.src = snapUrl
                } else snapReady = true
              },
              'image/jpeg',
              0.86,
            )
          } catch {
            snapReady = true
          }
        })
        const waitSnap = () => {
          const t0 = performance.now()
          const poll = () => {
            if (my !== token || window.__trDebug === 'pause') return
            if (snapReady || performance.now() - t0 > 220) tl.resume()
            else requestAnimationFrame(poll)
          }
          poll()
        }

        const R = geo.R
        const rnd = Math.random
        gsap.set(burst.current, { x: ix, y: iy, xPercent: -50, yPercent: -50, scale: 0.15, opacity: 1 })
        gsap.set(bloom.current, { x: ix, y: iy, xPercent: -50, yPercent: -50, width: R * 2.3, height: R * 2.3, scale: 0.04, opacity: 0 })
        gsap.set(rays, { attr: { 'stroke-dasharray': 1, 'stroke-dashoffset': 1 } })
        gsap.set(segs, { opacity: 0 })
        gsap.set(shardsHost.current, { visibility: 'hidden' })
        gsap.set(center.current, { opacity: 0 })

        // authored on a 0.95 s grid, played a touch faster so cover + reveal stay within ~1.5 s
        tl = gsap.timeline({ onComplete: finish }).timeScale(1.12)
        debugHook(tl, 'cover')
        // 0.00 — impact: a white-hot burst at the hit point, fractures race outward, the page dims
        tl.to(burst.current, { scale: 2.6, opacity: 0, duration: 0.5, ease: 'expo.out' }, 0)
          .to(rays, { attr: { 'stroke-dashoffset': 0 }, duration: 0.17, ease: 'power2.out', stagger: 0.006 }, 0)
          .to(segs, { opacity: 1, duration: 0.06, stagger: { each: 0.0025, from: 'start' } }, 0.05)
          // 0.14 — the glass lets go (waits for the snapshot, at most ~0.2 s)
          .addPause(0.115, waitSnap)
          .set(shardsHost.current, { visibility: 'visible' }, 0.12)
          .set(bg.current, { opacity: 1 }, 0.12)
          .to(bloom.current, { opacity: 1, duration: 0.12 }, 0.12)
          .to(bloom.current, { scale: 1, duration: 0.75, ease: 'expo.out' }, 0.12)
          .to(cracks.current, { opacity: 0, duration: 0.14 }, 0.25)
          .add(startTunnel, 0.12)
          .fromTo(tun, { speed: 0.05, alpha: 0 }, { speed: 0.6, alpha: 1, duration: 0.8, ease: 'power2.out' }, 0.12)

        for (const s of shards) {
          const c = s.c
          const dx = c.cx - ix
          const dy = c.cy - iy
          const len = Math.hypot(dx, dy) || 1
          const ux = dx / len
          const uy = dy / len
          const push = 0.5 + c.k
          // tension: the cracks open a few px and the glass bulges toward the viewer — light leaks through
          tl.to(s.el, { x: ux * (3 + rnd() * 9), y: uy * (3 + rnd() * 9), z: 18 + rnd() * 70, rotationX: (rnd() - 0.5) * 9, rotationY: (rnd() - 0.5) * 9, duration: 0.13, ease: 'power2.out' }, 0.12)
            // flight: tumble at the camera and past it (z beyond the perspective distance = behind the viewer)
            .to(
              s.el,
              {
                x: ux * (160 + rnd() * 520) * push,
                y: uy * (160 + rnd() * 420) * push - rnd() * 90,
                z: 1180 + rnd() * 700,
                rotationX: (rnd() - 0.5) * 560,
                rotationY: (rnd() - 0.5) * 560,
                rotationZ: (rnd() - 0.5) * 220,
                duration: 0.5 + rnd() * 0.12,
                ease: 'power2.in',
              },
              0.22 + c.k * 0.12 + rnd() * 0.05,
            )
            .to(s.sheen, { opacity: 0.6, duration: 0.15, yoyo: true, repeat: 1, ease: 'sine.inOut' }, 0.26 + rnd() * 0.3)
        }

        // 0.32 — the section name assembles out of glass fragments flying in from depth (and from behind the camera)
        tl.set(center.current, { opacity: 1 }, 0.3)
        tl.fromTo(
          frags,
          {
            z: () => (rnd() < 0.3 ? 1250 + rnd() * 700 : -(1300 + rnd() * 2400)),
            x: function () {
              return (rnd() - 0.5) * W * 1.6
            },
            y: () => (rnd() - 0.5) * H * 1.5,
            rotationX: () => (rnd() - 0.5) * 600,
            rotationY: () => (rnd() - 0.5) * 600,
            rotationZ: () => (rnd() - 0.5) * 300,
            opacity: 0,
          },
          { x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, opacity: 1, duration: 0.5, ease: 'expo.out', stagger: { amount: 0.14, from: 'random' } },
          0.32,
        )
          .fromTo(emblemWrap.current, { z: -2600, rotationY: -540, rotationX: 35, opacity: 0 }, { z: 0, rotationY: 0, rotationX: 0, opacity: 1, duration: 0.6, ease: 'expo.out' }, 0.3)
          // 0.84 — lock: 3D shockwave ring around the title, emblem ring, the seams seal, impact
          .add(() => window.__portfolioImpulse?.(0.45), 0.84)
          .fromTo(shock.current, { scale: 0.25, opacity: 0.95 }, { scale: 3.6, opacity: 0, duration: 0.75, ease: 'expo.out', immediateRender: false }, 0.82)
          .fromTo(ring.current, { scale: 0.2, opacity: 0.9 }, { scale: 3.2, opacity: 0, duration: 0.6, ease: 'expo.out', immediateRender: false }, 0.8)
          .to(ghosts(), { opacity: 1, duration: 0.14, ease: 'power2.out' }, 0.84)
          .add(() => scramble(label.current, label.current.dataset.text, 0.32), 0.62)
          .to({}, { duration: 0.01 }, 0.94)
      })

    // ---------- reveal ----------
    const reveal = () =>
      new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(failsafe)
          stopTunnel()
          el.classList.remove('is-active')
          clearCracks()
          bg.current.style.clipPath = ''
          gsap.set(rim.current, { opacity: 0 })
          resolve()
        }
        clearTimeout(failsafe)
        if (window.__trDebug !== 'pause') failsafe = setTimeout(finish, 2200)
        tl?.kill()
        token++
        html.classList.remove('tr-shattering')
        clearShards()

        if (reducedQ.matches || !el.classList.contains('is-active')) {
          tl = gsap.timeline({ onComplete: finish })
          tl.to([center.current, bg.current], { opacity: 0, duration: 0.3, ease: 'power1.inOut' })
          return
        }

        const W = window.innerWidth
        const H = window.innerHeight
        const rnd = Math.random
        for (let i = 0; i < IRIS_N; i++) irisJit[i] = rnd() * 2 - 1
        const nr = name.current.getBoundingClientRect()
        const ncx = nr.left + nr.width / 2
        const ncy = nr.top + nr.height / 2
        const iris = { r: 0 }
        const Rend = Math.hypot(W, H) * 0.62
        tl = gsap.timeline().timeScale(1.12)
        debugHook(tl, 'reveal')
        // the new page arrives out of warp speed: radial streaks decelerate, a ripple and a flash roll out
        tl.add(() => {
          fireShock(0.5, 0.5, 1)
          fx.flash = Math.max(fx.flash, 0.42)
          window.__portfolioImpulse?.(0.4)
        }, 0)
          .fromTo(fx, { warp: 1 }, { warp: 0, duration: 1.2, ease: 'power2.inOut' }, 0)
          .set(ghosts(), { opacity: 0 }, 0)
        // the title blasts outward past the camera
        frags.forEach((f) => {
          const r = f.getBoundingClientRect()
          const dx = r.left + r.width / 2 - ncx
          const dy = r.top + r.height / 2 - ncy + (rnd() - 0.5) * 40
          const len = Math.hypot(dx, dy) || 1
          const k = len / Math.max(1, nr.width / 2)
          const t0 = Math.min(1, k) * 0.07 + rnd() * 0.03
          tl.to(f, { x: (dx / len) * (14 + rnd() * 26), y: (dy / len) * (10 + rnd() * 22), z: 60 + rnd() * 140, rotationX: (rnd() - 0.5) * 50, rotationY: (rnd() - 0.5) * 50, duration: 0.09, ease: 'power2.out' }, t0)
          tl.to(
            f,
            {
              x: (dx / len) * (120 + rnd() * 380),
              y: (dy / len) * (90 + rnd() * 260) + (rnd() - 0.5) * 260,
              z: 1150 + rnd() * 900,
              rotationX: (rnd() - 0.5) * 720,
              rotationY: (rnd() - 0.5) * 720,
              rotationZ: (rnd() - 0.5) * 360,
              duration: 0.42 + rnd() * 0.1,
              ease: 'power1.in',
            },
            t0 + 0.09,
          )
        })
        tl.to(emblemWrap.current, { z: 1500, rotationY: 200, rotationX: -30, duration: 0.42, ease: 'power3.in' }, 0)
          .to(label.current, { opacity: 0, duration: 0.18 }, 0)
          .to(tun, { speed: 2.4, duration: 0.3, ease: 'power2.in' }, 0)
          // a jagged portal tears open from the centre onto the new page
          .set(rim.current, { opacity: 1 }, 0.04)
          .to(
            iris,
            {
              r: Rend,
              duration: 0.6,
              ease: 'power1.in',
              onUpdate: () => drawIris(iris.r, performance.now() / 1000),
            },
            0.04,
          )
          .to(rim.current, { opacity: 0, duration: 0.12 }, 0.56)
          .add(finish, 0.7)
        if (!canPath) tl.to(bg.current, { opacity: 0, duration: 0.5, ease: 'power2.in' }, 0.1)
      })

    const unregister = registerOverlay({ cover, reveal })
    return () => {
      unregister()
      tl?.kill()
      clearTimeout(failsafe)
      stopTunnel()
      clearShards()
      html.classList.remove('tr-shattering')
      tunnelEls.forEach((t) => t.n.remove())
      fx.warp = 0
    }
  }, [])

  return (
    <div ref={root} className="tr" aria-hidden="true">
      <div ref={bg} className="tr-bg">
        <div className="tr-flood" />
        <div ref={bloom} className="tr-bloom" />
        <div className="tr-tunnel-wrap">
          <div ref={tunnel} className="tr-tunnel" />
        </div>
      </div>
      <svg ref={rim} className="tr-rim" width="100%" height="100%" preserveAspectRatio="none">
        <polygon className="tr-rim-glow" points="" />
        <polygon className="tr-rim-core" points="" />
        <polygon className="tr-rim-spark" points="" />
      </svg>
      <div ref={shardsHost} className="tr-shards" />
      <svg ref={cracks} className="tr-cracks" width="100%" height="100%" preserveAspectRatio="none" />
      <div ref={burst} className="tr-burst" />
      <div ref={center} className="tr-center">
        <div ref={emblemWrap} className="tr-emblem-wrap">
          <span ref={ring} className="tr-ring" />
          {PAGES.map((p) => (
            <span key={p.id} className="tr-emblem" data-id={p.emblem}>
              <Emblem id={p.emblem} size={120} />
            </span>
          ))}
        </div>
        <div className="tr-name-wrap">
          <span ref={shock} className="tr-shock" />
          <h2 ref={name} className="tr-name">
            HOME
          </h2>
        </div>
        <p ref={label} className="tr-label" />
      </div>
    </div>
  )
}
