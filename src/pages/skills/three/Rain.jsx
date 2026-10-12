import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { scroll } from '../../../three/scrollStore'
import { pointer } from './pointer'

// Wind-driven rain: line segments animated entirely in the vertex shader (no CPU work per frame beyond uniforms).
//  - Every streak brightens with the strike flash, so the rain "freezes" in the lightning like a camera flash.
//  - CURSOR FORCE FIELD: in screen space each drop end is pushed out of a dome around the pointer, so the rain
//    parts and bends around the cursor; drops skidding over the dome's edge light up lightning-blue.
//  - SCROLL: the sheet shifts with the page (parallax: the near layer moves more) and streaks stretch with speed.
// Two instances are used: the far curtain (deep, wide) and a near layer just in front of the lens.
const vert = /* glsl */ `
  attribute vec4 aSeed; // x, y0, z, speed
  attribute float aEnd;
  uniform float uTime;
  uniform float uH;
  uniform float uY;
  uniform float uLen;
  uniform float uWind;
  uniform float uShift;
  uniform float uStretch;
  uniform vec2 uMouse;
  uniform float uAspect;
  uniform float uR;
  uniform float uField;
  uniform float uZ0;
  uniform float uZ1;
  varying float vEnd;
  varying float vDepth;
  varying float vHot;
  void main() {
    float y = mod(aSeed.y - uTime * aSeed.w + uShift, uH) - uH * 0.5 + uY;
    float len = uLen * (0.6 + aSeed.w * 0.05) * uStretch;
    vec3 p = vec3(aSeed.x + uWind * y * 0.18 + aEnd * uWind * len * 0.18, y + aEnd * len, aSeed.z);
    vec4 cp = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vec2 ndc = cp.xy / cp.w;
    vec2 dd = (ndc - uMouse) * vec2(uAspect, 1.0);
    float l = length(dd);
    float k = (1.0 - smoothstep(0.0, uR, l)) * uField;
    ndc += (dd / max(l, 1e-4)) / vec2(uAspect, 1.0) * k * k * uR * 1.05;
    cp.xy = ndc * cp.w;
    vEnd = aEnd;
    vDepth = clamp((aSeed.z - uZ0) / (uZ1 - uZ0), 0.0, 1.0);
    vHot = k;
    gl_Position = cp;
  }
`
const frag = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHotColor;
  uniform float uFlash;
  uniform float uOpacity;
  varying float vEnd;
  varying float vDepth;
  varying float vHot;
  void main() {
    float hot = smoothstep(0.15, 0.75, vHot);
    float a = (0.25 + 0.75 * vEnd) * uOpacity * (0.35 + 0.65 * vDepth) * (1.0 + uFlash * 3.5 + hot * 5.0);
    vec3 col = uColor * (1.0 + uFlash * 2.0) + uHotColor * hot * 2.4;
    gl_FragColor = vec4(col, a);
  }
`

const LAYERS = {
  far: { x: 30, y0: 0, h: 18, yOff: 1.5, z0: -14, z1: 3, sp0: 9, sp1: 16, len: 0.55, shift: 0.0045, op: 1 },
  near: { x: 7, y0: 0, h: 7, yOff: 0, z0: 3.5, z1: 7.5, sp0: 12, sp1: 19, len: 0.42, shift: 0.012, op: 0.75 },
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export default function Rain({ tier = 'high', fx, layer = 'far' }) {
  const L = LAYERS[layer]
  // reduced motion: a slow drizzle (a third of the fall speed), no speed stretch
  const calm = useMemo(reducedMotion, [])
  const clock = useMemo(() => ({ t: 0 }), [])
  const count =
    layer === 'near' ? (tier === 'high' ? 220 : tier === 'medium' ? 120 : 50) : tier === 'high' ? 1400 : tier === 'medium' ? 700 : 300
  const { geo, mat } = useMemo(() => {
    const seeds = new Float32Array(count * 2 * 4)
    const ends = new Float32Array(count * 2)
    const pos = new Float32Array(count * 2 * 3)
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * L.x
      const y = Math.random() * L.h
      const z = L.z0 + Math.random() * (L.z1 - L.z0)
      const sp = L.sp0 + Math.random() * (L.sp1 - L.sp0)
      for (let k = 0; k < 2; k++) {
        seeds.set([x, y, z, sp], (i * 2 + k) * 4)
        ends[i * 2 + k] = k
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
    g.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1))
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uTime: { value: 0 },
        uH: { value: L.h },
        uY: { value: L.yOff },
        uLen: { value: L.len },
        uWind: { value: -1.2 },
        uShift: { value: 0 },
        uStretch: { value: 1 },
        uMouse: { value: new THREE.Vector2(9, 9) },
        uAspect: { value: 1.6 },
        uR: { value: layer === 'near' ? 0.34 : 0.26 },
        uField: { value: 0 },
        uZ0: { value: L.z0 },
        uZ1: { value: L.z1 },
        uColor: { value: new THREE.Color('#9fc6e6') },
        uHotColor: { value: new THREE.Color('#8fd8ff') },
        uFlash: { value: 0 },
        uOpacity: { value: 0.22 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    })
    return { geo: g, mat: m }
  }, [count, layer]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      geo.dispose()
      mat.dispose()
    },
    [geo, mat],
  )

  useFrame((state, dt) => {
    const d = Math.min(dt, 0.1)
    const u = mat.uniforms
    clock.t += d * (calm ? 0.33 : 1)
    u.uTime.value = clock.t
    u.uFlash.value = fx.flash
    u.uOpacity.value = (0.1 + fx.rain * 0.1) * L.op
    u.uWind.value = -1.2 - fx.rain * 0.6 + scroll.mouse.x * 0.5
    u.uShift.value = scroll.y * L.shift
    const want = calm ? 1 : 1 + Math.min(3.2, Math.abs(scroll.velocity) * 0.06)
    u.uStretch.value += (want - u.uStretch.value) * (1 - Math.pow(0.01, d))
    u.uAspect.value = state.size.width / Math.max(1, state.size.height)
    // the field follows the raw pointer (no lag) and fades in / out with pointer presence
    u.uMouse.value.set(pointer.nx, pointer.ny)
    u.uField.value += ((pointer.active ? 1 : 0) - u.uField.value) * (1 - Math.pow(0.02, d))
  })

  return <lineSegments geometry={geo} material={mat} frustumCulled={false} renderOrder={layer === 'near' ? 6 : 1} />
}
