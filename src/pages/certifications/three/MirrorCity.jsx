import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { scroll } from '../../../three/scrollStore'
import { cert } from '../store'

/*
 * THE MIRROR DIMENSION — a whole procedural city that folds around the page.
 *
 * Two mirrored city strips (a floor below the camera axis and a ceiling above it, the ceiling being the floor turned
 * 180° about the axis) are bent in the vertex shader around the view axis: fold 0 = two flat cities facing each other
 * across the void, fold 1 = the strips curl up until they close into a tunnel of skyscrapers pointing inward. The
 * page drives it:
 *   - fold   : per beat (sanctum → codex → spells, the spells run through a closed tunnel) + scroll speed; while the
 *              education record rewinds, the city un-bends with it (TIME REVERSAL)
 *   - flow   : scrolling flies the camera down the tunnel (buildings stream past the screen edges); while time is
 *              rewinding the city streams the other way
 *   - twist  : scroll velocity corkscrews the tunnel (rotation grows with depth) — the kaleidoscope fold
 *   - bulge  : the wall on the side of the focused certification bows outward, bending the city around the content
 *   - wave   : a ring of light races down the tunnel whenever something lands (cert.wave, see castWave)
 *
 * One draw call: an InstancedBufferGeometry of unit boxes (≈1.8k / 1k / 0.55k buildings by tier). Facades get lit
 * windows, glowing edges and a faint iridescent sheen procedurally; the far end fades into the page background.
 */
const R = 9.4 // tunnel radius at full fold (building tips stay just outside the content plane's frame)
const Z_NEAR = 11.5 // buildings wrap from here (just behind the camera) ...
const LEN = 64 // ... back to Z_NEAR - LEN
const IDS = ['certifications-hero', 'certifications-codex', 'certifications-spells', 'certifications-time', 'certifications-close', 'certifications-next']
// fold per beat (time is computed from the rewind), roll speed per beat
const FOLD = [0.4, 0.62, 1, 1, 0.72, 1]

const vert = /* glsl */ `
  attribute vec4 aA; // u (across the strip), w (along the axis), footprint width, footprint depth
  attribute vec4 aB; // height, seed, strip (0 floor / 1 ceiling), spare
  uniform float uFold;
  uniform float uFlow;
  uniform float uRoll;
  uniform float uTwist;
  uniform float uR;
  uniform float uZNear;
  uniform float uLen;
  uniform float uBreath;
  uniform float uTime;
  uniform vec3 uFocus; // angle, amount, spare
  uniform vec2 uCursor; // angle, amount — the city bows away from the pointer
  varying vec3 vLocal;
  varying vec3 vLN;
  varying vec3 vSize;
  varying vec3 vN;
  varying vec3 vView;
  varying float vSeed;
  varying float vRise;
  mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
  void main() {
    float z0 = uZNear - uLen;
    float w = z0 + mod(aA.y + uFlow - z0, uLen);
    // grow out of the surface at the far end, sink again just behind the camera (no popping when wrapping)
    float rise = smoothstep(z0, z0 + 10.0, w) * (1.0 - smoothstep(uZNear - 2.5, uZNear, w));
    float h = aB.x * (0.06 + 0.94 * rise);
    // bend the strip around the axis: bend radius R / fold
    float f = max(uFold, 0.0005);
    float Rb = uR / f;
    float th = aA.x / Rb;
    float s = sin(th);
    float c = cos(th);
    vec2 base = vec2(Rb * s, -uR + Rb * (1.0 - c));
    vec2 up = vec2(-s, c);
    vec2 tg = vec2(c, s);
    if (aB.z > 0.5) { base = -base; up = -up; tg = -tg; }
    vec3 lp = position * vec3(aA.z, h, aA.w);
    vec2 xy = base + tg * lp.x + up * lp.y;
    float z = w + lp.z;
    // kaleidoscope corkscrew: the roll grows with depth while scrolling fast
    float roll = uRoll + uTwist * (z - 6.0);
    mat2 rm = rot2(roll);
    xy = rm * xy;
    // bend around the content (screen space, after the roll) + a slow breathing pulse down the tunnel
    float ang = atan(xy.y, xy.x);
    float da = abs(mod(ang - uFocus.x + 3.14159265, 6.2831853) - 3.14159265);
    float push = uFocus.y * exp(-da * da * 2.2) * smoothstep(-34.0, -6.0, z) * (1.0 - smoothstep(2.0, 9.0, z));
    float dc = abs(mod(ang - uCursor.x + 3.14159265, 6.2831853) - 3.14159265);
    push += uCursor.y * exp(-dc * dc * 3.0) * smoothstep(-30.0, -4.0, z) * (1.0 - smoothstep(3.0, 9.0, z));
    push += uBreath * sin(z * 0.28 + uTime * 1.7);
    float rr = length(xy);
    xy *= (rr + push) / max(rr, 0.001);
    vec3 n = vec3(rm * (tg * normal.x + up * normal.y), normal.z);
    vN = normalize(normalMatrix * n);
    vec4 mv = modelViewMatrix * vec4(xy, z, 1.0);
    vView = mv.xyz;
    vLocal = position;
    vLN = normal;
    vSize = vec3(aA.z, h, aA.w);
    vSeed = aB.y;
    vRise = rise;
    gl_Position = projectionMatrix * mv;
  }
`

