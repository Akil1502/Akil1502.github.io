import { useMemo, useRef, useEffect } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import GlowPlane from '../../three/primitives/GlowPlane'
import { scroll } from '../../three/scrollStore'
import { home, updateBeats, track, trackObj, resetHome, prefersReducedMotion } from './homeStore'
import { getArmorMaterials, armorUniforms } from './three/armor'
import { disposeAll } from './three/useDispose'
import { getNaniteMaterial, naniteSize } from './three/Nanites'
import Reactor from './three/Reactor'
import SkillOrbit from './three/SkillOrbit'
import Smoke from './three/Smoke'
import LeaderLines from './three/LeaderLines'
import { LockBrackets, Shockwaves, Welds } from './three/HudBits'
import HoloRings from './three/HoloRings'
import Sparks from './three/Sparks'
import Unibeam from './three/Unibeam'
import Backdrop from './three/Backdrop'
import Debris from './three/Debris'
import { resetBeamFx } from './three/beamFx'
import ChestArmor from './chest/Centerpiece'
import chestMeta from './chest/meta'
import { ASM_END } from './chest/chestField'

// ============ HOME · IRON MAN ============
// One pinned stage, scrubbed by scroll (beat coordinate b, see homeStore):
//  b 0–1  SUIT-UP     nanites stream out of the reactor and grow the under-suit, then the SUIT-UP GANTRY: every armour
//                     plate flies in from off-screen (the pecs and a pauldron from behind the camera, past the lens),
//                     hovers, and slams home with sparks, a weld beam from the ring rig and an impact → power-up
//  b 1–2  DIAGNOSTIC  plates separate (exploded view), scan band, gold leader lines to the four numbers
//  b 2–3  REPULSOR    the plates eject and the under-suit retracts into the reactor, which takes centre stage, charges
//                     and discharges a unibeam across the screen (it bends the hangar wall and the smoke)
//  b 3–4  IDENTITY    the gantry runs again on the other side of the screen → power-up impact
//  b 4–5  HERO SELECT reactor powers down, the armour withdraws to the background and watches the hovered card
//  b 5    NEXT        the plates eject one last time
// Click / tap anywhere on the stage: the reactor fires a unibeam at that point (point-blank on the chest itself).
const DESK_H = [
  { b: 0, x: 1.86, y: -0.14, z: 0, s: 1.4, ry: -0.42, rx: 0.05 },
  { b: 0.62, x: 1.96, y: -0.14, z: 0.35, s: 1.38, ry: -0.3, rx: 0.02 },
  { b: 1.0, x: 2.4, y: 0.24, z: -0.25, s: 1.22, ry: -0.62, rx: 0.08 },
  { b: 1.6, x: 2.4, y: 0.24, z: -0.25, s: 1.22, ry: 0.45, rx: 0.08 },
  { b: 1.95, x: 2.45, y: 0.8, z: -0.9, s: 1.2, ry: 0.0, rx: 0.0 },
  { b: 2.3, x: 2.45, y: 1.3, z: -1.6, s: 1.1, ry: 0.0, rx: -0.1 },
  { b: 2.72, x: -2.4, y: 0.3, z: 0, s: 1.45, ry: 0.42, rx: 0.05 },
  { b: 3.62, x: -2.3, y: 0.32, z: 0.3, s: 1.45, ry: 0.32, rx: 0.02 },
  { b: 4.0, x: 3.4, y: 1.72, z: -2.2, s: 1.16, ry: -0.35, rx: 0.1 },
  { b: 4.6, x: 3.4, y: 1.72, z: -2.2, s: 1.16, ry: -0.35, rx: 0.1 },
  { b: 5.0, x: 0, y: 0.5, z: -3.5, s: 1.0, ry: 0, rx: 0 },
]
// portrait / phones: the copy sits in the lower half of the screen, so the stage lives in the upper half
const PORT_H = [
  { b: 0, x: 0, y: 1.55, z: -0.4, s: 0.88, ry: -0.18, rx: 0.06 },
  { b: 0.62, x: 0, y: 1.6, z: 0, s: 0.9, ry: -0.06, rx: 0.03 },
  { b: 1.0, x: 0, y: 1.75, z: -0.6, s: 0.64, ry: -0.55, rx: 0.08 },
  { b: 1.6, x: 0, y: 1.75, z: -0.6, s: 0.64, ry: 0.55, rx: 0.08 },
  { b: 1.95, x: 0, y: 2.6, z: -1.4, s: 0.58, ry: 0, rx: 0 },
  { b: 2.3, x: 0, y: 3.0, z: -1.8, s: 0.55, ry: 0, rx: -0.1 },
  { b: 2.72, x: 0, y: 1.74, z: -0.4, s: 0.8, ry: 0.18, rx: 0.06 },
  { b: 3.62, x: 0, y: 1.78, z: 0, s: 0.82, ry: 0.06, rx: 0.03 },
  { b: 4.0, x: 0, y: 2.75, z: -3.4, s: 0.7, ry: 0, rx: 0.1 },
  { b: 4.6, x: 0, y: 2.75, z: -3.4, s: 0.7, ry: 0, rx: 0.1 },
  { b: 5.0, x: 0, y: 1.0, z: -4, s: 0.6, ry: 0, rx: 0 },
]
const DESK_R = { x: 1.98, y: -0.1, z: 0.7, s: 0.92 }
const PORT_R = { x: 0, y: 1.2, z: 0.2, s: 0.58 }
// The centrepiece: armoured chest plates built around the arc reactor (src/pages/home/chest). Its meta sets where
// the shared Reactor sits (in the chest socket) and the size of the HUD lock brackets around it.
const REACTOR_OFF = new THREE.Vector3(...chestMeta.reactorAnchor)
const REACTOR_SCALE = chestMeta.reactorScale
const HUD_FRAME = chestMeta.hud

