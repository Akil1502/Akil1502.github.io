import { Suspense, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useAnchor } from '../../three/anchor'
import { scroll, clamp, lerp, smoothstep } from '../../three/scrollStore'
import { TEAM, HERO, SEC, arriveK, arriveStart, heroProgress, sectionEnter, sectionLeave, lampStrike, STRIKE_T, easeInOut, backOut, bump, pushK } from './timeline'
import Beacon from './three/Beacon'
import Smoke from './three/Smoke'
import { Portals, Shockwaves, TokenGlows, PORTALS, SHOCKS } from './three/Portals'
import { TOKEN_MODELS } from './three/Tokens'
import Bursts, { BURSTS } from './three/Bursts'
import Trails from './three/Trails'
import Warp from './three/Warp'
import AssembleTitle from './three/AssembleTitle'
import { fireShock, fireBurst, fireFlash } from './three/fx'

// CONTACT · AVENGERS ASSEMBLE — the 3D director.
//
// One mutable record (`dir`) is computed here every frame BEFORE anything else draws (useFrame priority -1); the
// beacon, portals, sparks, trails, bursts, warp, title and the six tokens only read it. Choreography:
//
//   HERO (pinned, scroll-scrubbed)  the gold beacon idles in smoke with six empty sockets → six SLING-RING PORTALS
//       tear open around the screen edges at different depths (some right by the lens, some far behind the stage),
//       and one hero token bursts out of each: it rushes at the camera (passing the lens big, face-on, dragging a
//       light trail in its colour), whips round and slams into its socket — sparks thrown at the viewer, a flood of
//       its colour, a shockwave, a camera kick, and a recoil that ripples through the tokens already standing →
//       IGNITION (lamp-strike, light pillar) → the formation lies down into the "team circle" while the extruded 3D
//       LET'S ASSEMBLE is hurled into the scene from in front of the lens → the camera PUSHES THROUGH the title
//       (letters part around the lens, warp streaks) into the comms array.
//   Formation physics: every standing token sits on a spring. The cursor shoves tokens away (and back into the
//       screen), fast scrolling makes them bob, landings knock their neighbours, a click on the empty stage fires a
//       rally pulse that throws the whole circle outward.
//   CHANNELS (timed transits)  each contact card opens a portal; its token dives into a portal at the formation and
//       pops out of a portal in the card's emblem slot. Scrolling back reverses the trip — every hop is a portal.
//   CALL  the beacon comes back face-on around the big email; every token portals home into the formation.
//       Hovering the email: all six lean in toward the core and the vortex surges.
//   CREDITS  the formation lies down and sinks behind the end credits, still orbiting.

const TAU = Math.PI * 2
const SLOT_Z = 1.2 // card slots are mapped onto this plane
const TRANSIT = 1.15 // seconds for one portal hop
const WARM_FRAMES = 4 // draw every token for a few frames at mount so its shaders compile behind the transition
const HERO_ANGLES = TEAM.map((_, i) => Math.PI / 2 - (i * TAU) / 6) // clockwise from the top
const CALL_SHIFT = Math.PI / 6 // call formation: nobody sits dead-centre above/below the email
const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const impulse = (v) => {
  if (!REDUCED) scroll.impulse = Math.max(scroll.impulse || 0, v)
}

// Arrival portals: screen-edge position (fraction of the half-view at that depth), depth, ring radius (world).
// Near portals sit right by the lens (huge, tilted), far ones hang deep behind the stage.
const EDGES = [
  { sx: 0.8, sy: 0.58, z: 2.6, r: 0.95 }, // reactor · top right, near
  { sx: 0.84, sy: -0.02, z: -3.2, r: 1.05 }, // shield · right, far
  { sx: 0.74, sy: -0.52, z: 0.9, r: 0.85 }, // hammer · bottom right
  { sx: -0.76, sy: -0.5, z: 2.8, r: 0.95 }, // hourglass · bottom left, near
  { sx: -0.84, sy: 0.04, z: -3.4, r: 1.05 }, // gamma · left, far
  { sx: -0.74, sy: 0.6, z: 0.7, r: 0.85 }, // mandala · top left
]
const EDGES_NARROW = [
  { sx: 0.62, sy: 0.5, z: 1.8, r: 0.5 },
  { sx: 0.7, sy: 0.08, z: -2.4, r: 0.62 },
  { sx: 0.6, sy: -0.42, z: 0.6, r: 0.5 },
  { sx: -0.62, sy: -0.42, z: 2.0, r: 0.5 },
  { sx: -0.7, sy: 0.1, z: -2.6, r: 0.62 },
  { sx: -0.6, sy: 0.52, z: 0.5, r: 0.5 },
]
// flight timeline breakpoints (k): out of the portal → past the lens → wide approach → slam into the socket
const KB = [0, 0.1, 0.46, 0.8, 1]

