import * as THREE from 'three'
import { COL, rng } from './gammaConst'

// EJECTA — rock chunks and dust thrown out of the ground by a SMASH, flying AT the camera.
//
// One CPU simulation (stepped once per frame by <Ejecta> inside the persistent canvas), drawn by TWO renderers that
// share the same Float32Arrays:
//   · the page's GL scene draws everything FARTHER than SPLIT from the camera (behind the DOM text)
//   · a transparent overlay canvas above the DOM (sections/EjectaOverlay) draws everything NEARER than SPLIT
// The cut happens per fragment (rocks) / per point (dust) on view depth, so a chunk that bursts through the plane
// of the text is drawn behind it on one side of the cut and in front of it on the other: it really leaves the page
// and passes the lens. Lens-bound chunks can hit the "glass" (ej.lens → a crack flash on the overlay).
// Nothing here allocates per frame.

export const ROCKS = 44
export const DUST = 260
// view depth (world units from the camera) of the DOM text plane: nearer → drawn above the text
export const SPLIT = 7.5
const G = 7.5

const f32 = (n) => new Float32Array(n)
export const ej = {
  // rocks (instanced): matrices / aVel / aHeat are GPU attributes in both renderers
  matrices: f32(ROCKS * 16),
  vel: f32(ROCKS * 3),
  heat: f32(ROCKS),
  pos: f32(ROCKS * 3),
  quat: f32(ROCKS * 4),
  spin: f32(ROCKS * 4), // axis xyz + rad/s
  size: f32(ROCKS * 3),
  age: f32(ROCKS),
  life: f32(ROCKS),
  floor: f32(ROCKS),
  emit: f32(ROCKS),
  kind: new Uint8Array(ROCKS), // 1 = flies at the camera, 2 = lens-bound (can crack the glass), 3 = lobbed
  alive: new Uint8Array(ROCKS),
  rNext: 0,
  // dust (points): position / aSize / aAlpha / aTint are GPU attributes in both renderers
  dPos: f32(DUST * 3),
  dVel: f32(DUST * 3),
  dSize: f32(DUST),
  dSize0: f32(DUST),
  dGrow: f32(DUST),
  dAlpha: f32(DUST),
  dPeak: f32(DUST),
  dTint: f32(DUST),
  dAge: f32(DUST),
  dLife: f32(DUST),
  dDrag: f32(DUST),
  dRise: f32(DUST),
  dNext: 0,
  // budget (set by <Ejecta> from the device tier)
  cap: ROCKS,
  dustCap: DUST,
  scale: 1,
  // state the overlay reads
  time: 0,
  frame: 0, // bumped by every simulation step (the overlay redraws only when the simulation has moved)
  near: 0, // things in front of the text plane this frame (the overlay renders only while > 0)
  camera: null, // the persistent canvas camera (written by <Ejecta>)
  flash: { t0: -10, x: 0, y: 0, power: 0 }, // gamma light flood at a screen point (NDC)
  lens: { t0: -10, x: 0, y: 0, power: 0, seed: 0 }, // a chunk hit the glass at a screen point (NDC)
  active: false,
}

export function resetEjecta() {
  ej.alive.fill(0)
  ej.matrices.fill(0)
  ej.vel.fill(0)
  ej.heat.fill(0)
  ej.dAlpha.fill(0)
  ej.dAge.fill(0)
  ej.dLife.fill(0)
  ej.near = 0
  ej.flash.t0 = -10
  ej.lens.t0 = -10
  ej.camera = null
  ej.active = false
}

// ------------------------------------------------------------------ spawning
const _r = rng(4242)
const R = () => _r()
const _cam = { x: 0, y: 0, z: 10, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, bx: 0, by: 0, bz: 1 }
function readCamera() {
  const c = ej.camera
  if (!c) return false
  const e = c.matrixWorld.elements
  _cam.rx = e[0]
  _cam.ry = e[1]
  _cam.rz = e[2]
  _cam.ux = e[4]
  _cam.uy = e[5]
  _cam.uz = e[6]
  _cam.bx = e[8]
  _cam.by = e[9]
  _cam.bz = e[10]
  _cam.x = e[12]
  _cam.y = e[13]
  _cam.z = e[14]
  return true
}

