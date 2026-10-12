import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { stage } from './stage'
import { ptr, usePointer } from './pointer'
import { emitSparks } from './Sparks'
import { scroll, clamp } from '../../../three/scrollStore'
import { age, initXp, disposeAll, hash01, nowSec } from '../signals'
import { CAMERA_Z } from '../../../three/constants'

/* LASER VAULT — the fly-through. A corridor of laser GATES (doorway frames of gunmetal posts with red LED strips,
   each spanned by a sweeping pattern of laser beams: grid, cross, sweep, fan, scanner) recedes into the dark.
   Scrolling DRIVES the corridor toward the camera (stage.travel), so reading the page is a dive through the vault;
   scroll speed brightens the beams, stretches the data-dust streaks and pushes the camera in (ExperienceScene).
   - A gate that reaches the camera passes OVER the copy: the 3D beams fade before they would turn into blurry bands
     behind the text, and the very same beams are drawn in the DOM overlay (svg.xp-lasers, above the content) at
     their projected positions, rushing outward off-screen. They only show while the visitor is scrolling (or for a
     burst), so nothing ever sits across the text at rest.
   - BURST (xp.burst, once per beat: dossier landing, each mission file, the outro): an extra white-hot gate blasts
     from deep in the vault past the camera with a red light flood.
   - TRIPWIRES: the cursor breaks any beam it crosses — the beam flares, sparks spray from the break point (physics)
     and a ring pings under the cursor.
   One instanced draw for all beams, one for the beam end-hits, two for the frames, one LineSegments for the dust.
   Zero allocations per frame. */

const SPACING = 6.4
const D_MIN = 0.55 // closest a gate gets before it wraps to the back
const OVER_FAR = 4.9 // overlay (DOM) takes over inside this distance
const PER_GATE = 4
const MAX_OVER = 8 // overlay beams (2 svg lines each)
const HEIGHT = 7.4
const TYPES = 5

const RED = new THREE.Color(1.45, 0.05, 0.12)
const HOT = new THREE.Color(2.6, 1.5, 1.6)
const tmpQ = new THREE.Quaternion()
const tmpP = new THREE.Vector3()
const tmpS = new THREE.Vector3()
const tmpM = new THREE.Matrix4()
const ZAX = new THREE.Vector3(0, 0, 1)
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)
const col = new THREE.Color()
const pa = new THREE.Vector3()
const pb = new THREE.Vector3()
const obj = new THREE.Object3D()

/* ---------------------------------------------------------------- shaders */
const beamVert = /* glsl */ `
  uniform float uPix;
  uniform float uWidth;
  varying vec2 vUv;
  varying float vDepth;
  varying float vPxW;
  varying float vLen;
  varying float vSeed;
  varying vec3 vCol;
  void main() {
    vec4 c = instanceMatrix * vec4(position.x, 0.0, 0.0, 1.0);
    vec3 ax = normalize(instanceMatrix[1].xyz);
    vec4 mvc = modelViewMatrix * c;
    float depth = max(0.05, -mvc.z);
    float w = max(uWidth, uPix * depth * 7.0);
    vec4 mv = modelViewMatrix * vec4(c.xyz + ax * position.y * w, 1.0);
    gl_Position = projectionMatrix * mv;
    vUv = uv;
    vDepth = depth;
    vPxW = w / (uPix * depth);
    vLen = length(instanceMatrix[0].xyz);
    vSeed = float(gl_InstanceID);
    vCol = instanceColor;
  }
`
const beamFrag = /* glsl */ `
  uniform float uTime;
  uniform vec2 uNear;
  uniform vec2 uFar;
  varying vec2 vUv;
  varying float vDepth;
  varying float vPxW;
  varying float vLen;
  varying float vSeed;
  varying vec3 vCol;
  void main() {
    float px = abs(vUv.y - 0.5) * vPxW;            // pixels from the beam's centre line
    float core = exp(-px * px * 0.9);
    float glow = exp(-px / max(1.0, vPxW * 0.16)) * 0.42;
    float s = vUv.x * vLen;
    float dash = pow(max(0.0, sin(s * 2.2 - uTime * (7.0 + mod(vSeed, 3.0)) + vSeed * 1.7)), 30.0);
    float ends = smoothstep(0.0, 0.015, vUv.x) * smoothstep(1.0, 0.985, vUv.x);
    float fade = smoothstep(uNear.x, uNear.y, vDepth) * (1.0 - smoothstep(uFar.x, uFar.y, vDepth));
    float flick = 0.9 + 0.1 * sin(uTime * 37.0 + vSeed * 3.1);
    vec3 c = vCol * (glow + core * 0.9 + dash * (core * 1.4 + glow)) + vec3(1.0, 0.72, 0.76) * core * min(1.5, vCol.r) * 0.7;
    gl_FragColor = vec4(c * ends * fade * flick, 1.0);
  }
`
const hitVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vDepth;
  void main() {
    vUv = uv;
    vCol = instanceColor;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`
const hitFrag = /* glsl */ `
  uniform vec2 uNear;
  uniform vec2 uFar;
  varying vec2 vUv;
  varying vec3 vCol;
  varying float vDepth;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float g = exp(-d * d * 6.0) * 0.55 + exp(-d * 18.0) * 1.6;
    float fade = smoothstep(uNear.x, uNear.y, vDepth) * (1.0 - smoothstep(uFar.x, uFar.y, vDepth));
    gl_FragColor = vec4(vCol * g * fade, 1.0);
  }