function makeDirector() {
  const tokens = TEAM.map(() => ({
    pos: new THREE.Vector3(0, 0, -50),
    rot: new THREE.Euler(),
    scale: 0,
    loc: 'stage',
    transit: null,
    prevK: 0,
    landAt: -10,
    socket: 0,
    hoverSpin: 0,
    o: new THREE.Vector3(), // formation spring offset
    v: new THREE.Vector3(), // …and its velocity
    live: { glow: 0, hover: 0, pop: 0 },
  }))
  return {
    active: true,
    lite: REDUCED,
    frame: 0,
    scrollY: 0,
    impulse: 0,
    smoke: 0.5,
    smokeWarm: 0,
    focusU: 0.6,
    focusV: 0.5,
    warp: 0,
    warpSpeed: 0,
    stage: {
      x: 0,
      y: 0,
      z: 0,
      tilt: 0,
      rx: 0,
      ry: 0,
      scale: 1,
      rx0: 2.3,
      ry0: 2.3,
      angles: HERO_ANGLES.slice(),
      spin: 0,
      power: 0,
      glow: 0,
      hover: 0,
      strike: 0,
      velocity: 0,
      formed: 1,
      vis: 1,
      haze: 1,
      floor: 0,
      pillar: 0,
      ringVis: 1,
      socketScale: 1,
      tokenSize: 1,
    },
    tokens,
    portals: Array.from({ length: PORTALS }, () => ({ x: 0, y: 0, z: 0, r: 0.5, open: 0, nx: 0, ny: 0, nz: 1, color: '#ff9a2e' })),
    shocks: Array.from({ length: SHOCKS }, () => ({ x: 0, y: 0, z: 0, size: 1, at: -1, dur: 1, color: '#ffffff', dirty: true })),
    shockNext: 0,
    bursts: Array.from({ length: BURSTS }, () => ({ x: 0, y: 0, z: 0, at: -1, power: 1, color: '#ffffff', dirty: true })),
    burstNext: 0,
    flash: { x: 0, y: 0, z: 0, at: -10, amt: 0, color: '#ffffff', dirty: true },
    trails: TEAM.map(() => ({ on: 0, k: 0, width: 0.3 })),
    pathAt: null,
    st: { ignited: false, igniteAt: -10, igShock: false, callDone: false, callAt: -10, emailAt: -10, wasEmail: false, hover: 0, phi: 0, click: false, clickAt: -10 },
  }
}

// uniform Catmull-Rom between b and c (neighbours a, d), written into out
function catmull(out, a, b, c, d, t) {
  const t2 = t * t
  const t3 = t2 * t
  out.x = 0.5 * (2 * b.x + (-a.x + c.x) * t + (2 * a.x - 5 * b.x + 4 * c.x - d.x) * t2 + (-a.x + 3 * b.x - 3 * c.x + d.x) * t3)
  out.y = 0.5 * (2 * b.y + (-a.y + c.y) * t + (2 * a.y - 5 * b.y + 4 * c.y - d.y) * t2 + (-a.y + 3 * b.y - 3 * c.y + d.y) * t3)
  out.z = 0.5 * (2 * b.z + (-a.z + c.z) * t + (2 * a.z - 5 * b.z + 4 * c.z - d.z) * t2 + (-a.z + 3 * b.z - 3 * c.z + d.z) * t3)
  return out
}

function beginTransit(tk, to, t) {
  if (tk.transit) return
  tk.transit = { from: tk.loc, to, t0: t, landed: false }
  tk.loc = to
}

// Idle pose: face the camera, follow the mouse a little, each hero with its own tic.
function idleRot(tk, i, t, mx, my, onStage) {
  tk.rot.set(-my * 0.25 + Math.sin(t * 0.7 + i) * 0.06, mx * 0.35 + Math.sin(t * 0.5 + i * 1.7) * 0.22, Math.sin(t * 0.4 + i) * 0.04)
  if (i === 1) tk.rot.y += Math.sin(t * 0.45) * 0.55 // the shield turns to catch the light
  if (i === 2) tk.rot.y += t * 0.35 * (onStage ? 0.6 : 1) // the hammer slowly rotates
  if (i === 4) tk.rot.y += Math.sin(t * 0.6) * 0.35
}

// Live pose of token i "on the stage": its formation slot (plus its spring offset), or (hero arrival, k < 1) its
// flight out of an edge portal, past the lens and into the socket.
function stagePose(out, d, w, i, k, p, t, mx, my, lean) {
  const s = d.stage
  const tk = d.tokens[i]
  const slot = w.slot[i]
  const own = !tk.transit && tk.loc === 'stage'
  if (k >= 1 || p >= 0.999) {
    out.x = slot.x + tk.o.x
    out.y = slot.y + tk.o.y
    out.z = slot.z + tk.o.z
    out.s = s.tokenSize
    if (own) {
      idleRot(tk, i, t, mx, my, true)
      const a = s.angles[i]
      // standing in the circle: still facing the camera, turned slightly outward
      tk.rot.y += Math.cos(a) * 0.5 * Math.sin(s.tilt)
      // lean in toward the core on email hover
      tk.rot.y += -Math.cos(a) * 0.55 * lean
      tk.rot.x += Math.sin(a) * 0.45 * lean
      tk.rot.z += -Math.cos(a) * 0.12 * lean
      // the spring offset tilts the token the way it is being pushed
      tk.rot.x += -tk.o.y * 0.6 + tk.o.z * 0.3
      tk.rot.y += tk.o.x * 0.6
    }
    return
  }
  d.pathAt(i, k, out)
  // emerging from the portal it grows; passing the lens it swells a touch more (the hero shot)
  out.s = s.tokenSize * smoothstep(0, 0.09, k) * (1 + 0.18 * bump(k, 0.25, 0.46, 0.5, 0.7))
  if (own) {
    // one full turn rushing out (face-on at the lens), two more whipping into the socket (face-on again on landing)
    const phi = k < KB[2] ? -TAU * (1 - smoothstep(0, KB[2], k)) : TAU * 2 * smoothstep(KB[2], 1, k)
    const bank = Math.sin(k * Math.PI) * (i % 2 ? 0.55 : -0.55)
    tk.rot.set(Math.sin(k * TAU) * 0.25, phi, bank)
  }
}

