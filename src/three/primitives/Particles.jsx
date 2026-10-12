import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { scroll } from '../scrollStore'
import { palette } from '../constants'
import { simplex3D, curlNoise } from '../shaders/noise.glsl.js'
import { fx, fxNow } from '../../fx/fxState'

// Embers / sparks drifting through the whole scene: red and gold points moved by curl noise in the vertex shader.
// The cloud is tall enough to span every section and follows the camera's y so it never runs out.
//
// G3 · cursor force field: every ember is pushed away from the cursor (in screen space, so every depth layer of the
// cloud reacts) with a swirl, and from a short wake of past cursor positions that relaxes over ~0.6 s — it reads
// like stirring a fluid. Shock ripples (clicks, finger taps, impacts, page transitions) blast a ring of embers
// outward. Disturbed embers flare brighter. All of it is stateless math in the vertex shader (no CPU sim).
const TRAIL = 6

const vert = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uAspect;
  uniform float uRadius;
  uniform vec3 uTrail[${TRAIL}];
  uniform vec4 uShock[4];
  attribute float aSeed;
  attribute float aSize;
  varying float vSeed;
  varying float vAlpha;
  varying float vHeat;
  ${simplex3D}
  ${curlNoise}
  void main() {
    vSeed = aSeed;
    vec3 p = position;
    float t = uTime * 0.12 + aSeed * 10.0;
    vec3 c = curl(p * 0.15 + vec3(0.0, t * 0.3, 0.0));
    p += c * (0.6 + aSeed * 0.8);
    p.y += sin(t + aSeed * 6.28) * 0.4;
    // drift upward with page scroll, wrapped around the (static) camera so the field never runs out
    float h = 26.0;
    p.y = mod(p.y + uScroll + h * 0.5, h) - h * 0.5;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vec4 clip = projectionMatrix * mv;

    // ---- force field in screen space ----
    vec2 ndc = clip.xy / max(clip.w, 1e-3);
    vec2 push = vec2(0.0);
    float heat = 0.0;
    float r2 = uRadius * uRadius;
    for (int i = 0; i < ${TRAIL}; i++) {
      vec3 tp = uTrail[i];
      if (tp.z > 0.002) {
        vec2 d = (ndc - tp.xy) * vec2(uAspect, 1.0);
        float dd = dot(d, d);
        float f = tp.z * exp(-dd / r2);
        vec2 dir = d * inversesqrt(max(dd, 1e-6));
        // repel + counter-clockwise swirl (alternating handedness per ember keeps it from looking like a disc)
        float hand = aSeed > 0.5 ? 1.0 : -0.6;
        push += (dir * 0.85 + vec2(-dir.y, dir.x) * 0.75 * hand) * f;
        heat += f;
      }
    }
    for (int i = 0; i < 4; i++) {
      vec4 s = uShock[i];
      if (s.w > 0.001) {
        vec2 d = (ndc - (s.xy * 2.0 - 1.0)) * vec2(uAspect, 1.0);
        float dist = length(d);
        float x = (dist - s.z * 2.6) / (0.16 + s.z * 0.25);
        float f = s.w * exp(-x * x) * (1.0 - smoothstep(0.0, 1.15, s.z));
        push += d / max(dist, 1e-3) * f * 1.6;
        heat += f * 1.4;
      }
    }
    push.x /= uAspect;
    clip.xy += push * 0.16 * clip.w;
    gl_Position = clip;

    float depth = -mv.z;
    gl_PointSize = aSize * uSize * uPixelRatio * (12.0 / max(depth, 1.0)) * (1.0 + min(heat, 1.5) * 0.6);
    vAlpha = smoothstep(40.0, 6.0, depth) * (0.5 + 0.5 * sin(uTime * (1.0 + aSeed) + aSeed * 20.0));
    vHeat = min(heat, 1.5);
  }