// ---- scroll choreography (piecewise smoothstep keys: [b, value]) ----
const T_ARMOR = [[0, 1], [1.92, 1], [2.3, 0], [2.68, 0], [3.2, 1], [4.55, 1], [5.0, 0]]
const T_EXPLODE = [[1.04, 0], [1.3, 1], [1.58, 1], [1.86, 0]]
const T_LINES = [[1.2, 0], [1.4, 1], [1.56, 1], [1.66, 0]]
const T_SCAN = [[1.02, 0], [1.12, 1], [1.58, 1], [1.7, 0]]
const T_CHARGE = [[2.04, 0], [2.55, 1], [2.64, 1], [2.95, 0.04]]
const T_LABELS = [[2.0, 0], [2.12, 1], [2.64, 1], [2.8, 0]]
const T_REACTOR_STAGE = [[1.84, 0], [2.16, 1], [2.64, 1], [2.96, 0]]
const T_REACTOR_VIS = [[3.62, 1], [3.95, 0]]
const T_LIGHT = [[3.7, 1], [4.05, 0.6], [4.6, 0.6], [5, 0.35]]
const T_SMOKE = [[0, 1], [1.0, 0.75], [2.0, 0.55], [2.9, 1], [4.0, 0.45]]
const T_BRACKETS = [[0, 1], [0.5, 1], [0.75, 0], [3.0, 0], [3.3, 1], [3.62, 1], [3.8, 0]]
const T_CAM_X = [[0, 0.25], [1.9, 0.3], [2.3, 0.6], [2.7, 0.2], [3.0, -0.3], [3.7, -0.25], [4.0, 0]]
const T_CAM_Z = [[0, 0], [0.62, -0.55], [1.0, 0.2], [1.6, 0], [2.1, -0.9], [2.6, -1.3], [3.0, -0.2], [3.6, -0.6], [4.0, 0]]

// SUIT-UP GANTRY: uAsm 0 → 1 in GANTRY_T seconds (then on to ASM_END while the lock glow cools); ejecting is faster
const GANTRY_T = 3.0
const EJECT_T = 0.9
const NANITE_T = 1.8
// clicks closer than this (aspect-corrected NDC) to the muzzle fire point-blank, at the viewer
const POINT_BLANK = 0.13

const LIGHT_BEAM = new THREE.Color('#9fefff')
const LIGHT_LOCK = new THREE.Color('#ffb066')
const LIGHT_FLASH = new THREE.Color('#fff1d0')

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
// dev-only inspection switch: ?hd=1 skips the intro (suit fully formed), ?hd=front|side|q|q2|back|top|low poses it
const DEBUG = import.meta.env.DEV && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('hd') : null
const DBG_POSE = { front: [0, 0.05], side: [1.5, 0.05], q: [-0.6, 0.05], q2: [0.7, -0.15], back: [2.6, 0.1], top: [-0.3, 0.6], low: [0.35, -0.45] }
// dev-only hooks for headless checks: window.__homeAsm = 0.5 freezes the gantry; window.__homeShot = { x, y } fires a
// unibeam at that NDC point (window.__homeBeamHold = true holds it at full length)
const DEV = import.meta.env.DEV && typeof window !== 'undefined'

