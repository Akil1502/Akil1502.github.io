import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { cert, castWave } from '../store'

/*
 * SLING-RING CURSOR — a small portal of sparks that orbits the pointer in 3D.
 *   - rim crawlers race round a ring centred on the cursor (the portal edge)
 *   - orbiters circle on tilted 3D orbits, passing in front of and behind the cursor (size follows depth)
 *   - ejected sparks are born on the ring *where the cursor was when they were born* (a short GPU history of
 *     cursor positions lives in a uniform array), inherit the cursor's velocity, fly off tangentially, fall and
 *     cool from white-hot to ember — so fast strokes leave a burning comet trail with zero CPU work per spark
 * Click: the ring tears open into a full portal (spring), with a small camera kick and a light wave down the city
 * (not on links/buttons). Over a GUVI card the sparks turn emerald. Touch: the portal opens where the finger lands
 * and closes again (a tap — not a swipe — also kicks the camera). Not rendered for prefers-reduced-motion.
 */
const HN = 20
const LIFE = 0.95
const HDT = LIFE / (HN - 2)
const DEPTH = 3 // world z of the portal plane (in front of the content plane, so it rides over the relic)

const vert = /* glsl */ `
  #define HN ${HN}
  attribute vec4 aSeed;
  uniform float uTime;
  uniform vec3 uHist[HN];
  uniform float uHistDt;
  uniform float uPhase;
  uniform float uRadius;
  uniform float uSpin;
  uniform float uLife;
  uniform float uSpeed;
  uniform float uGravity;
  uniform float uSize;
  uniform float uPixel;
  varying float vHeat;
  varying float vKind;
  vec3 hist(float tt) {
    float f = tt < uPhase ? tt / max(uPhase, 0.0001) : 1.0 + (tt - uPhase) / uHistDt;
    f = clamp(f, 0.0, float(HN) - 1.001);
    float i = floor(f);
    int ii = int(i);
    return mix(uHist[ii], uHist[ii + 1], f - i);
  }
  void main() {
    float kind = aSeed.w;
    vec3 P;
    float sz;
    if (kind < 0.3) {
      // rim crawlers
      float a = aSeed.x * 6.2831853 + uTime * uSpin * (1.4 + aSeed.y * 1.2);
      vec3 c = hist(0.012 + aSeed.y * 0.05);
      float rr = uRadius * (1.0 + 0.035 * sin(aSeed.y * 50.0 + uTime * 11.0));
      P = c + vec3(cos(a), sin(a), 0.0) * rr;
      vHeat = 0.72 + 0.28 * sin(aSeed.x * 40.0 + uTime * 7.0);
      sz = 0.75;
    } else if (kind < 0.42) {
      // tilted 3D orbits
      float dirn = aSeed.y > 0.5 ? 1.0 : -1.0;
      float a = aSeed.x * 6.2831853 + uTime * uSpin * 0.8 * dirn;
      float tilt = 1.05 + aSeed.y * 0.55;
      float yaw = aSeed.z * 6.2831853 + uTime * 0.5 * dirn;
      vec3 o = vec3(cos(a), sin(a) * cos(tilt), sin(a) * sin(tilt)) * uRadius * (1.45 + aSeed.y * 0.5);
      float cy = cos(yaw);
      float sy = sin(yaw);
      o.xz = vec2(o.x * cy - o.z * sy, o.x * sy + o.z * cy);
      P = hist(0.04 + aSeed.y * 0.04) + o;
      vHeat = 0.62;
      sz = 0.85;
    } else {
      // ejected sparks, born where the cursor was
      float life = uLife * (0.45 + 0.55 * aSeed.y);
      float t = uTime + aSeed.z * 17.0;
      float age = fract(t / life);
      float tt = age * life;
      float born = t - tt;
      vec3 c0 = hist(tt);
      vec3 c1 = hist(tt + uHistDt);
      vec3 cv = (c0 - c1) / uHistDt;
      float cl = length(cv);
      cv *= min(1.0, 5.0 / max(cl, 0.0001));
      float a = aSeed.x * 6.2831853 + born * uSpin;
      vec2 d = vec2(cos(a), sin(a));
      vec2 tg = vec2(-d.y, d.x) * sign(uSpin);
      float spd = uSpeed * (0.35 + aSeed.y * 0.95);
      vec3 v = vec3(tg * spd + d * spd * 0.35, (aSeed.y - 0.5) * spd * 0.5) + cv * 0.3;
      P = c0 + vec3(d * uRadius, 0.0) + v * tt + vec3(0.0, -uGravity, 0.0) * tt * tt;
      vHeat = 1.0 - age;
      sz = pow(1.0 - age, 0.6);
    }
    vKind = kind;
    vec4 mv = modelViewMatrix * vec4(P, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(uSize * (0.5 + fract(aSeed.w * 7.13) * 0.8) * sz * uPixel / max(-mv.z, 0.5), 0.0);
  }
`
const frag = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform vec3 uDeep;
  uniform float uIntensity;
  varying float vHeat;
  varying float vKind;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = smoothstep(0.5, 0.0, length(c));
    a *= a;
    vec3 col = mix(uDeep, uColor, smoothstep(0.05, 0.55, vHeat));
    col = mix(col, uHot, smoothstep(0.72, 1.0, vHeat));
    gl_FragColor = vec4(col * a * uIntensity, 1.0);
  }
