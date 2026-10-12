import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import Shield from './Shield'
import ImpactFX from './ImpactFX'
import LightTrail from './LightTrail'
import ShieldEchoes from './ShieldEchoes'
import { HaloRays } from './Atmosphere'
import { makeShieldMaterials } from './shieldGeometry'
import { warp, resetWarp } from './warpState'
import { scroll, clamp, lerp, smoothstep } from '../../../three/scrollStore'
import { WAYPOINTS, SHIELD_EVENT, FOCUS, SWEEP, sweepEase } from '../choreo'
import { prefersReduced } from '../parts'

/* ------------------------------------------------------------------------------------------------
 * SHIELD THROW → SHIELD STORM — one shield, one flight path, scrubbed by the scroll, flown in true depth.
 *
 * Every frame the rig measures the DOM waypoints (choreo.js) and converts each into
 *   - a world position + radius (the DOM slot mapped onto the z = 0 plane, like useAnchor), and
 *   - a scroll window [enter, exit] during which the shield sits on it (the moment the slot crosses the
 *     focus line; sticky stages are scrubbed by their pin progress instead).
 * The scroll position then picks "at waypoint i" or "flying i → i+1, t", which gives the pose.
 * DEPTH: every flight bows through z — alternately diving deep into the haze and swinging out at the lens
 * (SEG_DEPTH). The lens-ward swings grow with the scroll speed (fling it and it comes at you; stop and it
 * settles back toward the page plane so nothing big hangs over the text), and z rides a spring, so the
 * shield overshoots and settles like a thrown object.
 * IMPACTS: crossing a hit waypoint fires camera impulse, sparks, shockwave, flash, a wobble and a DOM
 * event; crossing the timeline's rail mid-flight slices it (sparks + DOM 'slice' event).
 * LIGHT TRAIL: a red / white / blue ribbon of light streams behind the shield whenever it moves fast.
 * STORM: echo shields (ShieldEchoes) rush in past the lens on arrival and merge into the shield; a click
 * or a full-warp scroll throws a volley that ricochets off the frame edges in depth and comes home.
 * SPLIT SWEEP: when "What I stand for." pins, the shield climbs off the top and slices straight down the
 * whole screen (its trail is the blade); CodeSection parts the page along the cut (SWEEP in choreo.js).
 * WARP: the scroll speed drives the warp amount shared with the star tunnel and the DOM overlay.
 * Reduced motion: no storm, sweep, warp or trail; the shield still travels its path calmly.
 * ---------------------------------------------------------------------------------------------- */

const TAU = Math.PI * 2
const STAR_STEP = TAU / 5
const FOLLOW = 0.9
const INSPECT_MAX = 1.15 // rad, how far the inspection stage turns the shield (~66°)
const HIT_HOLD = 0.06 // fraction of the viewport height a hit target holds the shield on each side of its focus line
const HIT_HOLD_MOBILE = 0.19
// mid-flight depth bow per segment (waypoint i → i+1): + swings out toward the lens (scaled by scroll speed),
// - dives deep into the haze
const SEG_DEPTH = [1.4, 2.8, -6.5, 3.2, -6.5, -8, 2.8, -6, 2.8, 2.2]
const ROAD_FIRST = 2 // wps index of road-0
const ROAD_LAST = 5
const CODE_FIRST = 6

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t) => 1 - (1 - t) * (1 - t)
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3)
const easeInCubic = (t) => t * t * t
const easeOutBack = (t, c = 1.4) => 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2)
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a))

function segEase(a, b, t) {
  if (a === 'rest' && b === 'rest') return lerp(t, easeInOut(t), 0.3)
  if (b === 'rest') return lerp(t, easeOut(t), 0.45)
  return t
}

// IMPACT camera shake (skipped when the visitor prefers reduced motion; REDUCED is read on mount)
let REDUCED = false
function kick(v) {
  if (REDUCED) return
  scroll.impulse = Math.max(scroll.impulse || 0, v)
}

function emit(type, key, extra) {
  window.dispatchEvent(new CustomEvent(SHIELD_EVENT, { detail: { type, key, ...extra } }))
}