export default function HomeScene({ tier = 'high', ready }) {
  const { size, gl, scene, camera } = useThree()
  // session-cached (programs survive a round trip to another page); never disposed here
  const mats = useMemo(() => {
    const m = getArmorMaterials(tier)
    if (DEBUG && new URLSearchParams(window.location.search).get('lime')) m.under.color.set('#39ff14')
    return m
  }, [tier])
  const naniteMat = useMemo(() => getNaniteMaterial(), [])
  const count = tier === 'high' ? 5200 : tier === 'medium' ? 2600 : 1200
  const sparkScale = tier === 'high' ? 1 : tier === 'medium' ? 0.6 : 0.35
  const reduced = useMemo(prefersReducedMotion, [])
  const portrait = size.width <= 960 || size.width / size.height < 0.95

  // Shader warm-up: one hidden stand-in per armour material (+ the swarm) so every program the suit-up needs is
  // compiled — off the critical path, in parallel where the driver allows — before the first plate is drawn.
  const warm = useMemo(() => {
    const g = new THREE.BoxGeometry(0.01, 0.01, 0.01)
    g.deleteAttribute('uv')
    const s = naniteSize(count)
    const hex = new THREE.CylinderGeometry(s, s, s * 0.32, 6, 1)
    const swarm = new THREE.InstancedMesh(hex, naniteMat, 1)
    swarm.setColorAt(0, new THREE.Color('#ffffff'))
    swarm.frustumCulled = false
    return { g, hex, swarm }
  }, [naniteMat, count])

  useEffect(
    () => () => {
      disposeAll(warm.g, warm.hex)
      warm.swarm.dispose()
    },
    [warm],
  )

  const root = useRef()
  const warmG = useRef()
  const fx = useRef()
  const fx2 = useRef()
  const ringsG = useRef()
  const debrisG = useRef()
  const helm = useRef()
  const helmInner = useRef()
  const reactor = useRef()
  const smokeG = useRef()
  const orbit = useRef()
  const brackets = useRef()
  const shock = useRef()
  const rings = useRef()
  const sparks = useRef()
  const welds = useRef()
  const beam = useRef()
  const debris = useRef()
  const keyLight = useRef()
  const rimR = useRef()
  const rimC = useRef()
  const rimG = useRef()
  const eyeLight = useRef()
  const flashLight = useRef()
  const sourceLocal = useRef(new THREE.Vector3(0, -2, 0))

  const dir = useMemo(
    () => ({
      explode: 0,
      lines: 0,
      charge: 0,
      labels: 0,
      reactorPower: 1,
      reactorVis: 1,
      blast: 0,
      hover: false,
      blink: 0,
      smoke: 1,
      lightScale: 1,
      eyes: 0,
      eyeLight: 0,
      flash: 0,
      asm: 0,
      armorPresence: 0,
      wallFlash: 0,
      wallLevel: 1,
      focus: new THREE.Vector3(2, 0, 0),
    }),
    [],
  )
  const dirRef = useRef(dir)
  const st = useRef({
    intro: 0,
    introDelay: 0.35,
    armed: true,
    ry: 0,
    rx: 0,
    cur: {},
    waitFrames: 0,
    compile: 'idle',
    warm: false,
    asm: 0,
    asmWant: 1,
    lockK: 0,
    lockPos: new THREE.Vector3(),
    recoil: new THREE.Vector3(),
    recoilV: new THREE.Vector3(),
    shotCool: 0,
    shot: null,
  })
  const v = useMemo(
    () => ({
      rWorld: new THREE.Vector3(),
      att: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
      tmp: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      d: new THREE.Vector3(),
      w: new THREE.Vector3(),
    }),
    [],
  )
  const camOff = useMemo(() => ({ x: 0, y: 0, z: 0 }), [])
  const camLook = useMemo(() => ({ x: 0, y: 0, z: 0 }), [])

  // impacts (once per beat) — the power-up, every plate lock, the repulsor shots
  useEffect(() => {
    const kick = (amount) => {
      if (!reduced) scroll.impulse = Math.max(scroll.impulse || 0, amount)
    }
    dir.kick = kick
    dir.onPowerUp = () => {
      if (home.b > 4.4) return
      kick(0.45)
      if (!reduced) {
        dir.flash = 1
        home.flash = Math.max(home.flash, 0.55)
        dir.wallFlash = 1
      }
      if (helm.current) {
        helm.current.getWorldPosition(v.tmp)
        shock.current?.fire(v.tmp, '#f5c04a', 5.5 * (helm.current.scale.x / 1.45), 1.0)
        v.tmp.z += 0.2
        shock.current?.fire(v.tmp, '#7fe9ff', 4 * (helm.current.scale.x / 1.45), 0.75)
        debris.current?.shock(v.tmp, 1.4)
      }
      if (!reduced) beam.current?.flare(v.rWorld, 0.55)
      brackets.current?.lock()
      rings.current?.kick(1.2)
      home.introDone = true
    }
    // SUIT-UP GANTRY: a plate has slammed home → sparks off its face, a weld beam from the ring rig, a jolt; the hero
    // plates (pecs, pauldrons) hit hard: flash, shockwave, debris thrown, the hangar wall lights up
    dir.onPlateLock = (pos, nrm, piece) => {
      const big = piece.big || 0
      sparks.current?.burst(pos, nrm, Math.round((22 + big * 160) * sparkScale), { speed: 2.6 + big * 7, spread: 0.9, life: 0.65 + big * 1.4, size: 1 + big })
      if (rings.current) {
        rings.current.lock(piece.c[1], big)
        welds.current?.fire(rings.current.bandPoint(pos, v.w), pos, big > 0.2 ? '#ffffff' : '#ffd27a')
      }
      kick(0.05 + big * 0.9)
      st.current.lockK = Math.max(st.current.lockK, 0.3 + big * 2.2)
      st.current.lockPos.copy(pos).addScaledVector(nrm, 0.7)
      if (big > 0.2) {
        if (!reduced) home.flash = Math.max(home.flash, big * 0.7)
        dir.wallFlash = Math.max(dir.wallFlash, big * 1.8)
        shock.current?.fire(pos, '#f5c04a', 2.2 + big * 6, 0.6)
        debris.current?.shock(pos, big * 2.5)
      }
    }
    return () => {
      dir.onPowerUp = null
      dir.onPlateLock = null
      dir.kick = null
      scroll.camOffset = { x: 0, y: 0, z: 0 }
      scroll.camLook = { x: 0, y: 0, z: 0 }
      armorUniforms.uReveal.value = 0
      armorUniforms.uScanAmt.value = 0
      armorUniforms.uDiag.value = 0
      resetBeamFx()
      resetHome()
    }
  }, [dir, v, reduced, sparkScale])

  // click / tap on the stage (the DOM layer lets pointer events through to the canvas except on links / buttons)
  useEffect(() => {
    const el = gl.domElement
    const onClick = (e) => {
      const r = el.getBoundingClientRect()
      st.current.shot = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -(((e.clientY - r.top) / r.height) * 2 - 1), power: 1 }
    }
    el.addEventListener('click', onClick)
    return () => el.removeEventListener('click', onClick)
  }, [gl])

  // UNIBEAM: from the reactor through the click point (aimed at a plane in front of the reactor, so the beam comes
  // out towards the viewer and widens with perspective), on until it nearly reaches the lens
  const fireAt = (nx, ny, power) => {
    const s = st.current
    const asp = size.width / Math.max(1, size.height)
    v.a.copy(v.rWorld)
    v.a.z += 0.18
    v.ndc.copy(v.a).project(camera)
    const kick = dir.kick || (() => {})
    dir.blink = 1
    dir.blast = Math.max(dir.blast, 0.7 * power)
    rings.current?.kick(0.7 * power)
    if (Math.hypot((nx - v.ndc.x) * asp, ny - v.ndc.y) < POINT_BLANK) {
      // point-blank: the shot comes straight at the viewer
      beam.current?.flare(v.a, power)
      kick(0.42 * power)
      if (!reduced) home.flash = Math.max(home.flash, 0.75)
      dir.wallFlash = Math.max(dir.wallFlash, 1)
      shock.current?.fire(v.a, '#7fe9ff', 7 * power, 0.9)
      shock.current?.fire(v.a, '#ffffff', 3.5 * power, 0.5)
      debris.current?.shock(v.a, 1.5 * power)
      s.recoilV.z -= 2.4 * power
      return
    }
    v.d.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize()
    const zt = v.a.z + 2.2
    const tt = Math.abs(v.d.z) > 1e-4 ? (zt - camera.position.z) / v.d.z : 10
    v.b.copy(camera.position).addScaledVector(v.d, tt)
    v.d.subVectors(v.b, v.a).normalize()
    let len = 40
    if (v.d.z > 1e-3) len = Math.min(len, (camera.position.z - 1.7 - v.a.z) / v.d.z)
    v.b.copy(v.a).addScaledVector(v.d, Math.max(2, len))
    beam.current?.fire(v.a, v.b, { power, width: (portrait ? 0.3 : 0.4) * (0.8 + 0.2 * power) })
    kick(0.3 * power)
    if (!reduced) home.flash = Math.max(home.flash, 0.22 * power)
    dir.wallFlash = Math.max(dir.wallFlash, 0.35 * power)
    shock.current?.fire(v.a, '#7fe9ff', 2.6 * power, 0.5)
    sparks.current?.burst(v.a, v.d, Math.round(40 * sparkScale * power), { speed: 7, spread: 0.45, hue: 0.9, life: 0.6 })
    debris.current?.blast(v.a, v.b, power)
    s.recoilV.addScaledVector(v.d, -2.2 * power)
  }

  // Shader warm-up, driven from the frame loop (no timers to strand). Starts once the studio environment map exists
  // (its presence is part of the program key). Each queued object is compiled against the real scene's lights and
  // — because Effects render the scene into a render target (no tone mapping, linear output) — against a render
  // target too, so the cached programs match the real draw exactly. With KHR_parallel_shader_compile everything is
  // queued at once and polled; without it, one object per frame with its link forced right away, so the cost is
  // paid in small slices while only the reactor is on stage instead of as one freeze when the suit-up starts.
  const warmStep = () => {
    const s = st.current
    if (s.compile === 'idle') {
      if (!warmG.current || !(scene.environment || ++s.waitFrames > 120)) return
      s.compile = 'running'
      s.warmT0 = performance.now()
      s.parallel = gl.extensions.has('KHR_parallel_shader_compile')
      // none of these groups holds a light (compile(obj, camera, scene) would count those twice)
      s.queue = [...warmG.current.children, fx.current, fx2.current, ringsG.current, debrisG.current, orbit.current].filter(Boolean)
      s.qi = 0
      s.pending = new Set()
      s.rt = tier !== 'low' ? new THREE.WebGLRenderTarget(1, 1) : null
    }
    const steps = s.parallel ? s.queue.length : 1
    for (let k = 0; k < steps && s.qi < s.queue.length; k++) {
      const obj = s.queue[s.qi++]
      const prev = gl.getRenderTarget()
      try {
        if (s.rt) gl.setRenderTarget(s.rt)
        gl.compile(obj, camera, scene).forEach((m) => s.pending.add(m))
      } catch {
        /* a material that cannot be pre-compiled simply compiles on first draw */
      } finally {
        gl.setRenderTarget(prev)
      }
    }
    for (const m of s.pending) {
      const prog = gl.properties.get(m)?.currentProgram
      if (prog && s.parallel && !prog.isReady()) continue
      if (prog && !s.parallel) {
        try {
          prog.getUniforms() // forces the link now
        } catch {
          /* released meanwhile */
        }
      }
      s.pending.delete(m)
    }
    // never hold the suit-up hostage to a driver that is slow to report readiness
    if ((s.qi >= s.queue.length && s.pending.size === 0) || performance.now() - s.warmT0 > 8000) {
      s.compile = 'done'
      s.warm = true
      s.pending.clear()
      s.rt?.dispose()
      s.rt = null
    }
  }
  useEffect(() => () => st.current.rt?.dispose(), [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    // real time (not frame-clamped) so the suit-up keeps its length even on a slow frame rate
    const rdt = Math.min(delta, 0.5)
    const t = state.clock.elapsedTime
    const s = st.current
    const b = updateBeats()
    home.portrait = portrait

    if (s.compile !== 'done') warmStep()
    if (warmG.current) warmG.current.visible = false
    if (helmInner.current) helmInner.current.visible = s.warm

    // ---- nanotech under-suit: intro (time) ∧ scroll — held until the chest geometry exists (it is built in a worker;
    //      on a slow device the reactor idles on stage meanwhile), so the gantry never plays to an empty stage ----
    if (ready && s.warm && !dir.chestReady) s.waitChest = (s.waitChest || 0) + rdt
    if (ready && s.warm && (dir.chestReady || s.waitChest > 20)) {
      if (s.introDelay > 0) s.introDelay -= rdt
      else s.intro = Math.min(1, s.intro + rdt / NANITE_T)
      if (DEBUG || reduced) s.intro = 1
    }
    const A = track(b, T_ARMOR)
    const reveal = Math.min(easeInOut(s.intro), A) * 1.1
    armorUniforms.uReveal.value = reveal
    armorUniforms.uTime.value = t

    // ---- SUIT-UP GANTRY: plates fly in once the under-suit is under way; they eject when the armour leaves ----
    const want = A > 0.6 ? 1 : A < 0.4 ? 0 : s.asmWant
    s.asmWant = want
    if (DEBUG || reduced) s.asm = want ? ASM_END : 0
    else if (want) {
      if (s.intro >= 0.35) s.asm = Math.min(ASM_END, s.asm + rdt / GANTRY_T)
    } else s.asm = Math.max(0, s.asm - rdt / EJECT_T)
    if (DEV && window.__homeAsm != null) s.asm = window.__homeAsm
    dir.asm = s.asm
    dir.armorPresence = A * Math.min(1, s.intro * 1.5 + s.asm)
    home.reveal = Math.min(1, (Math.min(1, reveal / 1.06) * 0.3 + Math.min(1, s.asm) * 0.7) * (s.asm > 0 || reveal > 0 ? 1 : 0))
    let locked = 0
    const lockT = dir.lockT
    if (lockT) for (let i = 0; i < lockT.length; i++) if (s.asm >= lockT[i]) locked++
    home.locked = locked
    home.plates = dir.plates || 0

    // ---- beat values ----
    dir.explode = track(b, T_EXPLODE)
    dir.lines = track(b, T_LINES)
    armorUniforms.uScanAmt.value = track(b, T_SCAN)
    armorUniforms.uScanY.value = Math.sin(t * 1.1) * 1.15
    armorUniforms.uDiag.value = dir.explode
    const C = track(b, T_CHARGE)
    dir.charge = C
    home.charge = C
    dir.labels = track(b, T_LABELS)
    const wR = track(b, T_REACTOR_STAGE)
    const rVis = track(b, T_REACTOR_VIS)
    dir.reactorVis = rVis
    dir.lightScale = track(b, T_LIGHT)
    dir.reactorPower = 0.8 * dir.lightScale
    dir.reactorHud = wR
    dir.smoke = track(b, T_SMOKE)
    dir.wallLevel = dir.lightScale * (0.55 + 0.45 * Math.max(A, wR))
    dir.blink = Math.max(0, dir.blink - dt * 2.2)
    dir.blast = Math.max(0, dir.blast - dt * 1.4)
    dir.flash = Math.max(0, dir.flash - dt * 2.5)
    s.lockK = Math.max(0, s.lockK - dt * 5)

    // ---- recoil (spring): shots push the armour / reactor back along the beam ----
    if (!reduced) {
      s.recoilV.addScaledVector(s.recoil, -90 * dt).multiplyScalar(Math.exp(-11 * dt))
      s.recoil.addScaledVector(s.recoilV, dt)
    }

    // ---- helmet layout ----
    const H = trackObj(b, portrait ? PORT_H : DESK_H, s.cur)
    const g = helm.current
    if (g) {
      g.position.set(H.x, H.y + Math.sin(t * 0.8) * 0.05, H.z).add(s.recoil)
      g.scale.setScalar(H.s)
      dir.focus.copy(g.position)
      // look at the cursor (or at the hovered hero card) relative to where the helmet sits on screen
      v.ndc.copy(g.position).project(state.camera)
      const lk = home.look.active ? home.look : scroll.mouse
      const gain = home.look.active ? 0.75 : 0.42
      const tY = H.ry + THREE.MathUtils.clamp((lk.x - v.ndc.x) * gain, -0.6, 0.6) + Math.sin(t * 0.35) * 0.04
      const tX = H.rx - THREE.MathUtils.clamp((lk.y - v.ndc.y) * gain * 0.6, -0.35, 0.35) + Math.sin(t * 0.5) * 0.02
      const k = 1 - Math.pow(0.03, dt)
      s.ry += (tY - s.ry) * k
      s.rx += (tX - s.rx) * k
      const pose = DEBUG ? DBG_POSE[DEBUG] : null
      if (pose) {
        s.ry = pose[0]
        s.rx = pose[1]
        g.position.set(0, 0.35, 3.2)
      }
      if (helmInner.current) helmInner.current.rotation.set(s.rx, s.ry, Math.sin(t * 0.4) * 0.015)
    }

    // ---- reactor: attached in the chest socket, or centre stage in the repulsor beat; powers down for hero select ----
    const r = reactor.current
    if (r && g) {
      const R = portrait ? PORT_R : DESK_R
      v.att.copy(REACTOR_OFF).multiplyScalar(H.s).add(g.position)
      const sA = REACTOR_SCALE * H.s
      r.position.set(v.att.x + (R.x - v.att.x) * wR, v.att.y + (R.y - v.att.y) * wR, v.att.z + (R.z - v.att.z) * wR)
      if (wR > 0) r.position.addScaledVector(s.recoil, wR)
      // scaled down instead of hidden: its point light must stay in the scene (constant light count)
      r.scale.setScalar(Math.max(0.001, (sA + (R.s - sA) * wR) * rVis))
      // seated in the chest socket it turns exactly with the armour; centre stage it only follows the pointer
      r.rotation.set(s.rx * (1 - wR) + scroll.mouse.y * 0.1 * wR, s.ry * (1 - wR) + scroll.mouse.x * 0.15 * wR, 0)
      // nanite source = reactor centre in helmet space
      r.getWorldPosition(v.rWorld)
      if (helmInner.current) {
        helmInner.current.updateWorldMatrix(true, false)
        sourceLocal.current.copy(v.rWorld)
        helmInner.current.worldToLocal(sourceLocal.current)
      }
      if (orbit.current) {
        orbit.current.position.copy(r.position)
        orbit.current.scale.setScalar(r.scale.x)
      }
    }

    // repulsor discharge when the charge tops out (re-arms when it drops): a full-power unibeam across the screen
    if (C > 0.985 && s.armed) {
      s.armed = false
      dir.blast = 1
      dir.kick?.(0.6)
      if (!reduced) home.flash = Math.max(home.flash, 0.85)
      if (reactor.current) {
        v.tmp.copy(v.rWorld)
        v.tmp.z += 0.4
        shock.current?.fire(v.tmp, '#7fe9ff', 9, 1.1)
        shock.current?.fire(v.tmp, '#ffffff', 5, 0.6)
        // over the top of the copy block (the headline sits mid-left), out through the top-left corner
        fireAt(portrait ? -1.2 : -1.25, portrait ? 1.25 : 1.02, 1.25)
      }
    } else if (C < 0.6) s.armed = true

    // click / tap shots (cool-down; not before the stage is up)
    s.shotCool = Math.max(0, s.shotCool - dt)
    if (DEV && window.__homeShot) {
      s.shot = { power: 1, ...window.__homeShot }
      window.__homeShot = null
    }
    if (s.shot) {
      if (ready && s.shotCool <= 0 && b < 4.9 && (rVis > 0.3 || s.asm >= 1)) {
        fireAt(s.shot.x, s.shot.y, s.shot.power)
        s.shotCool = 0.38
      }
      s.shot = null
    }
    // the live beam keeps shoving debris off its axis
    const bs = beam.current?.state()
    if (bs && bs.t < 0.3) debris.current?.blast(bs.a, bs.b, dt * 4)

    if (smokeG.current && g) {
      smokeG.current.position.x += (g.position.x - smokeG.current.position.x) * (1 - Math.pow(0.2, dt))
      smokeG.current.position.y += (g.position.y - smokeG.current.position.y) * (1 - Math.pow(0.2, dt))
      smokeG.current.position.z = -0.5
    }
    brackets.current?.setVisible(home.introDone ? track(b, T_BRACKETS) * home.reveal : 0)

    // ---- lights (intensities only — never toggled, so the light count is constant) ----
    const ls = dir.lightScale
    if (keyLight.current) keyLight.current.intensity = 1.8 * ls
    if (rimR.current) rimR.current.intensity = 24 * ls
    if (rimC.current) rimC.current.intensity = (14 + C * 30) * ls
    if (rimG.current) rimG.current.intensity = 10 * ls
    if (eyeLight.current) eyeLight.current.intensity = (dir.eyeLight || 0) * 0.9
    const fl = flashLight.current
    if (fl) {
      // one roaming light: the live beam (just ahead of the muzzle) > a plate lock (off its face) > the power-up flash
      if (bs) {
        const die = Math.max(0, (bs.t - 0.3) / 0.5)
        fl.position.copy(bs.a).lerp(bs.b, 0.06)
        fl.intensity = 110 * bs.power * (1 - Math.min(1, die))
        fl.color.copy(LIGHT_BEAM)
      } else if (s.lockK > 0.05) {
        fl.position.copy(s.lockPos)
        fl.intensity = s.lockK * 40
        fl.color.copy(LIGHT_LOCK)
      } else {
        fl.intensity = dir.flash * 120 + dir.blast * 80
        fl.color.copy(LIGHT_FLASH)
        if (g) fl.position.set(g.position.x, g.position.y + 0.4, g.position.z + 3)
      }
    }

    // ---- camera: gentle dolly per beat ----
    camOff.x = track(b, T_CAM_X) * (portrait ? 0 : 1)
    camOff.y = 0
    camOff.z = track(b, T_CAM_Z)
    camLook.x = camOff.x * 0.6
    camLook.y = 0
    camLook.z = 0
    scroll.camOffset = camOff
    scroll.camLook = camLook
  }, -1)

  return (
    <group ref={root}>
      {/* stage atmosphere: the hangar wall far behind, glows, drifting debris through the whole depth */}
      <Backdrop dir={dir} />
      <GlowPlane color={'#e8232a'} intensity={0.34} size={[30, 20]} position={[1.5, 0.4, -8]} />
      <GlowPlane color={'#f5c04a'} intensity={0.12} size={[12, 9]} position={[2.4, 2.6, -6]} softness={2.4} />
      <GlowPlane color={'#7fe9ff'} intensity={0.1} size={[10, 8]} position={[-2.5, -2.4, -6]} softness={2.4} />
      <directionalLight ref={keyLight} position={[3.5, 4.5, 6]} intensity={2.4} color={'#ffe2c4'} />
      <group ref={debrisG}>
        <Debris ref={debris} tier={tier} reduced={reduced} />
      </group>

      {/* shader warm-up stand-ins (never drawn) */}
      <group ref={warmG} visible={false}>
        {Object.values(mats).map((m, i) => (
          <mesh key={i} geometry={warm.g} material={m} />
        ))}
        <primitive object={warm.swarm} />
      </group>

      <group ref={smokeG}>
        <Smoke tier={tier} dirRef={dirRef} />
      </group>

      <group ref={helm}>
        <group ref={helmInner} visible={false}>
          <ChestArmor dir={dir} tier={tier} mats={mats} naniteMat={naniteMat} count={count} sourceRef={sourceLocal} />
        </group>
        {/* rim + eye lights travel with the armour */}
        <pointLight ref={rimR} position={[-2.3, 1.1, -1.6]} color={'#ff3020'} intensity={32} distance={9} decay={2} />
        <pointLight ref={rimC} position={[2.4, -0.5, -1.4]} color={'#7fe9ff'} intensity={14} distance={8} decay={2} />
        <pointLight ref={rimG} position={[0.8, 2.8, 0.6]} color={'#ffd38a'} intensity={14} distance={7} decay={2} />
        <pointLight ref={eyeLight} position={[0, 0.2, 1.6]} color={'#9ff4ff'} intensity={0} distance={2.4} decay={2} />
        <group ref={ringsG}>
          <HoloRings ref={rings} dir={dir} tier={tier} reduced={reduced} />
        </group>
        <LockBrackets ref={brackets} w={HUD_FRAME.bracketW} h={HUD_FRAME.bracketH} position={[0, -0.1, 0.95]} color={'#f5c04a'} />
      </group>

      <group ref={reactor}>
        <Reactor dir={dir} tier={tier} />
      </group>
      <group ref={orbit}>
        <SkillOrbit dir={dir} radius={portrait ? 1.6 : 2.3} compact={portrait} />
      </group>

      <group ref={fx}>
        <LeaderLines dir={dir} compact={portrait} />
        <Shockwaves ref={shock} />
      </group>
      <group ref={fx2}>
        <Sparks ref={sparks} tier={tier} />
        <Welds ref={welds} />
        <Unibeam ref={beam} reduced={reduced} />
      </group>
      <pointLight ref={flashLight} color={'#fff1d0'} intensity={0} distance={14} decay={2} />
    </group>
  )
}