const frag = /* glsl */ `
  uniform vec3 uBg;
  uniform vec3 uBody;
  uniform vec3 uWin;
  uniform vec3 uWin2;
  uniform vec3 uEdge;
  uniform vec3 uSheenA;
  uniform vec3 uSheenB;
  uniform vec3 uWaveCol;
  uniform float uTime;
  uniform float uLit;
  uniform float uGreen;
  uniform float uFlash;
  uniform float uWave;
  uniform float uWaveAmt;
  uniform float uFadeNear;
  uniform float uFadeFar;
  uniform vec3 uRes; // drawing-buffer width, height, aspect
  uniform float uGain; // low tier has no bloom: lift the lights a little
  uniform float uCenter; // how dark the city gets behind the middle of the screen (where the copy sits)
  varying vec3 vLocal;
  varying vec3 vLN;
  varying vec3 vSize;
  varying vec3 vN;
  varying vec3 vView;
  varying float vSeed;
  varying float vRise;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec3 n = normalize(vN);
    float depth = -vView.z;
    float fog = smoothstep(uFadeNear, uFadeFar, depth);
    if (fog > 0.995) { gl_FragColor = vec4(uBg, 1.0); return; }
    vec3 an = abs(vLN);
    // face-local 2D coordinates in world units (x across the face, y up the face) and the face size
    vec2 fc;
    vec2 fs;
    float roof = step(0.5, an.y);
    if (an.y > 0.5) { fc = vec2(vLocal.x * vSize.x, vLocal.z * vSize.z) + 0.5 * vec2(vSize.x, vSize.z); fs = vec2(vSize.x, vSize.z); }
    else if (an.x > 0.5) { fc = vec2((vLocal.z + 0.5) * vSize.z, vLocal.y * vSize.y); fs = vec2(vSize.z, vSize.y); }
    else { fc = vec2((vLocal.x + 0.5) * vSize.x, vLocal.y * vSize.y); fs = vec2(vSize.x, vSize.y); }
    float e = min(min(fc.x, fs.x - fc.x), min(fc.y, fs.y - fc.y));
    float aa = fwidth(e) * 1.4 + 0.001;
    float edge = 1.0 - smoothstep(0.012, 0.012 + aa, e);
    // facade: lit window grid
    float face = dot(vLN, vec3(1.0, 2.0, 3.0));
    vec2 wg = fc / vec2(0.21, 0.27);
    vec2 wc = floor(wg);
    vec2 wf = fract(wg);
    float hw = h21(wc + vSeed * 91.7 + face * 13.1);
    float inside = step(0.26, wf.x) * step(wf.x, 0.74) * step(0.28, wf.y) * step(wf.y, 0.74);
    inside *= step(0.07, e) * (1.0 - roof);
    float lit = step(0.74, hw) * inside;
    float tw = 0.7 + 0.3 * sin(uTime * (0.6 + hw * 2.0) + hw * 50.0);
    vec3 wcol = mix(uWin, uWin2, clamp(step(0.95, hw) + uGreen, 0.0, 1.0));
    wcol = mix(wcol, vec3(0.92, 0.82, 1.0), step(0.9, fract(hw * 7.3)) * (1.0 - uGreen));
    // body: dark violet stone, lit from the tunnel end, darker toward the street, iridescent at grazing angles
    float key = clamp(dot(n, normalize(vec3(-0.25, 0.55, 0.8))), 0.0, 1.0);
    float grad = mix(0.4, 1.0, clamp(fc.y / max(fs.y, 0.001), 0.0, 1.0) * (1.0 - roof) + roof);
    vec3 col = uBody * (0.3 + 0.55 * key) * grad;
    float fres = pow(1.0 - abs(dot(n, normalize(-vView))), 3.0);
    col += mix(uSheenA, uSheenB, 0.5 + 0.5 * sin(vSeed * 30.0 + depth * 0.25 + uTime * 0.3)) * fres * 0.1;
    // the wave of light running down the tunnel
    float band = uWaveAmt * exp(-pow((depth - uWave) / 2.4, 2.0));
    col += wcol * lit * tw * (uLit * (0.55 + uFlash * 1.1) + band * 2.0) * uGain;
    col += uEdge * edge * (0.08 + 0.14 * roof + uFlash * 0.4) * uLit * uGain;
    col += uWaveCol * band * (edge * 2.4 + 0.06 + roof * 0.2);
    // keep the middle of the screen (the copy) calm: the city glows at the edges of the frame
    vec2 q = gl_FragCoord.xy / uRes.xy - 0.5;
    q.x *= uRes.z;
    float edgeMask = smoothstep(0.2, 0.86, length(q * vec2(0.78, 1.0)));
    col *= mix(uCenter, 1.0, edgeMask);
    col = mix(col, uBg, fog);
    gl_FragColor = vec4(col, 1.0);
  }
`