function slot() {
  const cap = ej.cap
  for (let k = 0; k < cap; k++) {
    const i = (ej.rNext + k) % cap
    if (!ej.alive[i]) {
      ej.rNext = (i + 1) % cap
      return i
    }
  }
  const i = ej.rNext % cap
  ej.rNext = (i + 1) % cap
  return i
}

function initRock(i, kind, x, y, z, vx, vy, vz, size, life, delay) {
  ej.alive[i] = 1
  ej.kind[i] = kind
  ej.age[i] = -delay
  ej.life[i] = life
  ej.pos[i * 3] = x
  ej.pos[i * 3 + 1] = y
  ej.pos[i * 3 + 2] = z
  ej.vel[i * 3] = vx
  ej.vel[i * 3 + 1] = vy
  ej.vel[i * 3 + 2] = vz
  // squat, flat-faced chunks of slab: never two alike
  ej.size[i * 3] = size * (0.8 + R() * 0.6)
  ej.size[i * 3 + 1] = size * (0.55 + R() * 0.5)
  ej.size[i * 3 + 2] = size * (0.8 + R() * 0.6)
  let ax = R() - 0.5
  let ay = R() - 0.5
  let az = R() - 0.5
  const l = Math.hypot(ax, ay, az) || 1
  ax /= l
  ay /= l
  az /= l
  ej.spin[i * 4] = ax
  ej.spin[i * 4 + 1] = ay
  ej.spin[i * 4 + 2] = az
  ej.spin[i * 4 + 3] = (kind === 3 ? 2 : 4) + R() * 7
  ej.quat[i * 4] = R() - 0.5
  ej.quat[i * 4 + 1] = R() - 0.5
  ej.quat[i * 4 + 2] = R() - 0.5
  ej.quat[i * 4 + 3] = 1
  const q = Math.hypot(ej.quat[i * 4], ej.quat[i * 4 + 1], ej.quat[i * 4 + 2], 1)
  for (let k = 0; k < 4; k++) ej.quat[i * 4 + k] /= q
  ej.heat[i] = 0.55 + R() * 0.45
  ej.floor[i] = y - 0.4
  ej.emit[i] = 0
}

function dust(x, y, z, vx, vy, vz, size, grow, peak, tint, life, drag, rise) {
  if (ej.dustCap <= 0) return
  const i = ej.dNext % ej.dustCap
  ej.dNext = (i + 1) % ej.dustCap
  ej.dPos[i * 3] = x
  ej.dPos[i * 3 + 1] = y
  ej.dPos[i * 3 + 2] = z
  ej.dVel[i * 3] = vx
  ej.dVel[i * 3 + 1] = vy
  ej.dVel[i * 3 + 2] = vz
  ej.dSize0[i] = size
  ej.dSize[i] = size
  ej.dGrow[i] = grow
  ej.dPeak[i] = peak
  ej.dTint[i] = tint
  ej.dAge[i] = 0
  ej.dLife[i] = life
  ej.dDrag[i] = drag
  ej.dRise[i] = rise
  ej.dAlpha[i] = 0
}

