import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

// THE STORM VORTEX: a funnel of storm cloud that hangs above the stage and opens as you scroll. A real 3D tunnel
// (an open cone seen from inside, tilted back so the camera looks up its throat), shaded with periodic domain-warped
// value noise that spirals faster toward the eye. As fx.vortexOpen rises the top of the funnel dissolves like an
// iris, its rim burns white-blue and the eye behind it (an additive glow disc with turning rays) floods with light.
// Every strike lights the walls from inside (fx.flash). One mesh + one disc, both transparent, no depth write.
//
// Driven through `fx` (mutable, owned by the scene): fx.vx/vy/vz (mouth centre), fx.vortexOpen 0..1,
// fx.vortexSpin (angular speed multiplier), fx.flash, fx.charge. ref: { eyeWorld(target), object }.

const H = 9.5 // funnel length (mouth -> eye)
const R0 = 10.5 // mouth radius
const R1 = 0.7 // eye radius
const TILT = -0.78 // the top leans back (away from the camera), so we look up the throat

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const frag = (oct) => /* glsl */ `
  uniform float uTime;
  uniform float uSpinT;
  uniform float uOpen;
  uniform float uFlash;
  uniform float uCharge;
  uniform float uFade;
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uHi;
  uniform vec3 uBolt;
  uniform vec3 uLit;
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  // value noise that tiles every 'per' cells in x (the funnel wraps around)
  float pnoise(vec2 p, float per) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float x0 = mod(i.x, per);
    float x1 = mod(i.x + 1.0, per);
    float a = hash(vec2(x0, i.y));
    float b = hash(vec2(x1, i.y));
    float c = hash(vec2(x0, i.y + 1.0));
    float d = hash(vec2(x1, i.y + 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm2(vec2 p, float per) {
    return 0.5 * pnoise(p, per) + 0.25 * pnoise(p * 2.0 + vec2(0.0, 3.7), per * 2.0);
  }
  float fbm(vec2 p, float per) {
    float v = 0.0;
    float a = 0.5;
    for (int k = 0; k < ${oct}; k++) {
      v += a * pnoise(p, per);
      p = p * 2.0 + vec2(0.0, 3.7);
      per *= 2.0;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float h = vUv.y; // 0 at the mouth, 1 at the eye
    const float PER = 6.0;
    // spiral arms: the angle coordinate twists with height (iso-lines are spirals, wound ~one turn) and turns
    // faster toward the eye; the noise is stretched along the arms so the cloud reads as wind-torn streamers
    float x = vUv.x * PER + h * 6.0 - uSpinT * (0.3 + h * h * 2.2);
    vec2 q = vec2(x, h * 1.6 - uSpinT * 0.08);
    float w = fbm2(q + 2.3, PER) * 1.33;
    float n = fbm(q * vec2(1.0, 1.3) + vec2(w * 1.9, w * 1.1), PER);
    float dens = smoothstep(0.26, 0.84, n);
    // wind streaks: fine across the arms, long along them
    float streaks = pnoise(vec2(x * 4.0 + w * 3.0, h * 1.2 - uSpinT * 0.15), PER * 4.0);
    float ridge = smoothstep(0.55, 0.95, streaks) * smoothstep(0.35, 0.75, n);

    // walls stay storm-dark: depth falls off toward the mouth (the part nearest the camera)
    float depthK = 0.45 + 0.55 * smoothstep(0.0, 0.7, h);
    vec3 col = mix(uDeep, uMid, dens * depthK);
    col = mix(col, uHi, ridge * 0.55 * depthK);
    // the throat glows from the eye downward; more as the vortex opens and the hammer charges
    float throat = pow(h, 3.2) * (0.12 + uOpen * 0.55 + uCharge * 0.1);
    col += uBolt * throat * (0.35 + dens * 0.8);
    // strike light floods the walls
    col += uLit * uFlash * (0.12 + dens * 0.6) * (0.3 + h * 0.8);

    // the iris: as it opens the top of the funnel dissolves; the cut edge burns in ragged streaks
    float hole = 1.02 - uOpen * 0.5;
    float edgeN = (pnoise(vec2(x * 2.0, uSpinT * 0.5), PER * 2.0) - 0.5) * 0.12;
    float rimD = h - hole - edgeN;
    float streak = 0.35 + 0.65 * smoothstep(0.35, 0.8, pnoise(vec2(x * 3.0, h * 4.0 + uSpinT), PER * 3.0));
    float rim = exp(-rimD * rimD * 900.0) * smoothstep(0.02, 0.2, uOpen) * streak;
    float alpha = smoothstep(0.0, 0.34, h) * (0.55 + 0.45 * dens);
    alpha *= 1.0 - smoothstep(hole + edgeN - 0.015, hole + edgeN + 0.05, h);
    col += uLit * rim * (0.55 + uFlash * 0.8);
    alpha = max(alpha, rim * 0.7);
    alpha *= uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`