function rng(seed) {
  let s = seed * 9301 + 49297
  return () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
}

function buildCity(tier) {
  const cell = tier === 'high' ? 1.12 : tier === 'medium' ? 1.45 : 1.9
  const halfU = (Math.PI * R) / 2 // each strip wraps half the circumference at full fold
  const nu = Math.floor((2 * halfU) / cell)
  const nw = Math.floor(LEN / cell)
  const r = rng(tier === 'high' ? 7 : tier === 'medium' ? 8 : 9)
  const A = []
  const B = []
  for (let strip = 0; strip < 2; strip++) {
    // near rows first: instances draw in buffer order, so this is (mostly) front-to-back and early-z culls the rest
    for (let iw = nw - 1; iw >= 0; iw--) {
      if (iw % 7 === 3) continue // cross streets: rings of gaps that rush past
      for (let iu = 0; iu < nu; iu++) {
        if (iu % 6 === 2) continue // avenues along the axis
        if (r() < 0.12) continue // plazas
        const u = -halfU + (iu + 0.5) * cell + (r() - 0.5) * cell * 0.12
        const w = Z_NEAR - LEN + (iw + 0.5) * cell
        const fw = cell * (0.52 + r() * 0.3)
        const fd = cell * (0.52 + r() * 0.3)
        // mostly low blocks, a few towers; keep the axis (content) clear: max height well under R
        const t = r()
        let h = 0.35 + Math.pow(r(), 2.2) * 1.9
        if (t < 0.07) h = 2.4 + r() * 0.7
        A.push(u, w, fw, fd)
        B.push(h, r(), strip, 0)
      }
    }
  }
  const box = new THREE.BoxGeometry(1, 1, 1)
  box.translate(0, 0.5, 0)
  const g = new THREE.InstancedBufferGeometry()
  g.index = box.index
  g.setAttribute('position', box.getAttribute('position'))
  g.setAttribute('normal', box.getAttribute('normal'))
  g.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(A), 4))
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(B), 4))
  g.instanceCount = A.length / 4
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -20), 1e4)
  return g
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