// A SMASH at world point (x, y, z). `toCam` chunks are thrown at the camera on ballistic arcs that pass beside the
// lens (and, with `lens`, one that is aimed straight at it); `lob` chunks arc up and fall back into the crater.
// `ring` rolls a dust shockwave out across the ground, `blast` throws a wall of dust at the camera.
export function spawnEjecta({ x, y, z, power = 0.6, toCam = 8, lob = 6, lens = false, ring = 18, blast = 0, flash = 0 }) {
  if (!readCamera()) return
  const s = ej.scale
  const nCam = Math.max(toCam > 0 ? 1 : 0, Math.round(toCam * s))
  const nLob = Math.round(lob * s)
  const c = _cam
  const dist = Math.hypot(c.x - x, c.y - y, c.z - z)
  for (let k = 0; k < nCam + (lens ? 1 : 0); k++) {
    const i = slot()
    const isLens = lens && k === nCam
    // aim beside the lens: a ring of offsets in the camera plane, biased outwards so most chunks sweep out past
    // the edges of the frame; the lens-bound one only just misses the centre
    const th = R() * Math.PI * 2
    // a third skim right past the lens (they get huge before they leave the frame), the rest sweep out wide
    const close = !isLens && R() < 0.36
    const rho = isLens ? 0.02 + R() * 0.05 : close ? 0.2 + R() * 0.4 : 0.6 + Math.pow(R(), 0.8) * 2.3
    const ox = Math.cos(th) * rho
    const oy = Math.sin(th) * rho * 0.75
    const behind = isLens ? 0 : 1.5
    const tx = c.x + c.rx * ox + c.ux * oy + c.bx * behind
    const ty = c.y + c.ry * ox + c.uy * oy + c.by * behind
    const tz = c.z + c.rz * ox + c.uz * oy + c.bz * behind
    const sx = x + (R() - 0.5) * 0.7
    const sy = y + 0.1 + R() * 0.2
    const sz = z + (R() - 0.5) * 0.7
    // flight time scales with the distance so far impacts still reach the lens in about a second
    const T = (isLens ? 0.95 : 0.6 + R() * 0.5) * (0.75 + 0.25 * Math.min(1.6, dist / 14)) * (1.1 - 0.2 * power)
    const vx = (tx - sx) / T
    const vy = (ty - sy) / T + 0.5 * G * T
    const vz = (tz - sz) / T
    const size = isLens ? 0.13 + R() * 0.04 : close ? 0.1 + R() * 0.14 : 0.05 + Math.pow(R(), 2.2) * 0.22
    // a stream, not a single burst: chunks keep coming out of the hole for a few tenths of a second
    const delay = isLens ? 0.18 : Math.pow(R(), 1.5) * (0.08 + 0.32 * power)
    initRock(i, isLens ? 2 : 1, sx, sy, sz, vx, vy, vz, size, T * 1.6 + 0.2, delay)
  }
  for (let k = 0; k < nLob; k++) {
    const i = slot()
    const a = R() * Math.PI * 2
    const out = 1.2 + R() * 3.4
    const up = 4.5 + R() * 5 * (0.6 + power)
    const size = 0.08 + Math.pow(R(), 1.6) * 0.32
    initRock(i, 3, x + Math.cos(a) * 0.4, y + 0.05, z + Math.sin(a) * 0.4, Math.cos(a) * out, up, Math.sin(a) * out, size, 3, R() * 0.08)
  }
  // dust shockwave rolling out across the ground (lit gamma from the cracks underneath)
  const nRing = Math.round(ring * Math.max(0.4, s))
  for (let k = 0; k < nRing; k++) {
    const a = (k / Math.max(1, nRing)) * Math.PI * 2 + R() * 0.3
    const sp = (6 + R() * 4) * (0.7 + power * 0.5)
    dust(x + Math.cos(a) * 0.5, y + 0.15 + R() * 0.2, z + Math.sin(a) * 0.5, Math.cos(a) * sp, 0.25 + R() * 0.6, Math.sin(a) * sp, 0.9 + R() * 0.7, 2.2, 0.3 + R() * 0.1, 0.12 + R() * 0.2, 1.5 + R() * 1, 1.5, 0.35)
  }
  // a wall of dust thrown at the camera: it slows (drag) and stops a few units short of the lens
  const nBlast = Math.round(blast * Math.max(0.4, s))
  for (let k = 0; k < nBlast; k++) {
    const th = R() * Math.PI * 2
    const rho = 0.6 + R() * 3.4
    const tx = c.x + c.rx * Math.cos(th) * rho + c.ux * Math.sin(th) * rho * 0.6
    const ty = c.y + c.ry * Math.cos(th) * rho + c.uy * Math.sin(th) * rho * 0.6
    const tz = c.z + c.rz * Math.cos(th) * rho + c.uz * Math.sin(th) * rho * 0.6
    let dx = tx - x
    let dy = ty - y
    let dz = tz - z
    const d = Math.hypot(dx, dy, dz) || 1
    dx /= d
    dy /= d
    dz /= d
    const drag = 1.7
    const reach = Math.max(2, d - 2.4 - R() * 2.5)
    const v0 = reach * drag
    dust(x + (R() - 0.5), y + 0.3 + R() * 0.4, z + (R() - 0.5), dx * v0, dy * v0, dz * v0, 0.7 + R() * 0.7, 1.7, 0.13 + R() * 0.06, 0.04 + R() * 0.08, 1.2 + R() * 0.5, drag, 0.2)
  }
  if (flash > 0 && ej.camera) {
    _p.set(x, y, z).project(ej.camera)
    ej.flash.t0 = ej.time
    ej.flash.x = _p.x
    ej.flash.y = _p.y
    ej.flash.power = flash
  }
  ej.active = true
}