`

const ORANGE = new THREE.Color('#ffa63d')
const GREEN = new THREE.Color('#38f29a')
const HOT_O = new THREE.Color('#fff4d6')
const HOT_G = new THREE.Color('#eafff4')
const DEEP_O = new THREE.Color('#b3240b')
const DEEP_G = new THREE.Color('#0b6b45')

export default function CursorSparks({ tier = 'high' }) {
  const gl = useThree((s) => s.gl)
  const count = tier === 'high' ? 640 : tier === 'medium' ? 360 : 180
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const seeds = new Float32Array(count * 4)
    let s = 77
    const r = () => {
      s = (s * 9301 + 49297) % 233280
      return s / 233280
    }
    for (let i = 0; i < count * 4; i++) seeds[i] = r()
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
    return g
  }, [count])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uHist: { value: Array.from({ length: HN }, () => new THREE.Vector3(0, 0, DEPTH)) },
          uHistDt: { value: HDT },
          uPhase: { value: 0 },
          uRadius: { value: 0.2 },
          uSpin: { value: 2.4 },
          uLife: { value: LIFE },
          uSpeed: { value: 0.55 },
          uGravity: { value: 0.75 },
          uSize: { value: 0.05 },
          uPixel: { value: 600 },
          uIntensity: { value: 0 },
          uColor: { value: ORANGE.clone() },
          uHot: { value: HOT_O.clone() },
          uDeep: { value: DEEP_O.clone() },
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

  // raw pointer (the scroll store's mouse is smoothed; the portal must sit right under the cursor)
  const ptr = useMemo(() => ({ x: 0, y: 0, seen: false, inside: false, touch: false, touchUntil: 0, kick: 0, interactive: 0, fine: true }), [])
  useEffect(() => {
    ptr.fine = window.matchMedia('(pointer: fine)').matches
    const tap = { x: 0, y: 0, t: 0, ui: false }
    const onMove = (e) => {
      ptr.x = (e.clientX / window.innerWidth) * 2 - 1
      ptr.y = -((e.clientY / window.innerHeight) * 2 - 1)
      ptr.inside = true
      ptr.touch = e.pointerType === 'touch'
      if (!ptr.touch) ptr.seen = true
      const t = e.target && e.target.closest ? e.target : null
      ptr.interactive = t && t.closest('a, button, [data-interactive]') ? 1 : 0
      const spell = t && t.closest('.spell')
      cert.cursorGreen = spell && spell.classList.contains('is-green') ? 1 : 0
    }
    const onDown = (e) => {
      onMove(e)
      ptr.kick = 1
      const onUi = !!(e.target && e.target.closest && e.target.closest('a, button, [data-interactive], nav, header'))
      if (e.pointerType === 'touch') {
        // every swipe starts with a pointerdown: the portal opens under the finger, but only a real tap (onUp)
        // shakes the world — otherwise each scroll gesture would jolt the camera
        ptr.seen = true
        ptr.touchUntil = performance.now() + 1300
        tap.x = e.clientX
        tap.y = e.clientY
        tap.t = performance.now()
        tap.ui = onUi
        return
      }
      if (!onUi) {
        window.__portfolioImpulse?.(0.14)
        castWave(0.55)
      }
    }
    const onUp = (e) => {
      if (e.pointerType !== 'touch' || tap.ui || tap.t <= 0) return
      const quick = performance.now() - tap.t < 300
      tap.t = 0
      if (quick && Math.abs(e.clientX - tap.x) + Math.abs(e.clientY - tap.y) < 14) {
        window.__portfolioImpulse?.(0.12)
        castWave(0.5)
      }
    }
    const onLeave = () => {
      ptr.inside = false
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    window.addEventListener('pointerup', onUp, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
    window.addEventListener('blur', onLeave)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('blur', onLeave)
      cert.cursorGreen = 0
    }
  }, [ptr])

  const sim = useMemo(() => ({ cur: new THREE.Vector3(0, 0, DEPTH), tgt: new THREE.Vector3(), dir: new THREE.Vector3(), acc: 0, open: 0, vel: 0, clock: 0, green: 0, fresh: true }), [])
  const points = useRef()

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    const S = sim
    const u = mat.uniforms
    const cam = state.camera
    const now = performance.now()
    const active = ptr.seen && (ptr.touch ? now < ptr.touchUntil : ptr.inside)
    // spring the portal open / closed (overshoots on a click)
    const target = (active ? 1 : 0) * (1 + ptr.interactive * 0.35)
    ptr.kick *= Math.exp(-dt * 3.2)
    S.vel += (target + ptr.kick * 2.2 - S.open) * 140 * dt
    S.vel *= Math.exp(-dt * 11)
    S.open = Math.max(0, S.open + S.vel * dt)
    const on = S.open > 0.01 || ptr.kick > 0.05
    if (points.current) points.current.visible = on
    if (!on) {
      S.fresh = true
      return
    }
    // cursor ray -> world point on the portal plane
    S.dir.set(ptr.x, ptr.y, 0.5).unproject(cam).sub(cam.position).normalize()
    const k = (DEPTH - cam.position.z) / (Math.abs(S.dir.z) > 1e-4 ? S.dir.z : -1e-4)
    S.tgt.copy(cam.position).addScaledVector(S.dir, k)
    const H = u.uHist.value
    if (S.fresh) {
      // (re)appearing: the history starts where the cursor is, so no streak from the last known spot
      S.cur.copy(S.tgt)
      for (let i = 0; i < HN; i++) H[i].copy(S.tgt)
      S.acc = 0
      S.fresh = false
    } else S.cur.lerp(S.tgt, 1 - Math.pow(0.0005, dt))
    // GPU history: [0] is live, [1..] sampled every HDT seconds
    S.acc += dt
    if (S.acc >= HDT) {
      S.acc -= HDT
      if (S.acc > HDT) S.acc = 0
      for (let i = HN - 1; i >= 1; i--) H[i].copy(H[i - 1])
    }
    H[0].copy(S.cur)
    u.uPhase.value = S.acc

    S.clock += dt * (1 + ptr.kick * 2)
    u.uTime.value = S.clock
    const open = Math.max(0.0001, S.open)
    u.uRadius.value = 0.2 * open
    u.uSpin.value = 2.4 + ptr.kick * 4 + ptr.interactive * 1.2
    u.uSpeed.value = 0.55 + ptr.kick * 1.4
    u.uIntensity.value = Math.min(1, S.open * 1.5) * (0.85 + ptr.kick * 1.4)
    u.uPixel.value = ((state.size.height * gl.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))))
    // emerald over the GUVI spells, orange everywhere else
    S.green += (cert.cursorGreen - S.green) * (1 - Math.pow(0.02, dt))
    u.uColor.value.copy(ORANGE).lerp(GREEN, S.green)
    u.uHot.value.copy(HOT_O).lerp(HOT_G, S.green)
    u.uDeep.value.copy(DEEP_O).lerp(DEEP_G, S.green)
  })

  return <points ref={points} geometry={geo} material={mat} frustumCulled={false} renderOrder={20} visible={false} />
}