`
const frag = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vSeed;
  varying float vAlpha;
  varying float vHeat;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    float a = smoothstep(0.5, 0.05, d);
    float core = smoothstep(0.2, 0.0, d);
    vec3 col = mix(uColorA, uColorB, step(0.72, vSeed));
    col += core * (0.8 + vHeat * 0.9);
    gl_FragColor = vec4(col, a * min(vAlpha * (0.9 + vHeat * 1.4), 1.0));
  }
`

export default function Particles({ tier = 'high', colorA = palette.red, colorB = palette.gold }) {
  const count = tier === 'high' ? 2600 : tier === 'medium' ? 1300 : 500
  const ref = useRef()
  const size = useThree((s) => s.size)
  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const pos = new Float32Array(count * 3)
    const seed = new Float32Array(count)
    const sz = new Float32Array(count)
    const h = 26
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 30
      pos[i * 3 + 1] = (Math.random() - 0.5) * h
      pos[i * 3 + 2] = (Math.random() - 0.5) * 16 - 2
      seed[i] = Math.random()
      sz[i] = 0.6 + Math.pow(Math.random(), 3) * 2.2
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1))
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1))
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
        uSize: { value: 1 },
        uAspect: { value: 1 },
        uRadius: { value: 0.26 },
        uTrail: { value: Array.from({ length: TRAIL }, () => new THREE.Vector3()) },
        uShock: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
        uColorA: { value: new THREE.Color(palette.red) },
        uColorB: { value: new THREE.Color(palette.gold) },
      },
    })
    return { geometry: g, material: m }
  }, [count])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  const targetA = useMemo(() => new THREE.Color(), [])
  const targetB = useMemo(() => new THREE.Color(), [])
  targetA.set(colorA)
  targetB.set(colorB)

  // cursor wake: trail[0] is the live pointer, older samples shift down every 50 ms and relax
  const wake = useRef({ acc: 0, lx: 0, ly: 0, presence: 0, speed: 0 })
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const u = material.uniforms
    u.uTime.value = state.clock.elapsedTime
    u.uScroll.value = (scroll.y || 0) * 0.006
    u.uAspect.value = size.width / Math.max(1, size.height)
    // blend to the active hero's colours
    u.uColorA.value.lerp(targetA, 0.04)
    u.uColorB.value.lerp(targetB, 0.04)
    u.uSize.value = 1 + Math.min(Math.abs(scroll.velocity) / 80, 0.8)

    const p = fx.pointer
    const w = wake.current
    const trail = u.uTrail.value
    const on = p.has && !fx.reduced ? 1 : 0
    w.presence += (on - w.presence) * (1 - Math.exp(-dt * 6))
    const mvx = p.x - w.lx
    const mvy = p.y - w.ly
    w.lx = p.x
    w.ly = p.y
    const inst = Math.hypot(mvx * u.uAspect.value, mvy) / Math.max(dt, 1e-3) // NDC heights per second
    w.speed += (Math.min(inst, 6) - w.speed) * (1 - Math.exp(-dt * 10))
    // the live pointer: a gentle standing field that strengthens while the cursor moves
    trail[0].set(p.x, p.y, w.presence * (0.32 + Math.min(w.speed * 0.22, 0.75)))
    w.acc += dt
    if (w.acc > 0.05) {
      w.acc = 0
      for (let i = TRAIL - 1; i > 1; i--) trail[i].copy(trail[i - 1])
      trail[1].set(p.x, p.y, w.presence * Math.min(w.speed * 0.28, 0.85))
    }
    const decay = Math.exp(-dt * 3.2)
    for (let i = 1; i < TRAIL; i++) trail[i].z *= decay

    const now = fxNow()
    const sh = u.uShock.value
    for (let i = 0; i < 4; i++) {
      const s = fx.shocks[i]
      const age = now - s.t
      if (age < 0 || age > 1.2) sh[i].set(0, 0, 0, 0)
      else sh[i].set(s.x, s.y, age, s.s)
    }
  })

  return <points ref={ref} geometry={geometry} material={material} frustumCulled={false} />
}