// ------------------------------------------------------------------ simulation
const _p = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _dq = new THREE.Quaternion()
const _ax = new THREE.Vector3()
const _s = new THREE.Vector3()
const _m = new THREE.Matrix4()
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)

function kill(i) {
  ej.alive[i] = 0
  ZERO.toArray(ej.matrices, i * 16)
  ej.vel[i * 3] = ej.vel[i * 3 + 1] = ej.vel[i * 3 + 2] = 0
  ej.heat[i] = 0
}

export function stepEjecta(dt) {
  ej.time += dt
  ej.frame++
  if (!ej.active) return
  const have = readCamera()
  const c = _cam
  const fx = -c.bx
  const fy = -c.by
  const fz = -c.bz
  let near = 0
  let any = false
  for (let i = 0; i < ej.cap; i++) {
    if (!ej.alive[i]) continue
    any = true
    ej.age[i] += dt
    const age = ej.age[i]
    if (age < 0) {
      ZERO.toArray(ej.matrices, i * 16)
      continue
    }
    const o = i * 3
    ej.vel[o + 1] -= G * dt
    ej.pos[o] += ej.vel[o] * dt
    ej.pos[o + 1] += ej.vel[o + 1] * dt
    ej.pos[o + 2] += ej.vel[o + 2] * dt
    const px = ej.pos[o]
    const py = ej.pos[o + 1]
    const pz = ej.pos[o + 2]
    const kind = ej.kind[i]
    const vz = have ? (px - c.x) * fx + (py - c.y) * fy + (pz - c.z) * fz : 99
    if (age > ej.life[i]) {
      kill(i)
      continue
    }
    if (kind !== 3 && vz < (kind === 2 ? 0.32 : 0.15)) {
      // passed the lens (or hit it)
      if (kind === 2 && ej.camera) {
        _p.set(px, py, pz).project(ej.camera)
        ej.lens.t0 = ej.time
        // the strike lands in the open middle of the glass, never on the nav or the HUD corners
        ej.lens.x = Math.max(-0.5, Math.min(0.5, _p.x))
        ej.lens.y = Math.max(-0.42, Math.min(0.42, _p.y))
        ej.lens.power = 1
        ej.lens.seed = (ej.lens.seed + 1) % 17
        if (typeof window !== 'undefined' && window.__portfolioImpulse) window.__portfolioImpulse(0.42)
      }
      kill(i)
      continue
    }
    if (kind === 3 && py < ej.floor[i] && ej.vel[o + 1] < 0) {
      // fell back into the rubble: a small puff where it lands
      dust(px, ej.floor[i] + 0.3, pz, 0, 0.4, 0, 0.35, 1.8, 0.28, 0.1, 0.9, 2, 0.2)
      kill(i)
      continue
    }
    if (vz < SPLIT + 1.5) near++
    // tumble
    const sp = ej.spin[i * 4 + 3]
    _ax.set(ej.spin[i * 4], ej.spin[i * 4 + 1], ej.spin[i * 4 + 2])
    _dq.setFromAxisAngle(_ax, sp * dt)
    _q.set(ej.quat[i * 4], ej.quat[i * 4 + 1], ej.quat[i * 4 + 2], ej.quat[i * 4 + 3]).multiply(_dq)
    ej.quat[i * 4] = _q.x
    ej.quat[i * 4 + 1] = _q.y
    ej.quat[i * 4 + 2] = _q.z
    ej.quat[i * 4 + 3] = _q.w
    // burst out of the ground (grow in), cool down in flight, shrink at the very end of a lob
    const grow = Math.min(1, age / 0.07)
    const end = kind === 3 ? Math.min(1, (ej.life[i] - age) / 0.3) : 1
    const k = grow * end
    _s.set(ej.size[o] * k, ej.size[o + 1] * k, ej.size[o + 2] * k)
    _p.set(px, py, pz)
    _m.compose(_p, _q, _s)
    _m.toArray(ej.matrices, i * 16)
    ej.heat[i] = Math.max(0.25, ej.heat[i] - dt * 0.35)
    // dust trail behind every chunk (denser for the ones coming at the camera)
    ej.emit[i] -= dt
    if (ej.emit[i] <= 0) {
      ej.emit[i] = kind === 3 ? 0.09 : 0.03
      const sz = ej.size[o] * (kind === 3 ? 1.8 : 1.6)
      dust(px, py, pz, ej.vel[o] * 0.05 + (R() - 0.5) * 0.3, ej.vel[o + 1] * 0.05 + 0.25, ej.vel[o + 2] * 0.05 + (R() - 0.5) * 0.3, sz, 2.6, kind === 3 ? 0.2 : 0.22, 0.06 + R() * 0.06, kind === 3 ? 0.6 : 0.36, 2.5, 0.2)
    }
  }
  // dust
  for (let i = 0; i < ej.dustCap; i++) {
    const life = ej.dLife[i]
    if (life <= 0) continue
    ej.dAge[i] += dt
    const a = ej.dAge[i]
    if (a >= life) {
      ej.dLife[i] = 0
      ej.dAlpha[i] = 0
      continue
    }
    any = true
    const o = i * 3
    const dr = Math.exp(-ej.dDrag[i] * dt)
    ej.dVel[o] *= dr
    ej.dVel[o + 1] = ej.dVel[o + 1] * dr + ej.dRise[i] * dt
    ej.dVel[o + 2] *= dr
    ej.dPos[o] += ej.dVel[o] * dt
    ej.dPos[o + 1] += ej.dVel[o + 1] * dt
    ej.dPos[o + 2] += ej.dVel[o + 2] * dt
    const k = a / life
    ej.dSize[i] = ej.dSize0[i] * (1 + (ej.dGrow[i] - 1) * (1 - Math.pow(1 - k, 2)))
    ej.dAlpha[i] = ej.dPeak[i] * Math.min(1, k / 0.08) * Math.pow(1 - k, 1.5)
    if (have) {
      const vz = (ej.dPos[o] - c.x) * fx + (ej.dPos[o + 1] - c.y) * fy + (ej.dPos[o + 2] - c.z) * fz
      if (vz < SPLIT + 1) near++
    }
  }
  const fxOn = ej.time - ej.flash.t0 < 0.7 || ej.time - ej.lens.t0 < 1.6
  ej.near = near + (fxOn ? 1 : 0)
  ej.active = any || fxOn
}