// the eye: hot core + slowly turning rays, seen through the opening iris
const eyeFrag = /* glsl */ `
  uniform float uTime;
  uniform float uOpen;
  uniform float uFlash;
  uniform float uFade;
  uniform vec3 uBolt;
  uniform vec3 uLit;
  varying vec2 vUv;
  void main() {
    vec2 c = vUv - 0.5;
    float r = length(c) * 2.0;
    float a = atan(c.y, c.x);
    float rays = pow(0.5 + 0.5 * sin(a * 7.0 + uTime * 0.5 + sin(a * 3.0 - uTime * 0.7) * 1.4), 3.0);
    float core = exp(-r * r * 14.0);
    float halo = exp(-r * 2.6) * (0.6 + 0.4 * rays);
    float edge = 1.0 - smoothstep(0.7, 1.0, r);
    float k = (core * 0.8 + halo * 0.5) * edge * (0.1 + uOpen * 0.5 + uFlash * 0.6) * uFade;
    if (k < 0.003) discard;
    vec3 col = mix(uBolt, uLit, core) * k;
    gl_FragColor = vec4(col, k);
  }
`

const Vortex = forwardRef(function Vortex({ tier = 'high', fx }, ref) {
  const root = useRef()
  const eye = useRef()
  const spinT = useRef(0)
  const { geo, eyeGeo, mat, eyeMat } = useMemo(() => {
    const seg = tier === 'low' ? 40 : tier === 'medium' ? 56 : 72
    const g = new THREE.CylinderGeometry(R1, R0, H, seg, tier === 'low' ? 8 : 14, true)
    g.translate(0, H / 2, 0)
    const c = (h) => new THREE.Color(h)
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag(tier === 'high' ? 4 : tier === 'medium' ? 3 : 2),
      uniforms: {
        uTime: { value: 0 },
        uSpinT: { value: 0 },
        uOpen: { value: 0 },
        uFlash: { value: 0 },
        uCharge: { value: 0 },
        uFade: { value: 1 },
        uDeep: { value: c('#05080f') },
        uMid: { value: c('#121b29') },
        uHi: { value: c('#3a4f6b') },
        uBolt: { value: c('#4aa6f0') },
        uLit: { value: c('#cfeaff') },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
    })
    const eg = new THREE.CircleGeometry(1, 48)
    const em = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: eyeFrag,
      uniforms: {
        uTime: { value: 0 },
        uOpen: { value: 0 },
        uFlash: { value: 0 },
        uFade: { value: 1 },
        uBolt: { value: c('#7cc8ff') },
        uLit: { value: c('#ffffff') },
      },
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    })
    return { geo: g, eyeGeo: eg, mat: m, eyeMat: em }
  }, [tier])

  useEffect(
    () => () => {
      geo.dispose()
      eyeGeo.dispose()
      mat.dispose()
      eyeMat.dispose()
    },
    [geo, eyeGeo, mat, eyeMat],
  )

  useImperativeHandle(
    ref,
    () => ({
      // world position of the opening eye (the point a bolt drops from)
      eyeWorld(t) {
        const e = eye.current
        return e ? e.getWorldPosition(t) : t.set(0, 8, -10)
      },
      get object() {
        return root.current
      },
    }),
    [],
  )

  useFrame((state, dt) => {
    const d = Math.min(dt, 0.1)
    const g = root.current
    if (!g) return
    g.position.set(fx.vx, fx.vy, fx.vz)
    spinT.current += d * fx.vortexSpin
    const open = fx.vortexOpen
    const u = mat.uniforms
    u.uTime.value = state.clock.elapsedTime
    u.uSpinT.value = spinT.current
    u.uOpen.value = open
    u.uFlash.value = fx.flash
    u.uCharge.value = fx.charge
    u.uFade.value = fx.vortexFade
    const e = eye.current
    if (e) {
      // the eye sits at the iris (where the funnel has dissolved to), sized to the opening
      const hole = Math.min(1, 1.02 - open * 0.5)
      e.position.set(0, H * hole, 0)
      const r = R1 + (R0 - R1) * (1 - hole)
      e.scale.setScalar(r * (1.05 + fx.flash * 0.25))
      e.rotation.z = -spinT.current * 0.4
      const eu = eyeMat.uniforms
      eu.uTime.value = state.clock.elapsedTime
      eu.uOpen.value = open
      eu.uFlash.value = fx.flash
      eu.uFade.value = fx.vortexFade
    }
  })

  return (
    <group ref={root} rotation={[TILT, 0, 0]}>
      <mesh geometry={geo} material={mat} renderOrder={-8} frustumCulled={false} />
      {/* rendered before the funnel walls so the iris rim and the walls sit over it */}
      <mesh ref={eye} geometry={eyeGeo} material={eyeMat} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-9} frustumCulled={false} />
    </group>
  )
})

export default Vortex