`
// data dust: streaks rushing toward the camera with the travel, stretched by scroll speed
const dustVert = /* glsl */ `
  attribute vec4 aBase; // x, y, phase (0..1 of the corridor length), tail flag
  uniform float uTravel;
  uniform float uLen;
  uniform float uCamZ;
  uniform float uStretch;
  uniform float uTime;
  varying float vA;
  varying float vTail;
  void main() {
    float d = 0.6 + mod(aBase.z * uLen - uTravel - uTime * 0.35, uLen);
    float z = uCamZ - d - aBase.w * uStretch * (0.6 + 0.4 * fract(aBase.z * 13.0));
    vec4 mv = modelViewMatrix * vec4(aBase.x, aBase.y, z, 1.0);
    gl_Position = projectionMatrix * mv;
    vA = smoothstep(0.8, 3.0, d) * (1.0 - smoothstep(uLen * 0.55, uLen, d));
    vTail = aBase.w;
  }
`
const dustFrag = /* glsl */ `
  uniform float uPower;
  varying float vA;
  varying float vTail;
  void main() {
    vec3 c = mix(vec3(2.2, 1.4, 1.5), vec3(1.2, 0.04, 0.1), vTail);
    gl_FragColor = vec4(c * vA * uPower * (1.0 - vTail * 0.85), 1.0);
  }