function restPose(w, q, t, desktop, out) {
  switch (w.pose) {
    case 'hero':
      out.rx = 0.1
      out.ry = desktop ? -0.36 : -0.12
      break
    case 'inspect':
      out.rx = 0.1 + Math.sin(q * Math.PI) * 0.12
      out.ry = desktop ? Math.sin(q * TAU) * INSPECT_MAX : Math.sin(t * 0.45) * 0.55
      break
    case 'final':
      out.rx = 0.04
      out.ry = 0
      break
    default:
      out.rx = 0
      out.ry = 0
  }
  return out
}

export default function ShieldRig({ tier = 'high', ready }) {
  const { size } = useThree()
  const pos = useRef()
  const scaler = useRef()
  const tilt = useRef()
  const spinner = useRef()
  const rimGlowMat = useRef()
  const fx = useRef()
  const rays = useRef()
  const hit = useRef()
  const trail = useRef()
  const echoes = useRef()

  const segments = tier === 'high' ? 160 : tier === 'medium' ? 112 : 72
  const echoCount = tier === 'high' ? 6 : tier === 'medium' ? 4 : 2
  const trailPoints = tier === 'high' ? 44 : tier === 'medium' ? 34 : 24
  const keyTarget = useMemo(() => new THREE.Object3D(), [])
  const materials = useMemo(() => makeShieldMaterials(tier), [tier])
  useEffect(() => () => materials.dispose(), [materials])

  const wps = useMemo(() => WAYPOINTS.map((w) => ({ ...w, el: null, track: null, sticky: null, x: 0, y: 0, rad: 1, enter: 0, exit: 0, q: 0, ok: false })), [])
  const extra = useRef({ sweepEl: null, headEl: null, railEl: null })
  const st = useRef({
    prevU: null,
    prevPath: null,
    prevSy: 0,
    velSy: null,
    vel: 0,
    spin: 0,
    spinVel: 0,
    introT: -1,
    introDone: false,
    landed: false,
    caught: false,
    glow: 0,
    hover: 0,
    restW: 1,
    rx: 0.1,
    ry: -0.36,
    z: 0,
    zv: 0,
    speedK: 0,
    warp: 0,
    warpHold: 0,
    wob: 0,
    lastVolley: -99,
    sweepT: -1,
    sweepCut: false,
    sweepOut: false,
    sweepArmed: false,
    sweepX: 0,
    railSide: 0,
    trailOn: false,
    px: 0,
    py: 0,
    pz: 0,
    pmx: 0,
    pmy: 0,
    pose: { rx: 0, ry: 0 },
    poseB: { rx: 0, ry: 0 },
    camOff: { x: 0, y: 0, z: 0 },
    main: { x: 0, y: 0, z: 0 },
    view: { cx: 0, cy: 0, camZ: 10, tanHalf: 0.38, aspect: 1.6 },
  })

  // echo → rig callbacks (one object, no per-frame closures)
  const echoCb = useMemo(
    () => ({
      ricochet(x, y, z, dx, dy) {
        fx.current?.burst(x, y, z, { power: 0.55, dirX: dx, dirY: dy, scale: 0.55 })
        kick(0.12)
      },
      absorb() {
        const s = st.current
        s.glow = Math.max(s.glow, 0.75)
        s.spinVel += 5
        s.wob = Math.max(s.wob, 0.1)
        kick(0.07)
      },
      trail(i, x, y, z, w, k) {
        trail.current?.sample(1 + i, x, y, z, w, k)
      },
      idle(i) {
        trail.current?.idle(1 + i)
      },
      reset(i, x, y, z) {
        trail.current?.reset(1 + i, x, y, z)
      },
    }),
    [],
  )

  useEffect(() => {
    REDUCED = prefersReduced()
    scroll.camOffset = st.current.camOff
    return () => {
      scroll.camOffset = { x: 0, y: 0, z: 0 }
      scroll.aboutShieldHover = 0
      scroll.aboutArrive = 0
      scroll.aboutCharge = 0
      resetWarp()
    }
  }, [])

  const onOver = () => {
    scroll.aboutShieldHover = 1
  }
  const onOut = () => {
    scroll.aboutShieldHover = 0
  }
  const onClick = (e) => {
    e.stopPropagation?.()
    const s = st.current
    s.spinVel += 22
    s.glow = Math.max(s.glow, 0.9)
    s.wob = Math.max(s.wob, 0.22)
    kick(0.32)
    const p = pos.current
    const r = scaler.current ? scaler.current.scale.x : 1
    if (p && fx.current) fx.current.burst(p.position.x - r * 0.72, p.position.y + r * 0.62, p.position.z + 0.3, { power: 0.8, dirX: -1, dirY: 0.6, scale: 0.8 })
    // the volley: echoes peel off the shield and ricochet round the frame in depth
    if (!REDUCED && p && echoes.current && !echoes.current.active()) {
      echoes.current.launch('volley', p.position.x, p.position.y, p.position.z, r, s.view)
      s.lastVolley = performance.now() / 1000
    }
    emit('clang', 'shield')
  }

  useFrame((state, rawDt) => {
    const P = pos.current
    if (!P) return
    const s = st.current
    const dt = Math.min(rawDt, 0.05)
    const t = state.clock.elapsedTime
    const cam = state.camera
    const vw = size.width
    const vh = size.height
    const desktop = vw > 960
    const sy = window.scrollY
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))
    const halfH = tanHalf * cam.position.z
    const halfW = halfH * (vw / vh)
    const lagX = scroll.mouse.x * 0.7 * (1 - FOLLOW)
    const lagY = scroll.mouse.y * 0.45 * (1 - FOLLOW)
    const focusPx = vh * FOCUS
    const V = s.view
    V.cx = cam.position.x
    V.cy = cam.position.y
    V.camZ = cam.position.z
    V.tanHalf = tanHalf
    V.aspect = vw / vh

    // ---------------- 0. scroll speed → warp ----------------
    // The rig measures its own scroll speed (px per 60 Hz frame) from the real scroll position every frame.
    // The shared scroll.velocity only changes on scroll events, so after a jump or a scrollbar drag it can stay
    // frozen at its last value and hold the page at warp speed while the visitor is reading.
    if (s.velSy == null) s.velSy = sy
    // (clamped: an instant jump is a blip of warp, a sustained fling is the full jump)
    const frameV = clamp((sy - s.velSy) / Math.max(rawDt * 60, 0.25), -120, 120)
    s.velSy = sy
    s.vel += (frameV - s.vel) * (1 - Math.exp(-rawDt * 14))
    if (Math.abs(s.vel) < 0.01) s.vel = 0
    const vel = s.vel
    const av = Math.abs(vel)
    const spT = REDUCED ? 0 : smoothstep(2, 30, av)
    s.speedK += (spT - s.speedK) * (1 - Math.exp(-dt * (spT > s.speedK ? 8 : 2.2)))
    const wT = REDUCED ? 0 : smoothstep(7, 46, av)
    s.warp += (wT - s.warp) * (1 - Math.exp(-dt * (wT > s.warp ? 6 : 2.4)))
    warp.k = s.warp
    warp.t = performance.now()
    if (av > 1.5) warp.dir = vel > 0 ? 1 : -1
    warp.mx = scroll.mouse.x
    warp.my = scroll.mouse.y

    // ---------------- 1. measure the itinerary ----------------
    let missing = false
    for (let i = 0; i < wps.length; i++) {
      const w = wps[i]
      if (!w.el || !w.el.isConnected) {
        w.el = document.querySelector(`[data-anchor="${w.anchor}"]`)
        w.track = w.el ? w.el.closest('[data-pin-track]') : null
        w.sticky = w.el ? w.el.closest('[data-pin]') : null
      }
      if (!w.el) {
        w.ok = false
        missing = true
        continue
      }
      w.ok = true
      const r = w.el.getBoundingClientRect()
      const cy = r.top + r.height / 2
      w.x = ((r.left + r.width / 2) / vw) * 2 * halfW - halfW + cam.position.x - lagX
      w.y = -((cy / vh) * 2 - 1) * halfH + cam.position.y - lagY
      w.rad = (Math.max(8, Math.min(r.width, r.height)) / vh) * halfH * w.fill
      if (w.track && w.sticky && desktop) {
        const tr = w.track.getBoundingClientRect()
        const sr = w.sticky.getBoundingClientRect()
        const pinStart = sy + tr.top
        const pinEnd = pinStart + Math.max(1, tr.height - sr.height)
        w.q = clamp((sy - pinStart) / (pinEnd - pinStart), 0, 1)
        if (w.pin != null) {
          const mid = pinStart + w.pin * (pinEnd - pinStart)
          const hold = w.kind === 'hit' ? vh * HIT_HOLD : 0
          w.enter = mid - hold
          w.exit = mid + hold
        } else {
          const off = cy - sr.top - focusPx
          w.enter = pinStart + off
          w.exit = pinEnd + off
        }
      } else {
        const trig = sy + cy - vh * (w.focus ?? FOCUS)
        const hold = w.kind === 'rest' ? vh * (w.hold || 0) : vh * (desktop ? HIT_HOLD : HIT_HOLD_MOBILE)
        w.enter = trig - hold
        w.exit = trig + hold
        w.q = clamp((sy - w.enter) / Math.max(1, w.exit - w.enter), 0, 1)
      }
      if (i === 0) w.exit = Math.max(w.exit, vh * (w.hold || 0))
      if (i > 0) {
        const p = wps[i - 1]
        if (w.enter < p.exit + 1) w.enter = p.exit + 1
      }
      if (w.exit < w.enter) w.exit = w.enter
    }
    const X = extra.current
    if (!X.sweepEl || !X.sweepEl.isConnected) X.sweepEl = document.querySelector('[data-anchor="about-sweep"]')
    if (!X.headEl || !X.headEl.isConnected) X.headEl = document.querySelector('[data-anchor="about-sweep-head"]')
    if (!X.railEl || !X.railEl.isConnected) X.railEl = document.querySelector('[data-anchor="about-rail"]')

    const shieldGroup = scaler.current
    if (missing) {
      if (shieldGroup) shieldGroup.visible = false
      if (rays.current?.mesh) rays.current.mesh.visible = false
      s.trailOn = false
      trail.current?.reset(0, 0, 0, 0)
      echoes.current?.stop()
      return
    }
    if (shieldGroup) shieldGroup.visible = true

    // ---------------- 2. where on the itinerary are we ----------------
    const N = wps.length
    let i = 0
    let tt = 0
    let at = true
    if (sy <= wps[0].exit) i = 0
    else if (sy >= wps[N - 1].enter) i = N - 1
    else {
      for (let k = 0; k < N - 1; k++) {
        if (sy >= wps[k].enter && sy <= wps[k].exit) {
          i = k
          break
        }
        if (sy > wps[k].exit && sy < wps[k + 1].enter) {
          i = k
          at = false
          tt = (sy - wps[k].exit) / (wps[k + 1].enter - wps[k].exit)
          break
        }
      }
    }
    const A = wps[i]
    const B = at ? A : wps[i + 1]
    const e = at ? 0 : segEase(A.kind, B.kind, tt)
    const u = at ? i : i + tt
    const fl = at ? 0 : Math.sin(Math.PI * tt)

    // ---------------- 3. position + radius ----------------
    let x = lerp(A.x, B.x, e)
    let y = lerp(A.y, B.y, e)
    let zT = 0
    const dx = B.x - A.x
    const dy = B.y - A.y
    const dl = Math.hypot(dx, dy) || 1
    let rad = lerp(A.rad, B.rad, e) * (1 + fl * 0.05)
    if (!at) {
      const restSwing = A.kind === 'rest' && B.kind === 'rest'
      const longHaul = B.enter - A.exit > vh * 0.9
      if (!desktop && longHaul) {
        const side = i % 2 ? -1 : 1
        x = lerp(x, cam.position.x + side * (halfW - rad * 0.2), fl * 0.85)
        rad *= 1 - fl * 0.25
      } else if (restSwing) {
        x += (-dy / dl) * fl * 0.14 * dl
        y += (dx / dl) * fl * 0.14 * dl
      }
      // true depth: dive into the haze / swing out at the lens (lens-ward swings scale with the scroll speed)
      const bow = SEG_DEPTH[i] ?? 0
      if (!REDUCED) zT = bow < 0 ? bow * fl : bow * fl * (desktop ? 1 : 0.55) * (0.28 + 0.72 * s.speedK)
      else zT = Math.min(0, bow) * 0.25 * fl
    }
    // z rides a slightly under-damped spring: overshoot on the throw, settle on the catch
    const kz = 70
    s.zv += ((zT - s.z) * kz - s.zv * 2 * Math.sqrt(kz) * 0.72) * dt
    s.z += s.zv * dt
    let z = s.z
    if (!at) {
      // never leave the frame (judged at the shield's own depth)
      const hz = tanHalf * (cam.position.z - z)
      const wz = hz * (vw / vh)
      const mx = Math.max(0, wz - rad * (desktop ? 1.1 : 0.2))
      const my = Math.max(0, hz - rad * 1.15 - 0.15)
      x = clamp(x, cam.position.x - mx, cam.position.x + mx)
      y = clamp(y, cam.position.y - my, cam.position.y + my)
    }

    // ---------------- 4. orientation ----------------
    restPose(A, A.q, t, desktop, s.pose)
    restPose(B, B.q, t, desktop, s.poseB)
    let rx = lerp(s.pose.rx, s.poseB.rx, e)
    let ry = s.pose.ry + wrapAngle(s.poseB.ry - s.pose.ry) * e
    rx += (-dy / dl) * 0.5 * fl
    ry += (dx / dl) * 0.5 * fl
    // banking into the depth swing
    rx += clamp(s.zv * 0.035, -0.5, 0.5)
    const restTarget = at && A.kind === 'rest' ? 1 : 0
    s.restW += (restTarget - s.restW) * (1 - Math.exp(-dt * 4))
    const k = 1 - Math.exp(-dt * 5)
    s.hover += ((scroll.aboutShieldHover || 0) - s.hover) * k
    const charge = scroll.aboutCharge || 0
    rx += -scroll.mouse.y * 0.16 * s.restW
    ry += scroll.mouse.x * 0.24 * s.restW
    y += Math.sin(t * 0.8) * 0.045 * s.restW * rad
    // impact wobble (damped)
    s.wob *= Math.exp(-dt * 3.2)
    rx += s.wob * Math.sin(t * 17)
    ry += s.wob * 0.7 * Math.cos(t * 13)

    // ---------------- 5. spin ----------------
    const pathPos = at ? i : i + e
    if (s.prevPath != null && Math.abs(pathPos - s.prevPath) < 1.5) {
      s.spin += (pathPos - s.prevPath) * dl * 2.6
    }
    s.prevPath = pathPos
    if (!at) s.spin += dt * 1.8 * fl
    // flick the shield: the cursor sweeping across it while hovered spins it (torque = r × v)
    const pmx = state.pointer.x * halfW + cam.position.x
    const pmy = state.pointer.y * halfH + cam.position.y
    if (s.hover > 0.5 && !REDUCED) {
      const rxw = pmx - P.position.x
      const ryw = pmy - P.position.y
      const torque = rxw * (pmy - s.pmy) - ryw * (pmx - s.pmx)
      s.spinVel += clamp((torque / Math.max(0.2, rad * rad)) * 9, -6, 6)
    }
    s.pmx = pmx
    s.pmy = pmy
    s.spin += s.spinVel * dt + charge * dt * 3.5 + s.hover * dt * 0.9
    s.spinVel *= Math.exp(-dt * 1.5)
    if (s.restW > 0.5 && Math.abs(s.spinVel) < 0.6 && charge < 0.1) {
      const nearest = Math.round(s.spin / STAR_STEP) * STAR_STEP
      s.spin += (nearest - s.spin) * (1 - Math.exp(-dt * 2.6))
    }

    // ---------------- 6. arrival: the storm, then spin in from off-screen and land with an impact ----------------
    if (s.introT < 0 && ready && scroll.aboutArrive) {
      s.introT = 0
      if (sy > vh * 0.5 || REDUCED) {
        s.introT = 9
        s.landed = true
      } else if (echoes.current) {
        echoes.current.launch('storm', x, y, z, rad, V)
      }
    }
    let ie = 0
    if (s.introT >= 0) {
      s.introT += dt
      ie = s.introT >= 9 ? 1 : easeOutBack(clamp(s.introT / 1.3, 0, 1))
      if (!s.landed && s.introT / 1.3 >= 0.42) {
        s.landed = true
        s.glow = 1
        s.wob = 0.25
        kick(0.48)
        if (fx.current) fx.current.burst(x - rad * 0.95, y + rad * 0.1, 0.3, { power: 1, dirX: -1, dirY: 0.4, scale: 1.05 })
        emit('land', 'hero')
      }
      if (s.introT > 1.3) s.introDone = true
    }
    const away = 1 - ie
    x += away * (halfW * 1.25 + rad)
    y += away * 1.2
    z -= away * 1.5
    const introSpin = -away * away * 26

    // ---------------- 7. the split sweep ("What I stand for.") ----------------
    let sweeping = false
    if (!REDUCED && s.introDone) {
      const codeW = wps[CODE_FIRST]
      let fire = false
      const down = sy > s.prevSy + 0.5
      if (desktop && codeW.track) {
        const q = codeW.q
        if (q <= 0.001) s.sweepArmed = true
        if (s.sweepArmed && down && q > 0.012 && q < 0.3) fire = true
      } else if (X.headEl) {
        const hr = X.headEl.getBoundingClientRect()
        const f = hr.top / vh
        if (f > 0.75) s.sweepArmed = true
        if (s.sweepArmed && down && f < 0.4 && f > -0.4) fire = true
      }
      if (fire && s.sweepT < 0) {
        s.sweepArmed = false
        s.sweepT = 0
        s.spinVel += 34
        let cx = vw / 2
        if (X.sweepEl) {
          const r = X.sweepEl.getBoundingClientRect()
          cx = r.left + r.width / 2
        }
        s.sweepX = cx
        emit('sweep', 'code', { x: cx })
      }
    }
    if (s.sweepT >= 0) {
      s.sweepT += dt
      const zS = desktop ? 1.8 : 1.2
      const hS = tanHalf * (cam.position.z - zS)
      const wS = hS * (vw / vh)
      const radS = hS * (desktop ? 0.22 : 0.3)
      const sx = cam.position.x + ((s.sweepX / vw) * 2 - 1) * wS
      const top = cam.position.y + hS + radS * 1.3
      const bot = cam.position.y - hS - radS * 1.3
      const T = s.sweepT
      const { pre, slice, post } = SWEEP
      let ox
      let oy
      let oz
      let orad
      let w
      if (T < pre) {
        // climb off the top of the frame, swinging toward the lens
        w = easeInCubic(T / pre)
        ox = sx
        oy = top
        oz = zS
        orad = radS
      } else if (T < pre + slice) {
        if (!s.sweepCut) {
          s.sweepCut = true
          kick(0.62)
          s.glow = 1.2
          fx.current?.burst(sx, top - radS * 1.2, zS + 0.2, { power: 1, dirX: 0, dirY: 1, scale: 1.2 })
        }
        const kS = (T - pre) / slice
        w = 1
        ox = sx + Math.sin(kS * Math.PI) * radS * 0.25
        oy = lerp(top, bot, sweepEase(kS))
        oz = zS
        orad = radS
      } else if (T < pre + slice + post) {
        if (!s.sweepOut) {
          s.sweepOut = true
          fx.current?.burst(sx, cam.position.y - hS + 0.3, zS, { power: 0.8, dirX: 0, dirY: 1, scale: 1, sparks: true })
          kick(0.3)
        }
        // come back up from below the frame into the path
        w = 1 - easeOutCubic((T - pre - slice) / post)
        ox = sx
        oy = bot
        oz = zS
        orad = radS
      } else {
        s.sweepT = -1
        s.sweepCut = false
        s.sweepOut = false
        w = 0
        ox = x
        oy = y
        oz = z
        orad = rad
      }
      if (s.sweepT >= 0) {
        sweeping = T >= pre && T < pre + slice
        x = lerp(x, ox, w)
        y = lerp(y, oy, w)
        z = lerp(z, oz, w)
        rad = lerp(rad, orad, w)
        rx = lerp(rx, 0.3, w)
        ry = lerp(ry, 0.95, w)
      }
    }

    // ---------------- 8. impacts ----------------
    const inSweep = s.sweepT >= 0
    if (s.prevU != null && s.introDone) {
      const lo = Math.min(s.prevU, u)
      const hi = Math.max(s.prevU, u)
      if (hi > lo) {
        const gradual = hi - lo < 1.6
        for (let kk = Math.ceil(lo); kk <= Math.floor(hi); kk++) {
          const crossed = (s.prevU < kk && u >= kk) || (s.prevU > kk && u <= kk)
          const w = wps[kk]
          if (!crossed || !w || w.kind !== 'hit') continue
          if (gradual && !inSweep) {
            const from = s.prevU < kk ? wps[kk - 1] : wps[kk + 1]
            const ddx = from ? from.x - w.x : 0
            const ddy = from ? from.y - w.y : 1
            if (fx.current) fx.current.burst(w.x, w.y, 0.35, { power: 1, dirX: ddx, dirY: ddy, scale: Math.max(0.7, Math.min(1.2, w.rad * 1.4)) })
            kick(kk >= CODE_FIRST ? 0.42 : 0.34)
            s.glow = Math.max(s.glow, 0.85)
            s.wob = Math.max(s.wob, 0.2)
            s.spinVel += 6 * Math.sign(u - s.prevU)
            emit('hit', w.key)
          } else emit('mark', w.key)
        }
      }
      if (at && i === N - 1 && !s.caught) {
        s.caught = true
        s.glow = 1.2
        s.wob = 0.24
        kick(0.4)
        if (fx.current) fx.current.burst(x, y, 0.4, { power: 0.9, scale: rad * 1.1, sparks: false })
        emit('catch', 'final')
        // the return: the whole storm rushes past the viewer and home into the caught shield
        if (!REDUCED && !inSweep && echoes.current && !echoes.current.active()) echoes.current.launch('storm', x, y, z, rad, V)
      }
      if (u < N - 1.6) s.caught = false
    }
    s.prevU = u

    // slicing the timeline: the shield crossing the rail mid-flight between two road stops cuts it
    if (X.railEl && !at && i >= ROAD_FIRST && i < ROAD_LAST && s.introDone && !inSweep) {
      const rr = X.railEl.getBoundingClientRect()
      const railX = rr.left + rr.width / 2
      const d = cam.position.z - z
      const scrX = vw / 2 + ((x - cam.position.x) / (tanHalf * d * (vw / vh))) * (vw / 2)
      const scrY = vh / 2 - ((y - cam.position.y) / (tanHalf * d)) * (vh / 2)
      const side = scrX < railX ? -1 : 1
      if (s.railSide && side !== s.railSide && Math.abs(sy - s.prevSy) < vh * 0.5) {
        emit('slice', 'rail', { y: scrY - rr.top })
        fx.current?.burst(x, y, z + 0.1, { power: 0.5, dirX: 0, dirY: 1, scale: 0.55 })
        kick(0.14)
      }
      s.railSide = side
    } else s.railSide = 0

    // ---------------- 9. fast-scroll volley ----------------
    // a sustained jump to full warp shakes loose a volley (rare: it needs ~half a second flat out)
    const now = performance.now() / 1000
    s.warpHold = s.warp > 0.9 ? s.warpHold + dt : 0
    if (!REDUCED && s.introDone && s.warpHold > 0.45 && echoes.current && !echoes.current.active() && now - s.lastVolley > 10 && !inSweep) {
      s.lastVolley = now
      s.warpHold = 0
      echoes.current.launch('volley', x, y, z, rad, V)
    }

    // ---------------- 10. apply ----------------
    s.glow *= Math.exp(-dt * 2.2)
    rad *= 1 + s.hover * 0.025
    P.position.set(x, y, z)
    scaler.current.scale.setScalar(rad)
    s.rx += (rx - s.rx) * (1 - Math.exp(-dt * 10))
    s.ry += wrapAngle(ry - s.ry) * (1 - Math.exp(-dt * 10))
    tilt.current.rotation.set(s.rx, s.ry, 0)
    spinner.current.rotation.z = s.spin + introSpin
    materials.star.emissiveIntensity = 0.02 + s.glow * 1.4 + s.hover * 0.12
    if (rimGlowMat.current) rimGlowMat.current.opacity = Math.min(1, s.glow * 0.85 + s.hover * 0.25 + (sweeping ? 0.6 : 0))

    // light trail (ribbon 0) + the storm echoes (ribbons 1..K)
    const tr = trail.current
    if (tr) {
      const mvd = Math.hypot(x - s.px, y - s.py, z - s.pz)
      const visible = ie > 0.02
      if (!s.trailOn || mvd > halfH * 1.4 || !visible) {
        tr.reset(0, x, y, z)
        s.trailOn = visible
      } else {
        const speed = mvd / Math.max(dt, 1e-3)
        const inten = REDUCED ? 0 : smoothstep(1.4, 7, speed) * (sweeping ? 1.25 : 1)
        const width = rad * (sweeping ? 1.25 : 1.1)
        // long hops (slow frames) are split so the ribbon's length stays a distance, not a frame count
        const steps = inten > 0 ? Math.min(4, Math.max(1, Math.ceil(mvd / 0.35))) : 1
        for (let j = 1; j < steps; j++) {
          const f = j / steps
          tr.sample(0, lerp(s.px, x, f), lerp(s.py, y, f), lerp(s.pz, z, f), width, inten)
        }
        tr.sample(0, x, y, z, width, inten)
      }
    }
    s.px = x
    s.py = y
    s.pz = z
    if (echoes.current) {
      s.main.x = x
      s.main.y = y
      s.main.z = z
      echoes.current.update(dt, s.main, echoCb)
    }
    if (tr) tr.commit(cam, t)

    // ray burst behind the shield: strongest at rest in the hero / finale, faint in flight
    const S = scroll.sections
    const heroVis = S['about-hero']?.visible ?? 1
    const finVis = S['about-final']?.visible ?? 0
    const stage = Math.max(heroVis, finVis)
    if (rays.current?.mesh) {
      const m = rays.current.mesh
      m.visible = Math.abs(y - cam.position.y) < halfH + rad * 2.6 && ie > 0
      m.position.set(x, y, z - 1.6)
      m.scale.setScalar(rad * (4.8 + s.glow * 0.8))
      rays.current.mat.uniforms.uIntensity.value = (0.07 + 0.15 * stage * s.restW + s.glow * 0.16) * ie
    }

    // camera: finale dolly-in, and a push into the tunnel at warp speed
    s.camOff.z += (-0.9 * finVis - 1.3 * s.warp * warp.dir - s.camOff.z) * k
    s.prevSy = sy
  })

  const lightsHigh = tier !== 'low'
  return (
    <>
      <ImpactFX ref={fx} tier={tier} />
      <HaloRays ref={rays} tier={tier} />
      <LightTrail ref={trail} ribbons={1 + echoCount} points={trailPoints} />
      <ShieldEchoes ref={echoes} tier={tier} materials={materials} />
      <group ref={pos}>
        <primitive object={keyTarget} />
        <spotLight position={[-4.5, 5, 6]} target={keyTarget} angle={0.5} penumbra={0.8} intensity={170} distance={22} decay={2} color="#fff3e6" />
        <pointLight position={[-4, 0.6, 1.2]} intensity={lightsHigh ? 38 : 28} distance={12} decay={2} color="#ff2a3a" />
        <pointLight position={[4.2, 1.6, 1.0]} intensity={lightsHigh ? 46 : 32} distance={12} decay={2} color="#3d74ff" />
        {lightsHigh ? <pointLight position={[0.5, -3.5, 4]} intensity={10} distance={12} decay={2} color="#cfdcff" /> : null}
        <group ref={scaler} visible={false}>
          <group ref={tilt}>
            <group ref={spinner}>
              <Shield materials={materials} segments={segments} hitArea={hit} onOver={onOver} onOut={onOut} onClick={onClick} />
            </group>
            <mesh position={[0, 0, -0.02]}>
              <torusGeometry args={[1.03, 0.022, 8, 128]} />
              <meshBasicMaterial ref={rimGlowMat} color="#e7efff" transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
            </mesh>
          </group>
        </group>
      </group>
    </>
  )
}