// One token rig: places its model from the director record.
function TokenRig({ dir, i, low }) {
  const g = useRef()
  const Model = TOKEN_MODELS[i]
  const live = useMemo(() => ({ current: dir.current.tokens[i].live }), [dir, i])
  useFrame(() => {
    const d = dir.current
    const tk = d.tokens[i]
    const o = g.current
    if (!o) return
    if (d.frame <= WARM_FRAMES) {
      // shader warm-up: drawn tiny for a few frames so every program compiles behind the loader / transition
      o.visible = true
      o.position.set(0, 0, 4)
      o.scale.setScalar(0.001)
      return
    }
    const vis = d.active && tk.scale > 0.004
    o.visible = vis
    if (!vis) return
    o.position.copy(tk.pos)
    o.rotation.copy(tk.rot)
    o.scale.setScalar(tk.scale)
  })
  return (
    <group ref={g}>
      <Model live={live} low={low} />
    </group>
  )
}

// Coloured light flood at the latest impact (one constant light: intensities only, never a light-count change).
function FlashLight({ dir }) {
  const light = useRef()
  useFrame((state) => {
    const f = dir.current.flash
    const l = light.current
    if (!l) return
    const age = state.clock.elapsedTime - f.at
    const k = age >= 0 && age < 1.4 ? Math.exp(-age * 4.2) * (1 - age / 1.4) : 0
    l.intensity = dir.current.active ? f.amt * 120 * k : 0
    l.position.set(f.x, f.y, f.z)
    if (f.dirty) {
      l.color.set(f.color)
      f.dirty = false
    }
  })
  return <pointLight ref={light} intensity={0} distance={16} decay={2} color={'#ffffff'} />
}