`

/* ---------------------------------------------------------------- gate patterns */
// Writes up to PER_GATE beams for gate `g` (type `type`) into `out` as [cx, cy, angle, power] in gate space
// (x across the corridor, y up from the floor). Unused slots get power 0.
function setB(out, k, cx, cy, a, p = 1) {
  out[k * 4] = cx
  out[k * 4 + 1] = cy
  out[k * 4 + 2] = a
  out[k * 4 + 3] = p
}
function pattern(type, g, t, W, out) {
  const s = hash01(g, 3) * 6.28
  for (let k = 0; k < PER_GATE; k++) out[k * 4 + 3] = 0
  if (type === 0) {
    // grid: three horizontals breathing up/down + one vertical scanner
    for (let k = 0; k < 3; k++) setB(out, k, 0, HEIGHT * (0.16 + 0.24 * k) + Math.sin(t * 0.7 + s + k) * 0.32, Math.sin(t * 0.3 + k) * 0.03)
    setB(out, 3, Math.sin(t * 0.45 + s) * W * 0.32, HEIGHT * 0.5, Math.PI / 2)
  } else if (type === 1) {
    // cross: an X that slowly scissors, plus an ankle-height tripwire
    const a = 0.36 + 0.12 * Math.sin(t * 0.5 + s)
    const cx = Math.sin(t * 0.35 + s) * 1.2
    setB(out, 0, cx, HEIGHT * 0.42, a)
    setB(out, 1, cx, HEIGHT * 0.42, -a)
    setB(out, 2, 0, 0.42 + Math.sin(t * 1.1 + s) * 0.12, 0)
  } else if (type === 2) {
    // sweep: four parallel slanted beams marching up through the gate
    for (let k = 0; k < 4; k++) {
      const y = ((t * 0.55 + k * 0.25 + s) % 1) * HEIGHT
      setB(out, k, 0, y, 0.14 + 0.04 * Math.sin(t * 0.4 + s), Math.sin(Math.PI * (y / HEIGHT)))
    }
  } else if (type === 3) {
    // fan: four beams from an emitter at the floor corner
    const side = g % 2 ? 1 : -1
    for (let k = 0; k < 4; k++) {
      const a = 0.1 + k * 0.19 + Math.sin(t * 0.6 + s) * 0.07
      setB(out, k, (side * W) / 2, 0.08, side > 0 ? Math.PI - a : a)
    }
  } else {
    // scanner: three verticals sweeping across + a waist-high horizontal
    for (let k = 0; k < 3; k++) {
      const x = (((t * 0.16 + k / 3 + s) % 1) - 0.5) * W
      setB(out, k, x, HEIGHT * 0.5, Math.PI / 2 + 0.05 * Math.sin(t + k))
    }
    setB(out, 3, 0, HEIGHT * 0.3 + Math.sin(t * 0.8 + s) * 0.5, 0)
  }
}

// Clips the infinite line through (cx, cy) at angle a to the gate rectangle; returns false when it misses.
const seg = { x0: 0, y0: 0, x1: 0, y1: 0, len: 0 }
function clipLine(cx, cy, a, W) {
  const dx = Math.cos(a)
  const dy = Math.sin(a)
  let s0 = -1e6
  let s1 = 1e6
  const hw = W / 2
  if (Math.abs(dx) > 1e-5) {
    const a1 = (-hw - cx) / dx
    const a2 = (hw - cx) / dx
    s0 = Math.max(s0, Math.min(a1, a2))
    s1 = Math.min(s1, Math.max(a1, a2))
  } else if (cx < -hw || cx > hw) return false
  if (Math.abs(dy) > 1e-5) {
    const b1 = (0 - cy) / dy
    const b2 = (HEIGHT - cy) / dy
    s0 = Math.max(s0, Math.min(b1, b2))
    s1 = Math.min(s1, Math.max(b1, b2))
  } else if (cy < 0 || cy > HEIGHT) return false
  if (s1 - s0 < 0.05) return false
  seg.x0 = cx + dx * s0
  seg.y0 = cy + dy * s0
  seg.x1 = cx + dx * s1
  seg.y1 = cy + dy * s1
  seg.len = s1 - s0
  return true
}

// pixel distance from (px, py) to the segment (ax, ay)-(bx, by); also returns the parameter in segT
let segT = 0
function distToSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const l2 = vx * vx + vy * vy
  let u = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0
  u = Math.max(0, Math.min(1, u))
  segT = u
  const qx = ax + vx * u - px
  const qy = ay + vy * u - py
  return Math.sqrt(qx * qx + qy * qy)
}

/* ---------------------------------------------------------------- component */
export default function LaserVault({ tier = 'high', reduced = false }) {
  const { camera, size } = useThree()
  usePointer() // tripwires read the raw pointer (ref-counted window listeners, removed on unmount)
  const nGates = tier === 'high' ? 10 : tier === 'medium' ? 8 : 6
  const nDust = reduced ? 0 : tier === 'high' ? 280 : tier === 'medium' ? 150 : 70
  const L = nGates * SPACING
  const total = (nGates + 1) * PER_GATE // + the burst gate
  const beams = useRef()
  const hits = useRef()
  const posts = useRef()
  const strips = useRef()
  const dustRef = useRef()
  const st = useRef({ travel: 0, vel: 0, lastY: 0, lastBurst: 0, ring: 0, ringX: 0, ringY: 0, svg: null, lines: null, flash: null, ringEl: null, shown: false })
  const scratch = useMemo(() => new Float32Array(PER_GATE * 4), [])
  const trip = useMemo(() => new Float32Array(total), [total])
  const beamCol = useMemo(() => new Float32Array(total * 3), [total])
  const hitCol = useMemo(() => new Float32Array(total * 2 * 3), [total])
  const stripCol = useMemo(() => new Float32Array(nGates * 2 * 3), [nGates])

  const mats = useMemo(() => {
    const beam = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPix: { value: 0.001 },
        uWidth: { value: 0.15 },
        uNear: { value: new THREE.Vector2(1.6, 3.8) },
        uFar: { value: new THREE.Vector2(L * 0.3, L * 0.92) },
      },
    })
    const hit = new THREE.ShaderMaterial({
      vertexShader: hitVert,
      fragmentShader: hitFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uNear: beam.uniforms.uNear, uFar: beam.uniforms.uFar },
    })
    const post = new THREE.MeshStandardMaterial({ color: '#17191f', metalness: 0.92, roughness: 0.34, envMapIntensity: 1.1, emissive: '#2a0006', emissiveIntensity: 0.4 })
    const strip = new THREE.MeshBasicMaterial({ toneMapped: false })
    const dust = new THREE.ShaderMaterial({
      vertexShader: dustVert,
      fragmentShader: dustFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTravel: { value: 0 },
        uLen: { value: L },
        uCamZ: { value: CAMERA_Z },
        uStretch: { value: 0.05 },
        uTime: { value: 0 },
        uPower: { value: 0.5 },
      },
    })
    return { beam, hit, post, strip, dust }
  }, [L])
  const geos = useMemo(() => {
    const dust = new THREE.BufferGeometry()
    const base = new Float32Array(Math.max(1, nDust) * 2 * 4)
    for (let i = 0; i < nDust; i++) {
      const x = (hash01(i, 1) - 0.5) * 22
      const y = stage.floorY + 0.2 + Math.pow(hash01(i, 2), 1.4) * HEIGHT
      const ph = hash01(i, 4)
      for (let e = 0; e < 2; e++) {
        const o = (i * 2 + e) * 4
        base[o] = x
        base[o + 1] = y
        base[o + 2] = ph
        base[o + 3] = e
      }
    }
    dust.setAttribute('aBase', new THREE.BufferAttribute(base, 4))
    // positions are computed in the shader; a dummy position attribute keeps three happy (draw range + bounds)
    dust.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, nDust) * 2 * 3), 3))
    dust.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -20), 1e4)
    return { dust }
  }, [nDust])
  useEffect(() => () => disposeAll(Object.values(mats), Object.values(geos)), [mats, geos])

  // the DOM overlay this part draws into (rendered by ExperiencePage); re-found after HMR / remounts
  const findOverlay = () => {
    const s = st.current
    if (s.svg && s.svg.isConnected) return s.svg
    s.svg = document.querySelector('.xp-lasers')
    if (!s.svg) return null
    s.lines = Array.from(s.svg.querySelectorAll('.xp-lz-beam'))
    s.flash = s.svg.querySelector('.xp-lz-flash')
    s.ringEl = s.svg.querySelector('.xp-lz-ring')
    s.shown = false
    return s.svg
  }
  useEffect(
    () => () => {
      const s = st.current
      if (s.svg) s.svg.style.visibility = 'hidden'
      stage.travel = 0
      stage.vel = 0
    },
    [],
  )

  useFrame((state, dt) => {
    const bi = beams.current
    const hi = hits.current
    if (!bi || !hi) return
    const s = st.current
    const t = state.clock.elapsedTime
    const x = initXp()
    const vh = scroll.vh || size.height
    const aspect = size.width / Math.max(1, size.height)
    const W = clamp(7.68 * aspect * 1.25, 5, 16)
    const yF = stage.floorY

    // --- drive: scroll position → corridor travel; scroll speed → beam power, dust stretch (shared via stage)
    const target = reduced ? 0 : ((scroll.y || 0) / Math.max(1, vh)) * 6.3
    s.travel += (target - s.travel) * (1 - Math.pow(0.0005, Math.min(dt, 0.5)))
    // scroll speed measured in px / s of REAL time (not per frame), so it settles in real time on any frame rate
    const dr = Math.min(Math.max(dt, 1 / 240), 0.5)
    const sy = scroll.y || 0
    const pxs = Math.abs(sy - s.lastY) / dr
    s.lastY = sy
    const v = reduced ? 0 : Math.min(1, pxs / 1500)
    s.vel += (v - s.vel) * (1 - Math.pow(v > s.vel ? 0.0005 : 0.03, dr))
    stage.travel = s.travel
    stage.vel = s.vel

    // --- burst gate (once per beat)
    if (x.burst !== s.lastBurst) s.lastBurst = x.burst
    const ba = age(x.burst)
    const BURST_T = 0.85
    const bk = ba >= 0 && ba < BURST_T && !reduced ? ba / BURST_T : -1
    const burstD = bk < 0 ? -1 : 18 - (18 - D_MIN) * Math.pow(bk, 2.2)
    const burstP = (x.burstPower || 1) * (bk < 0 ? 0 : 1)

    // --- uniforms
    const mu = mats.beam.uniforms
    mu.uTime.value = reduced ? 0 : t
    mu.uPix.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, size.height)
    // at rest the gates between the camera and the emblem stand back (nothing bright across the copy); scrolling
    // lets them come all the way in, where the DOM overlay takes over
    mu.uNear.value.set(1.6, 8.2 - 4.4 * Math.min(1, s.vel * 1.5 + (bk >= 0 ? 1 : 0)))
    const du = mats.dust.uniforms
    du.uTravel.value = s.travel
    du.uTime.value = reduced ? 0 : t
    du.uStretch.value = 0.04 + s.vel * 3.4 + (bk >= 0 ? 2.5 * Math.sin(Math.PI * bk) : 0)
    du.uPower.value = 0.25 + 0.9 * s.vel
    du.uCamZ.value = camera.position.z

    // --- overlay + pointer
    const svg = findOverlay()
    camera.updateMatrixWorld()
    const W2 = size.width
    const H2 = size.height
    const ptrLive = !ptr.touch && ptr.inside && nowSec() - ptr.moved < 0.25
    let over = 0
    const fl = Math.exp(-Math.max(0, age(x.arc)) * 3) * (x.arcPower || 0) * (x.arc ? 1 : 0)

    const camZ = camera.position.z
    const armAll = Math.min(1, s.vel * 2.2 + fl * 0.8)
    let bIdx = 0
    for (let g = 0; g <= nGates; g++) {
      const isBurst = g === nGates
      let dist
      if (isBurst) dist = burstD
      else dist = D_MIN + (((g * SPACING - s.travel) % L) + L) % L
      const zg = camZ - dist
      const alive = dist > 0
      const type = isBurst ? 0 : (g * 2 + 1) % TYPES
      // reduced motion: the gates hold one still pattern (no sweeping beams)
      pattern(type, g, reduced ? 0 : t, W, scratch)
      // gate power: idle glow, scroll speed, decrypt flares; the burst gate is white-hot
      const gp = isBurst ? 1.6 * burstP : 0.1 + 0.5 * s.vel + fl * 0.3 + (x.hover >= 0 ? 0.05 : 0)
      // overlay share of this gate (only while moving, or for the burst)
      const overA = !alive || reduced ? 0 : clamp((OVER_FAR - dist) / 1.5, 0, 1) * clamp((dist - D_MIN) / 0.5, 0, 1) * (isBurst ? burstP : Math.min(1, s.vel * 1.6))

      for (let k = 0; k < PER_GATE; k++, bIdx++) {
        // at rest a gate keeps only its first two beams armed (calm, readable); moving arms the full pattern
        const p = scratch[k * 4 + 3] * (k < 2 || isBurst ? 1 : armAll)
        if (!alive || p <= 0.001 || !clipLine(scratch[k * 4], scratch[k * 4 + 1], scratch[k * 4 + 2], W)) {
          bi.setMatrixAt(bIdx, ZERO)
          hi.setMatrixAt(bIdx * 2, ZERO)
          hi.setMatrixAt(bIdx * 2 + 1, ZERO)
          continue
        }
        const a = scratch[k * 4 + 2]
        // world endpoints
        const ax = seg.x0
        const ay = seg.y0 + yF
        const bx = seg.x1
        const by = seg.y1 + yF
        tmpP.set((ax + bx) / 2, (ay + by) / 2, zg)
        tmpQ.setFromAxisAngle(ZAX, a)
        tmpS.set(seg.len, 1, 1)
        tmpM.compose(tmpP, tmpQ, tmpS)
        bi.setMatrixAt(bIdx, tmpM)

        // project for the overlay and the tripwire test
        pa.set(ax, ay, zg).project(camera)
        pb.set(bx, by, zg).project(camera)
        const sax = (pa.x * 0.5 + 0.5) * W2
        const say = (-pa.y * 0.5 + 0.5) * H2
        const sbx = (pb.x * 0.5 + 0.5) * W2
        const sby = (-pb.y * 0.5 + 0.5) * H2

        // TRIPWIRE: the cursor breaks beams it crosses (beams far enough to be seen in 3D)
        if (ptrLive && dist > 3.2 && dist < 34 && !isBurst && nowSec() - trip[bIdx] > 0.6) {
          if (distToSeg(ptr.px, ptr.py, sax, say, sbx, sby) < 7) {
            trip[bIdx] = nowSec()
            const wx = ax + (bx - ax) * segT
            const wy = ay + (by - ay) * segT
            emitSparks(wx, wy, zg, tier === 'low' ? 6 : 12, { speed: 2.6 + 0.04 * dist, up: 1.2, life: 0.8 })
            s.ring = nowSec()
            s.ringX = ptr.px
            s.ringY = ptr.py
          }
        }
        const ta = nowSec() - trip[bIdx]
        const tf = ta < 0.5 ? Math.exp(-ta * 6) : 0
        const pw = gp * p
        col.copy(RED).multiplyScalar(pw * (1 - tf * 0.3)).lerp(HOT, Math.min(1, tf + (isBurst ? 0.35 : 0)))
        bi.setColorAt(bIdx, col)

        // end hits (where the beam meets the frame / floor)
        const hs = 0.42 + 0.3 * pw
        obj.position.set(ax, ay, zg + 0.01)
        obj.scale.set(hs, hs, 1)
        obj.updateMatrix()
        hi.setMatrixAt(bIdx * 2, obj.matrix)
        obj.position.set(bx, by, zg + 0.01)
        obj.updateMatrix()
        hi.setMatrixAt(bIdx * 2 + 1, obj.matrix)
        col.copy(RED).multiplyScalar(pw * 0.9).lerp(HOT, tf * 0.8)
        hi.setColorAt(bIdx * 2, col)
        hi.setColorAt(bIdx * 2 + 1, col)

        // DOM overlay over the copy
        if (svg && overA > 0.01 && over < MAX_OVER) {
          const el = s.lines[over]
          if (el) {
            // a unit line (0,0)-(1,0) placed by one transform; strokes are non-scaling, so widths stay in px
            const lim = 2e4
            const x0 = clamp(sax, -lim, lim)
            const y0 = clamp(say, -lim, lim)
            const ddx = clamp(sbx, -lim, lim) - x0
            const ddy = clamp(sby, -lim, lim) - y0
            const cw = clamp(1.9 / Math.max(0.6, dist), 0.9, 3.2) * (isBurst ? 1.5 : 1)
            el.setAttribute(
              'transform',
              `translate(${x0.toFixed(1)} ${y0.toFixed(1)}) rotate(${((Math.atan2(ddy, ddx) * 180) / Math.PI).toFixed(2)}) scale(${Math.max(1, Math.hypot(ddx, ddy)).toFixed(1)} 1)`,
            )
            el.style.setProperty('--w', cw.toFixed(2))
            el.style.opacity = (overA * Math.min(1, p * 1.2)).toFixed(3)
            if (el.__hot !== isBurst) {
              el.__hot = isBurst
              el.classList.toggle('is-hot', isBurst)
            }
          }
          over++
        }
      }
      // frames: two posts + lintel, two LED strips, per normal gate
      if (!isBurst) {
        const pi = posts.current
        const si = strips.current
        if (pi && si) {
          const sh = 0.16
          for (let side = 0; side < 2; side++) {
            const sx = (side ? 1 : -1) * (W / 2 + sh / 2)
            obj.position.set(sx, yF + HEIGHT / 2, zg)
            obj.scale.set(sh, HEIGHT, 0.32)
            obj.updateMatrix()
            pi.setMatrixAt(g * 3 + side, obj.matrix)
            obj.position.set(sx - (side ? 1 : -1) * (sh / 2 + 0.012), yF + HEIGHT / 2, zg + 0.1)
            obj.scale.set(0.022, HEIGHT * 0.94, 0.022)
            obj.updateMatrix()
            si.setMatrixAt(g * 2 + side, obj.matrix)
            col.copy(RED).multiplyScalar(0.6 + 0.9 * gp)
            si.setColorAt(g * 2 + side, col)
          }
          obj.position.set(0, yF + HEIGHT + sh / 2, zg)
          obj.scale.set(W + sh * 2, sh, 0.32)
          obj.updateMatrix()
          pi.setMatrixAt(g * 3 + 2, obj.matrix)
        }
      }
    }
    bi.instanceMatrix.needsUpdate = true
    hi.instanceMatrix.needsUpdate = true
    if (bi.instanceColor) bi.instanceColor.needsUpdate = true
    if (hi.instanceColor) hi.instanceColor.needsUpdate = true
    if (posts.current) posts.current.instanceMatrix.needsUpdate = true
    if (strips.current) {
      strips.current.instanceMatrix.needsUpdate = true
      if (strips.current.instanceColor) strips.current.instanceColor.needsUpdate = true
    }

    // --- overlay bookkeeping: hide unused lines, light flood on the burst pass, tripwire ping ring
    if (svg) {
      for (let i = over; i < s.lines.length; i++) if (s.lines[i].style.opacity !== '0') s.lines[i].style.opacity = '0'
      const flood = bk < 0 ? 0 : Math.exp(-Math.pow((bk - 0.93) * 9, 2)) * 0.2 * burstP
      if (s.flash) s.flash.style.opacity = flood.toFixed(3)
      const ra = nowSec() - s.ring
      const ringOn = s.ring && ra < 0.55
      if (s.ringEl) {
        if (ringOn) {
          const k = ra / 0.55
          s.ringEl.setAttribute('cx', s.ringX.toFixed(1))
          s.ringEl.setAttribute('cy', s.ringY.toFixed(1))
          s.ringEl.setAttribute('r', (4 + 30 * (1 - Math.pow(1 - k, 3))).toFixed(1))
          s.ringEl.style.opacity = ((1 - k) * 0.9).toFixed(3)
        } else if (s.ringEl.style.opacity !== '0') s.ringEl.style.opacity = '0'
      }
      const want = over > 0 || flood > 0.002 || ringOn
      if (want !== s.shown) {
        s.shown = want
        svg.style.visibility = want ? 'visible' : 'hidden'
      }
    }
  })

  return (
    <group>
      <instancedMesh ref={beams} args={[null, null, total]} material={mats.beam} frustumCulled={false} renderOrder={2}>
        <instancedBufferAttribute attach="instanceColor" args={[beamCol, 3]} />
        <planeGeometry args={[1, 1]} />
      </instancedMesh>
      <instancedMesh ref={hits} args={[null, null, total * 2]} material={mats.hit} frustumCulled={false} renderOrder={2}>
        <instancedBufferAttribute attach="instanceColor" args={[hitCol, 3]} />
        <planeGeometry args={[1, 1]} />
      </instancedMesh>
      <instancedMesh ref={posts} args={[null, null, nGates * 3]} material={mats.post} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <instancedMesh ref={strips} args={[null, null, nGates * 2]} material={mats.strip} frustumCulled={false}>
        <instancedBufferAttribute attach="instanceColor" args={[stripCol, 3]} />
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      {nDust > 0 && <lineSegments ref={dustRef} geometry={geos.dust} material={mats.dust} frustumCulled={false} renderOrder={1} />}
    </group>
  )
}