// ------------------------------------------------------------------ shared GPU recipes (one copy per renderer)

// A chunk of slab: an icosahedron with every corner pushed around (keyed on position so the faces stay welded),
// flat-shaded so each facet catches the light like broken basalt.
export function makeRockGeometry() {
  const g = new THREE.IcosahedronGeometry(0.5, 1)
  const p = g.attributes.position
  const h = (x, y, z) => {
    const s = Math.sin(x * 63.1 + y * 17.9 + z * 41.3 + 5.3) * 43758.5453
    return s - Math.floor(s)
  }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const k = 0.68 + 0.55 * h(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100))
    p.setXYZ(i, x * k, y * k, z * k)
  }
  g.computeVertexNormals()
  const vel = new THREE.InstancedBufferAttribute(ej.vel, 3)
  const heat = new THREE.InstancedBufferAttribute(ej.heat, 1)
  vel.setUsage(THREE.DynamicDrawUsage)
  heat.setUsage(THREE.DynamicDrawUsage)
  g.setAttribute('aVel', vel)
  g.setAttribute('aHeat', heat)
  return g
}

export function makeRockMatrices() {
  const a = new THREE.InstancedBufferAttribute(ej.matrices, 16)
  a.setUsage(THREE.DynamicDrawUsage)
  return a
}