export default function ContactScene({ tier = 'high', ready = true }) {
  const low = tier === 'low'
  const dir = useRef(null)
  if (!dir.current) dir.current = makeDirector()
  const { camera } = useThree()

  // DOM slots: one emblem slot per channel card + the call-section crest
  const a0 = useAnchor('[data-anchor="ct-slot-0"]', 0, { depth: SLOT_Z, follow: 1 })
  const a1 = useAnchor('[data-anchor="ct-slot-1"]', 0, { depth: SLOT_Z, follow: 1 })
  const a2 = useAnchor('[data-anchor="ct-slot-2"]', 0, { depth: SLOT_Z, follow: 1 })
  const a3 = useAnchor('[data-anchor="ct-slot-3"]', 0, { depth: SLOT_Z, follow: 1 })
  const a4 = useAnchor('[data-anchor="ct-slot-4"]', 0, { depth: SLOT_Z, follow: 1 })
  const a5 = useAnchor('[data-anchor="ct-slot-5"]', 0, { depth: SLOT_Z, follow: 1 })
  const slots = useMemo(() => [a0, a1, a2, a3, a4, a5], [a0, a1, a2, a3, a4, a5])
  const crest = useAnchor('[data-anchor="ct-call-crest"]', 0, { depth: 0, follow: 0.9 })

  const colors = useMemo(() => TEAM.map((m) => m.color), [])
  const work = useMemo(() => {
    const obj = new THREE.Object3D()
    obj.rotation.order = 'YXZ'
    return {
      obj,
      slot: TEAM.map(() => new THREE.Vector3()),
      edge: TEAM.map(() => new THREE.Vector3()),
      edgeN: TEAM.map(() => new THREE.Vector3(0, 0, 1)),
      edgeR: TEAM.map(() => 0.8),
      out1: TEAM.map(() => new THREE.Vector3()), // just out of the portal
      near: TEAM.map(() => new THREE.Vector3()), // the pass by the lens
      appr: TEAM.map(() => new THREE.Vector3()), // the wide approach to the socket
      pts: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      ndc: new THREE.Vector3(),
      tmpA: new THREE.Vector3(),
      camOffset: { x: 0, y: 0, z: 0 },
      camLook: { x: 0, y: 0, z: 0 },
      S: { x: 0, y: 0, z: 0, s: 0 },
      C: { x: 0, y: 0, z: 0, s: 0 },
      fadeEl: null,
    }
  }, [])

  // the analytic flight path (shared with the light trails): portal → out → past the lens → approach → socket
  useMemo(() => {
    const w = work
    dir.current.pathAt = (i, k, out) => {
      const P = w.pts
      // P[1..5] = control points, P[0] / P[6] = reflected end neighbours
      P[1].copy(w.edge[i])
      P[2].copy(w.out1[i])
      P[3].copy(w.near[i])
      P[4].copy(w.appr[i])
      P[5].copy(w.slot[i])
      P[0].copy(P[1]).multiplyScalar(2).sub(P[2])
      P[6].copy(P[5]).multiplyScalar(2).sub(P[4])
      const kk = clamp(k, 0, 1)
      let seg = 0
      while (seg < 3 && kk > KB[seg + 1]) seg++
      let u = (kk - KB[seg]) / (KB[seg + 1] - KB[seg])
      // pacing: burst out of the portal, hang a beat at the lens, accelerate into the slam
      if (seg === 0 || seg === 1) u = 1 - (1 - u) * (0.55 + 0.45 * (1 - u))
      else u = u * (0.55 + 0.45 * u)
      return catmull(out, P[seg], P[seg + 1], P[seg + 2], P[seg + 3], u)
    }
  }, [work])

  // never leave the shared camera steered after leaving the page
  useEffect(
    () => () => {
      scroll.camOffset = { x: 0, y: 0, z: 0 }
      scroll.camLook = { x: 0, y: 0, z: 0 }
    },
    [],
  )

  // a click on the empty stage fires a rally pulse through the formation (links and buttons keep their own click)
  useEffect(() => {
    if (REDUCED) return
    const onDown = (e) => {
      if (e.button !== undefined && e.button !== 0) return
      const el = e.target
      if (el && el.closest && el.closest('a,button,input,textarea,select,label,[data-interactive],.nav,.hud')) return
      dir.current.st.click = true
    }
    window.addEventListener('pointerdown', onDown, { passive: true })
    return () => window.removeEventListener('pointerdown', onDown)
  }, [])

  useFrame((state, dtRaw) => {
    const d = dir.current
    d.frame++
    const dt = Math.min(dtRaw, 0.05)
    const t = state.clock.elapsedTime
    const W = state.size.width
    const H = state.size.height
    const aspect = W / Math.max(1, H)
    const narrow = W < 960
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const halfH0 = tan * 10
    const halfW0 = halfH0 * aspect
    const mx = scroll.mouse.x
    const my = scroll.mouse.y
    d.scrollY = scroll.y || 0
    d.impulse = scroll.impulse || 0
    const s = d.stage
    const st = d.st
    const vRaw = scroll.velocity || 0
    s.velocity = Math.min(Math.abs(vRaw) / 60, 1)

    // ---------------------------------------------------------------- scroll phases
    const p = heroProgress() // pinned hero 0..1
    const r1 = sectionEnter(SEC.channels, 0.95, 0.25) // channels arriving → stage recedes
    const c1 = sectionEnter(SEC.call, 0.95, 0.2) // call arriving → stage returns face-on
    const k3 = sectionLeave(SEC.call, 0.75, 0.05) // call leaving → stage sinks behind the credits
    const tiltK = easeInOut(smoothstep(HERO.tilt0, HERO.tilt1, p))
    const openK = 1 - smoothstep(0.03, HERO.arriveStart, p) // opening composition (stage off to the right)
    const pk = REDUCED ? 0 : pushK(p)

    // ---------------------------------------------------------------- ignition (one-shot per forward crossing)
    if (!st.ignited && p >= HERO.ignite && ready) {
      st.ignited = true
      st.igniteAt = t
      impulse(0.6)
    }
    if (st.ignited && p < HERO.ignite - 0.03) st.ignited = false
    const sinceIgnite = t - st.igniteAt
    const heroPower = st.ignited ? lampStrike(sinceIgnite) : 0
    const strikeIgnite = st.ignited && sinceIgnite < STRIKE_T + 0.4 ? lampStrike(sinceIgnite) * smoothstep(STRIKE_T + 0.4, STRIKE_T - 0.1, sinceIgnite) : 0
    let landed = 0
    for (let i = 0; i < 6; i++) if (arriveK(p, i) >= 1) landed++

    // email hover (lean-in + vortex surge)
    const emailOn = scroll.ctEmail === 1 ? 1 : 0
    st.hover += (emailOn - st.hover) * (1 - Math.pow(0.004, dt))
    if (emailOn && !st.wasEmail) st.emailAt = t
    st.wasEmail = !!emailOn
    const emailStrike = Math.max(0, 1 - (t - st.emailAt) / 0.6)

    // ---------------------------------------------------------------- stage pose (blend of scrubbed configs)
    // HERO: opening (right of the statement) → centred for the arrivals → lying down + orbiting
    const heroScale = narrow ? Math.min(0.6, (halfW0 * 0.9) / 2.9) : 1
    let x = narrow ? 0 : lerp(0, Math.min(3.1, halfW0 * 0.36), openK)
    let y = narrow ? lerp(0.15, -0.75, openK) : lerp(0.12, -0.2, openK)
    // lying down, the circle sits low so LET'S ASSEMBLE and its line of copy stay clear above the back token
    y = lerp(y, narrow ? -1.6 : -2.35, tiltK)
    let z = 0
    // (desktop: 0.8 keeps the circle's front sockets clear of the bottom HUD rail)
    let scale = heroScale * lerp(lerp(0.95, 0.88, openK), narrow ? 1.02 : 0.8, tiltK)
    let tilt = 1.33 * tiltK
    let rx0 = lerp(2.3, 2.5, tiltK)
    let ry0 = rx0
    let angleShift = 0
    let power = Math.max(0.14 + landed * 0.05, heroPower)
    let pillar = tiltK * heroPower
    let floor = tiltK * 0.9
    let ringVis = 1
    // orbit: the 360° circle shot (scroll) + a slow idle drift once lying down
    st.phi += dt * 0.07 * tiltK
    let phi = smoothstep(HERO.orbit0, 1, p) * TAU * 0.6 + st.phi
    let tokenSize = narrow ? 0.5 : lerp(0.9, 0.82, tiltK)
    // CHANNELS: recede deep behind the cards, lying down
    if (r1 > 0) {
      x = lerp(x, 0, r1)
      y = lerp(y, narrow ? 0.2 : -0.6, r1)
      z = lerp(z, -7.5, r1)
      scale = lerp(scale, narrow ? 1.1 : 1.5, r1)
      tilt = lerp(tilt, 1.2, r1)
      power = lerp(power, 0.5, r1)
      pillar = lerp(pillar, 0.3, r1)
      floor = lerp(floor, 0.55, r1)
      ringVis = lerp(1, 0.5, r1)
      rx0 = lerp(rx0, 2.2, r1)
      ry0 = lerp(ry0, 2.2, r1)
      tokenSize = lerp(tokenSize, narrow ? 0.34 : 0.5, r1)
    }
    // CALL: back to face-on around the big email (or a crest above it on phones)
    const ca = crest.current
    if (c1 > 0 && ca.ok && ca.w > 0.1 && ca.h > 0.1) {
      const callScale = narrow ? clamp(ca.w * 0.16, 0.3, 0.62) : 1
      const callRx = narrow ? Math.min(ca.w, ca.h) * 0.36 : clamp(ca.w * 0.4, 2.6, 5.2)
      const callRy = narrow ? callRx : clamp(ca.h * 0.36, 1.7, 2.5)
      x = lerp(x, ca.x, c1)
      y = lerp(y, ca.y, c1)
      z = lerp(z, 0, c1)
      scale = lerp(scale, callScale, c1)
      tilt = lerp(tilt, 0, c1)
      rx0 = lerp(rx0, callRx / callScale, c1)
      ry0 = lerp(ry0, callRy / callScale, c1)
      angleShift = (narrow ? 0 : CALL_SHIFT) * c1
      power = lerp(power, 0.85, c1)
      pillar = lerp(pillar, 0, c1)
      floor = lerp(floor, 0, c1)
      ringVis = lerp(ringVis, 1, c1)
      phi = lerp(phi, 0, c1)
      tokenSize = lerp(tokenSize, narrow ? 0.46 : 0.84, c1)
    }
    // CREDITS: lie down far away on the horizon below the crawl (a pillar of light rising behind the names),
    // still turning; at the very end it sinks out of frame and fades so the replay link and footer read cleanly.
    // The hand-off is a BLINK, not a flight: the formation rides up and out with the call section while it fades,
    // then re-forms low behind the crawl, so it never sweeps across the END CREDITS / STARRING lines.
    let endFade = 0
    let blink = 0
    if (k3 > 0) {
      // keyed to the cast list's top edge on screen (works for any credits height, desktop or phone)
      if (!work.fadeEl || !work.fadeEl.isConnected) work.fadeEl = document.querySelector('[data-anchor="ct-fade-mark"]')
      const endK = work.fadeEl ? smoothstep(H * 1.1, H * 0.62, work.fadeEl.getBoundingClientRect().top) : sectionLeave(SEC.credits, 2.3, 1.25)
      endFade = smoothstep(0.2, 0.85, endK)
      blink = k3 < 0.5 ? smoothstep(0.08, 0.5, k3) : 1 - smoothstep(0.5, 0.9, k3)
      if (k3 >= 0.5) {
        x = 0
        y = (narrow ? -4 : -4.3) - endK * 3.6
        z = -7
        scale = narrow ? 0.8 : 1.35
        tilt = 1.36
        rx0 = 2.5
        ry0 = 2.5
        angleShift = 0
        power = 0.6
        pillar = 0.55 * (1 - endK)
        floor = 0.8
        ringVis = 1
        phi = st.phi * 3 + t * 0.08
        tokenSize = narrow ? 0.4 : 0.62
      }
      scale *= 1 - 0.3 * blink
    }
    const lean = st.hover * clamp(c1 * (1 - k3) + r1 * (1 - c1) * 0.6, 0, 1)
    s.x = x
    s.y = y + Math.sin(t * 0.6) * 0.04
    s.z = z
    s.tilt = tilt
    s.scale = scale
    s.rx = -my * 0.1 * (1 - tiltK * 0.5)
    s.ry = mx * 0.16
    s.rx0 = rx0
    s.ry0 = ry0
    s.spin = phi
    for (let i = 0; i < 6; i++) s.angles[i] = HERO_ANGLES[i] + angleShift + phi
    s.hover = lean
    s.tokenSize = tokenSize * (1 - endFade) * (1 - blink)
    // ignition shockwaves: scheduled on the lamp-strike's first full flash (deterministic, frame-rate independent)
    if (st.ignited && !st.igShock) {
      st.igShock = true
      fireShock(d, st.igniteAt + 0.2, s.x, s.y, s.z + 0.2, 3.2 * s.scale, '#f5c04a', 1.1)
      fireShock(d, st.igniteAt + 0.3, s.x, s.y, s.z, 5.2 * s.scale, '#e8232a', 1.6)
      fireBurst(d, st.igniteAt + 0.2, s.x, s.y + 0.3, s.z + 0.4, '#ffd27a', 1.25)
      fireFlash(d, st.igniteAt + 0.2, s.x, s.y + 0.6, s.z + 1.6, '#ffcf6e', 1.1)
    }
    if (!st.ignited) st.igShock = false
    // finale: all six home again → one more strike
    let home = 0
    for (let i = 0; i < 6; i++) if (d.tokens[i].loc === 'stage' && !d.tokens[i].transit) home++
    // (only while the call is actually on screen: a fast scroll straight into the credits must not flash it there)
    if (!st.callDone && c1 > 0.6 && k3 < 0.25 && home === 6 && p >= 1) {
      st.callDone = true
      st.callAt = t
      impulse(0.45)
      fireShock(d, t, s.x, s.y, s.z + 0.2, 3.4 * s.scale, '#f5c04a', 1.2)
      fireShock(d, t + 0.08, s.x, s.y, s.z + 0.1, 5 * s.scale, '#e8232a', 1.6)
      fireBurst(d, t, s.x, s.y, s.z + 0.4, '#ffd27a', 0.9)
    }
    if (st.callDone && c1 < 0.2) st.callDone = false
    const callStrike = Math.max(0, 1 - (t - st.callAt) / 0.9)
    // rally pulse (click on the empty stage while the formation is up)
    const rallyOn = s.vis > 0.5 && (p >= HERO.ignite || c1 > 0.5) && pk < 0.3 && k3 < 0.2
    let rally = false
    if (st.click) {
      st.click = false
      if (rallyOn && t - st.clickAt > 0.45) {
        rally = true
        st.clickAt = t
        impulse(0.22)
        fireShock(d, t, s.x, s.y, s.z + 0.2, 3.6 * s.scale, '#f5c04a', 0.9)
        fireFlash(d, t, s.x, s.y + 0.5, s.z + 1.4, '#ffcf6e', 0.7)
      }
    }
    const rallyStrike = Math.max(0, 1 - (t - st.clickAt) / 0.5)
    s.strike = Math.max(strikeIgnite, callStrike * 0.8, emailStrike * 0.5 * lean, rallyStrike * 0.7)
    s.power = clamp(power + lean * 0.25, 0, 1.2)
    s.glow = 0.08 + Math.min(1, s.power) * 0.92
    s.formed = 1
    s.vis = (1 - endFade) * (1 - blink)
    s.haze = 1 - 0.55 * Math.max(tiltK * (1 - c1), k3)
    s.floor = floor
    s.pillar = pillar
    s.ringVis = ringVis
    s.socketScale = (1.4 * s.tokenSize) / Math.max(0.2, s.scale)

    // camera: push in a touch and look down on the circle while it lies down; then the PUSH THROUGH the title
    const camK = tiltK * (1 - r1)
    const pushE = easeInOut(pk) * (1 - r1)
    work.camOffset.x = 0
    work.camOffset.y = (narrow ? 0.4 : 0.6) * camK + 0.45 * pushE
    work.camOffset.z = -0.4 * camK - (narrow ? 4.6 : 5.4) * pushE
    work.camLook.x = 0
    work.camLook.y = (narrow ? -0.3 : -0.5) * camK - 1.25 * pushE
    work.camLook.z = -2.2 * pushE
    scroll.camOffset = work.camOffset
    scroll.camLook = work.camLook

    // warp streaks: hard through the push, a faint hint on any fast scroll
    const vN = Math.min(Math.abs(vRaw) / 80, 1)
    const pushWarp = bump(pk, 0.04, 0.35, 0.9, 1) * (1 - r1)
    d.warp = REDUCED ? 0 : Math.max(pushWarp, smoothstep(0.35, 1, vN) * 0.28)
    d.warpSpeed = 0.25 + 2.4 * pushWarp + 1.2 * vN

    // smoke follows the beacon and warms with its power
    d.smoke = (narrow ? 0.4 : 0.55) * (1 - 0.35 * r1 * (1 - c1))
    d.smokeWarm = Math.min(1, s.power) * s.vis
    d.focusU = 0.5 + (s.x / (halfW0 * 2.6)) * 0.9
    d.focusV = 0.5 + (s.y / (halfH0 * 2.6)) * 0.9

    // ---------------------------------------------------------------- formation slots (world)
    const o = work.obj
    o.position.set(s.x, s.y, s.z)
    o.rotation.set(-s.tilt + s.rx, s.ry, 0)
    o.scale.setScalar(s.scale)
    o.updateMatrix()
    for (let i = 0; i < 6; i++) {
      const a = s.angles[i]
      const rr = 1 - 0.17 * lean
      work.slot[i].set(Math.cos(a) * s.rx0 * rr, Math.sin(a) * s.ry0 * rr, 0.45 * lean).applyMatrix4(o.matrix)
      // tokens stand ON the floor when the formation lies down
      work.slot[i].y += s.tokenSize * 0.52 * Math.sin(s.tilt)
    }

    // sling-ring portals around the screen edges for the arrival, each at its own depth, tilted toward the stage
    const EG = narrow ? EDGES_NARROW : EDGES
    const nearZ = REDUCED ? 2.2 : narrow ? 6.0 : 6.7
    for (let i = 0; i < 6; i++) {
      const g = EG[i]
      const hh = tan * (10 - g.z)
      const ex = g.sx * hh * aspect
      const ey = g.sy * hh
      work.edge[i].set(ex, ey, g.z)
      work.edgeR[i] = g.r
      // normal: toward a point between the stage and the lens (near rings read as tilted ellipses)
      work.edgeN[i].set(-ex * 0.55 - ex * 0.0, -ey * 0.55, 9 - g.z).normalize()
      work.out1[i].copy(work.edge[i]).addScaledVector(work.edgeN[i], g.r * 1.3)
      // the pass by the lens: off-axis on the portal's side, slightly above the eye line
      const hn = tan * (10 - nearZ)
      work.near[i].set(Math.sign(ex) * hn * aspect * (narrow ? 0.3 : 0.26) + ex * 0.04, ey * 0.18 + hn * 0.06, nearZ)
      // wide approach: outside and in front of the socket, so the token swoops in and slams down into it
      work.tmpA.set(work.slot[i].x - s.x, work.slot[i].y - s.y, 0)
      const al = work.tmpA.length() || 1
      work.appr[i].copy(work.slot[i]).addScaledVector(work.tmpA, (0.9 * s.scale) / al)
      work.appr[i].y += 0.35 * s.scale
      work.appr[i].z += 1.9 * s.scale
    }

    // ---------------------------------------------------------------- tokens
    for (let i = 0; i < PORTALS; i++) {
      const pp = d.portals[i]
      pp.open = 0
      pp.nx = 0
      pp.ny = 0
      pp.nz = 1
    }
    // formation spring physics: forces gathered first (cursor, scroll, recoils, rally), then integrated
    const vel = clamp(vRaw / 40, -1.5, 1.5)
    for (let i = 0; i < 6; i++) {
      const tk = d.tokens[i]
      const L = tk.live
      const slotA = slots[i].current
      const k = arriveK(p, i)
      // landing in the hero formation (forward crossing only): sparks at the lens, colour flood, shockwave, recoil
      if (k >= 1 && tk.prevK < 1 && ready && tk.loc === 'stage' && !tk.transit) {
        tk.landAt = t
        const sl = work.slot[i]
        fireShock(d, t, sl.x, sl.y, sl.z + 0.1, s.tokenSize * 1.7, TEAM[i].color, 0.9)
        fireBurst(d, t, sl.x, sl.y, sl.z + 0.25, TEAM[i].color, 1)
        fireFlash(d, t, sl.x, sl.y, sl.z + 1.2, TEAM[i].color, 0.8)
        if (landed < 6) impulse(0.3)
        if (!REDUCED) {
          tk.v.z -= 2.2
          for (let j = 0; j < 6; j++) {
            if (j === i || arriveK(p, j) < 1) continue
            const tj = d.tokens[j]
            work.tmpA.subVectors(work.slot[j], sl)
            const dist = work.tmpA.length() || 1
            tj.v.addScaledVector(work.tmpA, 3.2 / (dist * (1 + dist * 0.5)))
            tj.v.z += 0.8
          }
        }
      }
      tk.prevK = k

      // spring: only while standing in the formation; anything else relaxes it straight back to zero
      const standing = !REDUCED && tk.loc === 'stage' && !tk.transit && (k >= 1 || p >= 0.999) && s.vis > 0.05
      if (standing) {
        let fx = 0
        let fy = -vel * 4.5
        let fz = 0
        // cursor shove (screen space → world): a token under the cursor is pushed aside and back into the screen
        work.ndc.copy(work.slot[i]).project(camera)
        const dx = (work.ndc.x - mx) * aspect
        const dy = work.ndc.y - my
        const dist = Math.sqrt(dx * dx + dy * dy)
        const R = narrow ? 0.42 : 0.3
        if (dist < R && work.ndc.z < 1) {
          const f = (1 - dist / R) * (1 - dist / R)
          const inv = dist > 1e-4 ? 1 / dist : 0
          fx += dx * inv * f * 26 * s.tokenSize
          fy += dy * inv * f * 26 * s.tokenSize
          fz -= f * 16 * s.tokenSize
        }
        if (rally) {
          work.tmpA.set(work.slot[i].x - s.x, work.slot[i].y - s.y, work.slot[i].z - s.z)
          const l = work.tmpA.length() || 1
          tk.v.addScaledVector(work.tmpA, 3.4 / l)
          tk.v.z += 2.6
          tk.landAt = t + 0.05 * i
        }
        // two substeps of a damped spring (stable at 20 fps)
        const h = dt * 0.5
        for (let n = 0; n < 2; n++) {
          tk.v.x += (fx - 38 * tk.o.x - 5.5 * tk.v.x) * h
          tk.v.y += (fy - 38 * tk.o.y - 5.5 * tk.v.y) * h
          tk.v.z += (fz - 38 * tk.o.z - 5.5 * tk.v.z) * h
          tk.o.addScaledVector(tk.v, h)
        }
        tk.o.clampLength(0, 1.4)
      } else {
        tk.o.multiplyScalar(Math.pow(0.001, dt))
        tk.v.set(0, 0, 0)
      }

      // desired location (with hysteresis)
      const cardOn = !!(scroll.ctCardOn && scroll.ctCardOn[i])
      if (tk.loc === 'stage' && cardOn && slotA.ok && slotA.inView > 0.5 && p >= 0.999) beginTransit(tk, 'card', t)
      else if (tk.loc === 'card' && (!slotA.ok || slotA.inView < 0.05 || p < 0.999)) beginTransit(tk, 'stage', t)

      // live pose of each location
      const S = work.S
      stagePose(S, d, work, i, k, p, t, mx, my, lean)
      const C = work.C
      C.x = slotA.x
      C.y = slotA.y
      C.z = SLOT_Z
      C.s = Math.max(0.05, Math.min(slotA.w, slotA.h) * 0.84)

      // light trail while in flight
      const tr = d.trails[i]
      const flying = tk.loc === 'stage' && !tk.transit && k > 0 && k < 1 && p < 0.999
      tr.on = flying ? smoothstep(0, 0.06, k) * (1 - smoothstep(0.9, 1, k)) * s.vis : 0
      tr.k = k
      tr.width = s.tokenSize * 0.3

      // pop (landing spring) + hover
      const age = t - tk.landAt
      L.pop = age >= 0 && age < 1.2 ? Math.exp(-age * 5) : 0
      const hov = scroll.ctHover === i && tk.loc === 'card' ? 1 : 0
      L.hover += (hov - L.hover) * (1 - Math.pow(0.003, dt))
      L.glow = Math.min(1, s.power) * (tk.loc === 'stage' ? 1 : 0.6) + lean * 0.5
      tk.socket += ((tk.loc === 'stage' && !tk.transit && k >= 1 ? 1 : 0) - tk.socket) * (1 - Math.pow(0.02, dt))
      const springScale = 1 + (age >= 0 ? 0.24 * Math.exp(-age * 6) * Math.cos(age * 17) : 0)

      const src = d.portals[i * 2]
      const dst = d.portals[i * 2 + 1]
      src.color = TEAM[i].color
      dst.color = TEAM[i].color
      if (tk.transit) {
        const tr2 = tk.transit
        const u = clamp((t - tr2.t0) / TRANSIT, 0, 1)
        const A = tr2.from === 'stage' ? S : C
        const B = tr2.to === 'stage' ? S : C
        // source portal: tears open, swallows the token, closes
        src.x = A.x
        src.y = A.y
        src.z = A.z + 0.05
        src.r = Math.max(0.22, A.s * 0.62)
        src.open = bump(u, 0, 0.14, 0.4, 0.58)
        // destination portal: tears open, the token bursts out, closes
        dst.x = B.x
        dst.y = B.y
        dst.z = B.z + 0.05
        dst.r = Math.max(0.22, B.s * 0.62)
        dst.open = bump(u, 0.32, 0.48, 0.8, 0.98)
        if (u < 0.46) {
          const kk = smoothstep(0.08, 0.44, u)
          tk.pos.set(A.x, A.y, A.z - kk * 0.4)
          tk.scale = A.s * (1 - kk)
          tk.rot.set(0, kk * Math.PI * 2.2, kk * 1.2)
        } else {
          const kk = smoothstep(0.46, 0.82, u)
          tk.pos.set(B.x, B.y, B.z + (1 - kk) * 0.6)
          tk.scale = B.s * backOut(kk)
          tk.rot.set(0, (1 - kk) * -Math.PI * 2.2, (1 - kk) * -1.2)
        }
        if (u >= 0.72 && !tr2.landed) {
          tr2.landed = true
          tk.landAt = t
          fireShock(d, t, B.x, B.y, B.z + 0.1, B.s * 1.6, TEAM[i].color, 0.85)
          if (tr2.to === 'card') fireBurst(d, t, B.x, B.y, B.z + 0.2, TEAM[i].color, 0.45)
        }
        if (u >= 1) tk.transit = null
      } else if (tk.loc === 'card') {
        tk.pos.set(C.x, C.y + Math.sin(t * 1.4 + i) * C.s * 0.03, C.z)
        tk.scale = C.s * springScale * (1 + 0.12 * L.hover)
        idleRot(tk, i, t, mx, my, false)
        // email hover: every token on a card leans toward the email card
        if (st.hover > 0.01 && i !== 0) {
          const e0 = slots[0].current
          tk.rot.y += clamp((e0.x - C.x) * 0.25, -0.6, 0.6) * st.hover
          tk.rot.x += clamp(-(e0.y - C.y) * 0.25, -0.5, 0.5) * st.hover
        }
        if (L.hover > 0.5) tk.hoverSpin += dt * 5
        else if (tk.hoverSpin > 0) tk.hoverSpin = Math.max(0, tk.hoverSpin - dt * 3)
        tk.rot.y += tk.hoverSpin
      } else {
        tk.pos.set(S.x, S.y, S.z)
        tk.scale = S.s * (k >= 1 ? springScale : 1)
        // arrival portal (hero only): tears open a beat before the hero bursts out
        if (p < 0.999 && k < 1) {
          const s0 = arriveStart(i)
          const E = work.edge[i]
          const N = work.edgeN[i]
          src.x = E.x
          src.y = E.y
          src.z = E.z
          src.nx = N.x
          src.ny = N.y
          src.nz = N.z
          src.r = work.edgeR[i]
          src.open = smoothstep(s0 - 0.05, s0 - 0.002, p) * (1 - smoothstep(s0 + HERO.arriveLen * 0.45, s0 + HERO.arriveLen * 0.9, p))
        }
      }
    }
  }, -1)

  return (
    <>
      {/* page lights (constant count; intensities only) */}
      <directionalLight position={[-6, 3, -5]} intensity={1.6} color={'#ff3b3b'} />
      <pointLight position={[6, 2.5, 6]} intensity={14} distance={24} decay={2} color={'#4fd1ff'} />
      <spotLight position={[0, 7, 9]} angle={0.65} penumbra={1} intensity={60} distance={30} decay={2} color={'#fff1d6'} />
      <FlashLight dir={dir} />
      <Smoke dir={dir} tier={tier} />
      <Beacon dir={dir} tier={tier} sockets={colors} />
      <TokenGlows dir={dir} colors={colors} />
      {TEAM.map((m, i) => (
        <TokenRig key={m.key} dir={dir} i={i} low={low} />
      ))}
      <Trails dir={dir} colors={colors} />
      <Portals dir={dir} tier={tier} />
      <Shockwaves dir={dir} />
      <Bursts dir={dir} tier={tier} />
      <Warp dir={dir} tier={tier} />
      <Suspense fallback={null}>
        <AssembleTitle dir={dir} tier={tier} ready={ready} />
      </Suspense>
    </>
  )
}