export default function MirrorCity({ tier = 'high', ready = true }) {
  const scene = useThree((s) => s.scene)
  const geo = useMemo(() => buildCity(tier), [tier])
  const reduced = useMemo(() => (typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false), [])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: {
          uFold: { value: FOLD[0] },
          uFlow: { value: 0 },
          uRoll: { value: 0 },
          uTwist: { value: 0 },
          uR: { value: R },
          uZNear: { value: Z_NEAR },
          uLen: { value: LEN },
          uBreath: { value: 0 },
          uTime: { value: 0 },
          uFocus: { value: new THREE.Vector3(0, 0, 0) },
          uCursor: { value: new THREE.Vector2(0, 0) },
          uBg: { value: new THREE.Color('#08050c') },
          uBody: { value: new THREE.Color('#170c26') },
          uWin: { value: new THREE.Color('#ffa63d') },
          uWin2: { value: new THREE.Color('#38f29a') },
          uEdge: { value: new THREE.Color('#ff8a2e') },
          uSheenA: { value: new THREE.Color('#7b2cbf') },
          uSheenB: { value: new THREE.Color('#3b6bd6') },
          uWaveCol: { value: new THREE.Color('#ffa63d') },
          uLit: { value: 0 },
          uGreen: { value: 0 },
          uFlash: { value: 0 },
          uWave: { value: -10 },
          uWaveAmt: { value: 0 },
          uFadeNear: { value: 10 },
          uFadeFar: { value: 47 },
          uRes: { value: new THREE.Vector3(1, 1, 1) },
          uCenter: { value: 0.2 },
          uGain: { value: 1 },
        },
      }),
    [],
  )
  useLayoutEffect(
    () => () => {
      geo.dispose()
    },
    [geo],
  )
  useLayoutEffect(() => () => mat.dispose(), [mat])
  useLayoutEffect(() => {
    mat.uniforms.uGain.value = tier === 'low' ? 1.6 : 1
  }, [mat, tier])

  const sim = useMemo(() => ({ fold: FOLD[0], flow: 0, roll: 0, twist: 0, lastY: -1, lit: 0, readyAt: -1, focusA: 0, focusAmt: 0, green: 0, w: new Float32Array(IDS.length) }), [])
  const ORANGE_W = useMemo(() => new THREE.Color('#ffa63d'), [])
  const GREEN_W = useMemo(() => new THREE.Color('#38f29a'), [])

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    const t = state.clock.elapsedTime
    const u = mat.uniforms
    const S = sim
    const vh = scroll.vh || state.size.height
    const y = scroll.y || 0
    // beat weights (how much of each section covers the viewport)
    let sum = 0
    for (let i = 0; i < IDS.length; i++) {
      const s = scroll.sections[IDS[i]]
      const w = s ? Math.max(0, Math.min(s.top + s.height, y + vh) - Math.max(s.top, y)) / vh : 0
      S.w[i] = w
      sum += w
    }
    if (sum < 0.001) {
      S.w.fill(0)
      S.w[0] = 1
      sum = 1
    }
    // intro (once, time-based): the world folds — the two flat cities curl up into a closed, spinning tunnel while
    // the relic assembles, then unroll into the sanctum pose as the eye opens
    if (ready && S.readyAt < 0) S.readyAt = t
    const since = S.readyAt < 0 ? -1 : t - S.readyAt
    const ik = reduced ? 1 : since < 0 ? 0 : clamp01((since - 0.2) / 3.2)
    const iease = 1 - Math.pow(1 - ik, 3)
    let foldT = Math.sin(ik * Math.PI) * 0.75 - (1 - ik) * 0.4
    for (let i = 0; i < IDS.length; i++) {
      const f = i === 3 ? 1 - 0.72 * cert.time : FOLD[i] // TIME REVERSAL: the tunnel un-bends as the record heals
      foldT += (S.w[i] / sum) * f
    }
    const vel = scroll.velocity || 0
    const av = Math.min(Math.abs(vel), 120)
    if (!reduced) foldT += Math.min(0.3, av * 0.004)
    S.fold += (Math.max(0, Math.min(1, foldT)) - S.fold) * (1 - Math.pow(0.12, dt))
    u.uFold.value = S.fold

    // flow down the tunnel with scroll (reversed while time rewinds) + a slow idle drift toward the camera
    let dy = S.lastY < 0 ? 0 : y - S.lastY
    S.lastY = y
    if (Math.abs(dy) > vh * 1.5) dy = 0 // route change / beat-rail jump: no lurch
    const wTime = S.w[3] / sum
    const dir = 1 - 2 * wTime * (cert.time < 0.995 ? 1 : 0)
    if (!reduced) S.flow += dy * 0.014 * dir + dt * 0.32
    else S.flow += dt * 0.03
    S.flow %= LEN
    u.uFlow.value = S.flow

    // roll (slow, plus scroll) and the velocity corkscrew
    if (!reduced) {
      S.roll += dt * 0.022 + dy * 0.00035
      const twT = Math.max(-0.035, Math.min(0.035, vel * 0.0011))
      S.twist += (twT - S.twist) * (1 - Math.pow(0.03, dt))
    }
    // the pointer tilts the whole dimension a little (gyroscope) and pushes the nearest wall away
    const mx = scroll.mouse.x
    const my = scroll.mouse.y
    const aspect = state.size.width / Math.max(1, state.size.height)
    u.uRoll.value = S.roll + (1 - iease) * Math.PI * 0.85 + (reduced ? 0 : -mx * 0.12)
    const md = Math.min(1, Math.hypot(mx, my))
    u.uCursor.value.set(Math.atan2(my, mx * aspect), reduced ? 0 : md * md * 1.6)
    u.uTwist.value = S.twist
    u.uTime.value = t
    u.uBreath.value = reduced ? 0 : 0.12 + Math.min(0.5, av * 0.006)

    // bend around the focused certification card (and push harder while it is hovered)
    const wSpells = S.w[2] / sum
    const focused = cert.focus >= 0 && wSpells > 0.2
    const targetAmt = focused ? 1.3 + (cert.hover === cert.focus ? 0.9 : 0) : 0
    const targetA = cert.focusSide > 0 ? 0 : Math.PI
    // ease the angle along the shorter arc
    let dA = targetA - S.focusA
    dA = Math.atan2(Math.sin(dA), Math.cos(dA))
    S.focusA += dA * (1 - Math.pow(0.05, dt))
    S.focusAmt += (targetAmt - S.focusAmt) * (1 - Math.pow(0.08, dt))
    u.uFocus.value.set(S.focusA, S.focusAmt, 0)

    // windows power on after the intro, flare with flashes; emerald while time is being rewound
    const litT = reduced ? 1 : since < 1.9 ? 0.45 : 0.45 + 0.55 * clamp01((since - 1.9) / 1.4)
    S.lit += (litT - S.lit) * (1 - Math.pow(0.1, dt))
    u.uLit.value = S.lit
    // while the world folds during the intro its edges burn like a wireframe of the dimension
    u.uFlash.value = Math.min(1.4, cert.flashOrange * 0.7 + cert.flash * 0.5 + Math.sin(ik * Math.PI) * 1.1)
    const gT = clamp01(wTime * 1.4 * (0.3 + 0.7 * cert.timeVel) + cert.flash * 0.6)
    S.green += (gT - S.green) * (1 - Math.pow(0.05, dt))
    u.uGreen.value = S.green

    // the wave
    const W = cert.wave
    if (W.t >= 0 && reduced) W.t = -1 // reduced motion: no light racing down the tunnel
    if (W.t >= 0) {
      W.t += dt
      u.uWave.value = 1.5 + W.t * 34
      u.uWaveAmt.value = W.amp * Math.exp(-W.t * 0.75) * clamp01(W.t * 12)
      u.uWaveCol.value.copy(W.green ? GREEN_W : ORANGE_W)
      if (W.t > 2.6) {
        W.t = -1
        u.uWaveAmt.value = 0
      }
    }
    if (scene.background && scene.background.isColor) u.uBg.value.copy(scene.background)
    const dpr = state.viewport.dpr
    u.uRes.value.set(state.size.width * dpr, state.size.height * dpr, state.size.width / Math.max(1, state.size.height))
  })

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={-3} />
}