// side = +1 keeps what is FARTHER than SPLIT (GL scene), -1 keeps what is NEARER (overlay above the text)
export function makeRockMaterial(side) {
  const near = side < 0
  const mat = new THREE.MeshStandardMaterial({ color: near ? '#323c31' : '#1c231c', roughness: near ? 0.62 : 0.8, metalness: 0.12, flatShading: true, envMapIntensity: 0.6 })
  const uniforms = {
    uSplit: { value: SPLIT },
    uSide: { value: side },
    uStretch: { value: 0.022 },
    uGreen: { value: new THREE.Color(COL.green) },
    // the near layer gets no bloom: its veins and rim burn hotter so the chunks read against the night sky
    uVein: { value: near ? 3.6 : 2.2 },
    uRim: { value: near ? 1.1 : 0.35 },
  }
  mat.userData.uniforms = uniforms
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aVel;\nattribute float aHeat;\nuniform float uStretch;\nvarying vec3 vObj;\nvarying float vHeat;`)
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          // motion smear: the trailing faces are dragged back along the flight path
          vec3 nW = normalize( mat3( instanceMatrix ) * objectNormal );
          float spd = length( aVel );
          if ( spd > 0.01 ) mvPosition.xyz -= aVel * uStretch * smoothstep( 0.1, -0.4, dot( nW, aVel / spd ) );
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;
        vObj = position;
        vHeat = aHeat;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uSplit;\nuniform float uSide;\nuniform vec3 uGreen;\nuniform float uVein;\nuniform float uRim;\nvarying vec3 vObj;\nvarying float vHeat;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n if ( uSide * ( vViewPosition.z - uSplit ) < 0.0 ) discard;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // gamma veins still burning inside the torn-out rock, and a hot rim
          vec3 q = vObj * 6.0;
          float v1 = abs( sin( q.x * 1.3 + 2.1 * sin( q.y * 1.7 + q.z * 0.9 ) ) + sin( q.z * 1.1 - 1.4 * sin( q.x * 0.8 ) ) );
          float mask = smoothstep( 0.15, 0.75, sin( dot( vObj, vec3( 3.1, -2.3, 4.7 ) ) * 2.2 + 0.7 ) * 0.5 + 0.5 );
          float vein = smoothstep( 0.1, 0.0, v1 ) * mask;
          float fres = pow( 1.0 - abs( dot( normal, normalize( vViewPosition ) ) ), 2.5 );
          totalEmissiveRadiance += uGreen * ( vein * uVein * vHeat + fres * uRim * ( 0.4 + 0.6 * vHeat ) );
        }`,
      )
  }
  mat.customProgramCacheKey = () => 'pj-ejecta-rock-v1'
  return mat
}

export function makeDustGeometry() {
  const g = new THREE.BufferGeometry()
  const attr = (arr, n) => {
    const a = new THREE.BufferAttribute(arr, n)
    a.setUsage(THREE.DynamicDrawUsage)
    return a
  }
  g.setAttribute('position', attr(ej.dPos, 3))
  g.setAttribute('aSize', attr(ej.dSize, 1))
  g.setAttribute('aAlpha', attr(ej.dAlpha, 1))
  g.setAttribute('aTint', attr(ej.dTint, 1))
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
  return g
}

const dustVert = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aTint;
  uniform float uScale;
  uniform float uSplit;
  uniform float uSide;
  uniform float uMaxPx;
  varying float vA;
  varying float vTint;
  varying float vSeed;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float vz = -mv.z;
    gl_Position = projectionMatrix * mv;
    float keep = step(0.0, uSide * (vz - uSplit));
    // thin out right at the lens so a puff never becomes an opaque blob over the text
    vA = aAlpha * keep * smoothstep(0.7, 2.6, vz);
    vTint = aTint;
    vSeed = fract(float(gl_VertexID) * 0.6180339);
    gl_PointSize = vA > 0.002 ? min(aSize * uScale / max(vz, 0.3), uMaxPx) : 0.0;
  }
`
const dustFrag = /* glsl */ `
  uniform vec3 uDust;
  uniform vec3 uGreen;
  varying float vA;
  varying float vTint;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float n = 0.72 + 0.28 * sin(c.x * 13.0 + vSeed * 30.0) * sin(c.y * 11.0 - vSeed * 17.0);
    float a = smoothstep(0.5, 0.0, d) * vA * n;
    // rock dust, lit from below by the cracks: the more gamma (tint) the puff carries, the greener its underside
    float under = smoothstep(0.35, -0.3, c.y);
    vec3 col = mix(uDust, uGreen * 0.8, vTint * (0.45 + 0.55 * under));
    gl_FragColor = vec4(col * a, a);
    #include <colorspace_fragment>
  }
`
export function makeDustMaterial(side) {
  return new THREE.ShaderMaterial({
    vertexShader: dustVert,
    fragmentShader: dustFrag,
    uniforms: {
      uScale: { value: 500 },
      uSplit: { value: SPLIT },
      uSide: { value: side },
      uMaxPx: { value: 640 },
      uDust: { value: new THREE.Color('#353d32') },
      uGreen: { value: new THREE.Color(COL.green) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  })
}
