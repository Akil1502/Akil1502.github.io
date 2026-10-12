import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useScreenAnchor, placeOnScreen } from './rayAnchor'
import { stage } from './stage'
import { age, initXp, disposeAll, hash01 } from '../signals'

/* HOLOGRAPHIC DOSSIERS. Each mission file (and the subject dossier) MATERIALISES in mid-air when it lands
   (xp.holo[i], stamped by the DOM beat):
   1. the red-glass emblem PROJECTS it: a light frustum fires from the hourglass to the file's four corners and a
      stream of data particles pours along it, curving in from the emblem and settling onto the file's outline/surface
   2. a hologram frame is wiped on top → bottom behind the DOM card (white-hot scan front, glitch slices, rolling
      scanlines, faint dot grid), its corner brackets lock on from wide, a 1 px border hugs the DOM rect
   3. at rest only the border, the brackets and a few data packets crawling round the edge remain (the copy is the
      DOM, fully legible); hovering a file re-fires the projector and brightens the frame (xp.holoHover)
   Everything is screen-locked to the DOM rect (useScreenAnchor), so it holds under the page's camera moves.
   Particles are GPU-driven (one instanced draw per file, positions computed in the vertex shader from the stamp);
   the projector frustum rewrites 12 vertices per frame. Nothing allocates per frame. */

const DIST = 10.4
const RED = [1.45, 0.07, 0.15]

const frameVert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const frameFrag = /* glsl */ `
  uniform vec2 uSize;
  uniform vec2 uRect;
  uniform float uPx;
  uniform float uReveal;
  uniform float uLock;
  uniform float uGlitch;
  uniform float uPower;
  uniform float uHover;
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;
  float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    // glitch: horizontal slices jump sideways while the file materialises
    float band = floor(p.y / (uPx * 14.0));
    p.x += (h11(band + floor(uTime * 24.0) * 7.0) - 0.5) * uGlitch * uPx * 70.0 * step(0.72, h11(band * 3.1 + floor(uTime * 16.0)));
    vec2 hr = uRect * 0.5 + vec2(5.0 * uPx);
    vec2 q = abs(p) - hr;
    float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float inside = 1.0 - step(0.0, sd);
    float bd = sd / (uPx * 0.9);
    float border = exp(-bd * bd); // (x*x, never pow(): pow() of a negative base is undefined in GLSL)
    float halo = exp(-max(sd, 0.0) / (uPx * 16.0)) * (1.0 - inside) * 0.16;
    // corner brackets lock on from wide (uLock 0 → 1)
    vec2 hb = hr + uPx * mix(70.0, 11.0, uLock);
    vec2 a = abs(p);
    float arm = uPx * 28.0;
    float th = uPx * 1.1;
    float hArm = (1.0 - smoothstep(th, th * 2.2, abs(a.y - hb.y))) * step(hb.x - arm, a.x) * step(a.x, hb.x + th);
    float vArm = (1.0 - smoothstep(th, th * 2.2, abs(a.x - hb.x))) * step(hb.y - arm, a.y) * step(a.y, hb.y + th);
    float bracket = max(hArm, vArm);
    // interior: rolling scanlines + a faint dot grid (very low: the DOM copy sits on top)
    float scan = 0.5 + 0.5 * sin(p.y / uPx * 1.35 - uTime * 5.0);
    float rl = fract(vUv.y * 0.6 + uTime * 0.12) - 0.5;
    float roll = exp(-rl * rl * 60.0);
    vec2 gd = fract(p / (uPx * 22.0)) - 0.5;
    float dots = smoothstep(0.09, 0.0, length(gd)) * 0.5;
    float fill = inside * (0.008 + 0.008 * scan + roll * 0.022 + dots * 0.03);
    // reveal: a white-hot scan front wipes top → bottom; everything below it is not projected yet
    float top = hr.y + uPx * 90.0;
    float yf = top - uReveal * (2.0 * top + uPx * 20.0);
    float shown = smoothstep(yf - uPx * 2.0, yf + uPx * 2.0, p.y);
    float run = step(0.001, uReveal) * (1.0 - step(0.999, uReveal));
    float fd = (p.y - yf) / (uPx * 2.2);
    float front = exp(-fd * fd) * step(a.x, hr.x + uPx * 40.0) * run;
    float trail = exp(-max(0.0, p.y - yf) / (uPx * 60.0)) * shown * run * inside;
    float lines = border * (0.55 + 0.45 * uHover) + bracket * (0.85 + 0.6 * uHover) + halo;
    // only the outline carries power / hover; the interior stays a whisper behind the copy
    vec3 c = uColor * (lines * uPower + fill + trail * 0.12) * shown + vec3(2.4, 1.6, 1.7) * front * 1.2;
    gl_FragColor = vec4(c, 1.0);
  }
`
const partVert = /* glsl */ `
  attribute vec4 aTarget; // u, v (-0.5..0.5 of the rect), kind (1 = edge crawler), perimeter phase
  attribute vec4 aFrom;   // scatter direction xyz, launch delay 0..1
  uniform vec2 uRect;
  uniform vec3 uSource;
  uniform float uAge;
  uniform float uTime;
  uniform float uSize;
  uniform float uCalm;
  varying vec2 vUv;
  varying float vA;
  varying float vHot;
  vec2 perim(float s) {
    float w = uRect.x;
    float h = uRect.y;
    float d = fract(s) * 2.0 * (w + h);
    if (d < w) return vec2(-0.5 * w + d, 0.5 * h);
    d -= w;
    if (d < h) return vec2(0.5 * w, 0.5 * h - d);
    d -= h;
    if (d < w) return vec2(0.5 * w - d, -0.5 * h);
    d -= w;
    return vec2(-0.5 * w, -0.5 * h + d);
  }
  void main() {
    float dur = 0.9;
    float t0 = aFrom.w * 0.6;
    float k = uAge < 0.0 ? 0.0 : clamp((uAge - t0) / dur, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - k, 3.0);
    bool crawler = aTarget.z > 0.5;
    vec3 tgt = crawler ? vec3(perim(aTarget.w + uTime * (0.012 + 0.02 * aFrom.w) * (1.0 - uCalm)), 0.0)
                       : vec3(aTarget.x * uRect.x, aTarget.y * uRect.y, 0.0);
    vec3 from = uSource + aFrom.xyz * 0.9;
    vec3 p = mix(from, tgt, e) + aFrom.yzx * sin(3.14159 * e) * 0.9;
    float launched = uAge < 0.0 ? 0.0 : step(t0, uAge);
    float after = max(0.0, uAge - t0 - dur);
    float keep = crawler ? 0.75 : exp(-after * 2.6);
    vA = launched * keep * (crawler ? 1.0 : smoothstep(0.0, 0.08, k));
    vHot = 1.0 - e;
    float sz = uSize * (crawler ? 0.8 : 1.0 + 2.2 * (1.0 - e));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    mv.xy += position.xy * sz;
    gl_Position = projectionMatrix * mv;
    vUv = uv;
  }
`
const partFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower;
  varying vec2 vUv;
  varying float vA;
  varying float vHot;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float g = exp(-d * d * 5.0);
    vec3 c = mix(uColor, vec3(2.6, 1.8, 1.9), vHot * 0.8 + 0.2);
    gl_FragColor = vec4(c * g * vA * uPower, 1.0);
  }
`
const beamVert = /* glsl */ `
  attribute vec3 aBary;
  varying vec3 vB;
  void main() { vB = aBary; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const beamFrag = /* glsl */ `
  uniform float uPower;
  uniform float uBody;
  uniform float uTime;
  uniform vec3 uColor;
  varying vec3 vB;
  void main() {
    vec3 fw = fwidth(vB);
    float ribA = 1.0 - smoothstep(0.0, fw.y * 1.6, vB.y);
    float ribB = 1.0 - smoothstep(0.0, fw.z * 1.6, vB.z);
    float along = 1.0 - vB.x; // 0 at the emblem, 1 at the file
    float scan = 0.55 + 0.45 * sin(along * 46.0 - uTime * 16.0);
    // the light body only while projecting (on hover just the ribs re-read the file, no wash over the copy)
    float body = 0.045 * uBody * (1.0 - 0.75 * smoothstep(0.55, 1.0, along));
    float a = (body + max(ribA, ribB) * 0.6 * (0.4 + 0.6 * along)) * scan * smoothstep(0.0, 0.3, along);
    gl_FragColor = vec4(uColor * a * uPower, 1.0);
  }
`

const tmpV = new THREE.Vector3()

function Holo({ sel, idx, count, reduced }) {
  const anchor = useScreenAnchor(sel, DIST)
  const group = useRef()
  const frame = useRef()
  const parts = useRef()
  const beam = useRef()

  const res = useMemo(() => {
    const color = new THREE.Color(...RED)
    const frameMat = new THREE.ShaderMaterial({
      vertexShader: frameVert,
      fragmentShader: frameFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSize: { value: new THREE.Vector2(1, 1) },
        uRect: { value: new THREE.Vector2(1, 1) },
        uPx: { value: 0.01 },
        uReveal: { value: 0 },
        uLock: { value: 0 },
        uGlitch: { value: 0 },
        uPower: { value: 1 },
        uHover: { value: 0 },
        uTime: { value: 0 },
        uColor: { value: color },
      },
    })
    // particles: an instanced quad; targets on the outline (55 %), the surface (30 %) and edge crawlers (15 %)
    const quad = new THREE.PlaneGeometry(1, 1)
    const pg = new THREE.InstancedBufferGeometry()
    pg.index = quad.index
    pg.setAttribute('position', quad.attributes.position)
    pg.setAttribute('uv', quad.attributes.uv)
    const tg = new Float32Array(count * 4)
    const fr = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      const r = hash01(i, idx * 7 + 1)
      const kind = r < 0.15 ? 1 : 0
      let u
      let v
      if (r < 0.7) {
        // outline
        const s = hash01(i, idx * 7 + 2) * 4
        const e = Math.floor(s)
        const f = s - e
        u = e === 0 ? f - 0.5 : e === 1 ? 0.5 : e === 2 ? 0.5 - f : -0.5
        v = e === 0 ? 0.5 : e === 1 ? 0.5 - f : e === 2 ? -0.5 : f - 0.5
      } else {
        u = hash01(i, idx * 7 + 3) - 0.5
        v = Math.round((hash01(i, idx * 7 + 4) - 0.5) * 24) / 24 // settle onto "text lines"
      }
      tg[i * 4] = u
      tg[i * 4 + 1] = v
      tg[i * 4 + 2] = kind
      tg[i * 4 + 3] = hash01(i, idx * 7 + 5)
      const a = hash01(i, 9) * Math.PI * 2
      const b = Math.acos(hash01(i, 10) * 2 - 1)
      fr[i * 4] = Math.sin(b) * Math.cos(a)
      fr[i * 4 + 1] = Math.sin(b) * Math.sin(a)
      fr[i * 4 + 2] = Math.cos(b)
      fr[i * 4 + 3] = Math.pow(hash01(i, 11), 1.3)
    }
    pg.setAttribute('aTarget', new THREE.InstancedBufferAttribute(tg, 4))
    pg.setAttribute('aFrom', new THREE.InstancedBufferAttribute(fr, 4))
    pg.instanceCount = count
    const partMat = new THREE.ShaderMaterial({
      vertexShader: partVert,
      fragmentShader: partFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uRect: frameMat.uniforms.uRect,
        uSource: { value: new THREE.Vector3(4, 0, 0) },
        uAge: { value: -1 },
        uTime: frameMat.uniforms.uTime,
        uSize: { value: 0.03 },
        uCalm: { value: reduced ? 1 : 0 },
        uColor: { value: color },
        uPower: { value: 1 },
      },
    })
    // projector frustum: 4 triangles (emblem → two adjacent corners), barycentric attribute for the ribs
    const bg = new THREE.BufferGeometry()
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3))
    const bary = new Float32Array(12 * 3)
    for (let k = 0; k < 4; k++) {
      bary.set([1, 0, 0, 0, 1, 0, 0, 0, 1], k * 9)
    }
    bg.setAttribute('aBary', new THREE.BufferAttribute(bary, 3))
    const beamMat = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uPower: { value: 0 }, uBody: { value: 0 }, uTime: frameMat.uniforms.uTime, uColor: { value: color } },
    })
    return { frameMat, quad, pg, partMat, bg, beamMat }
  }, [count, idx, reduced])
  useEffect(() => () => disposeAll(res.frameMat, res.quad, res.pg, res.partMat, res.bg, res.beamMat), [res])

  const hov = useRef(0)
  useFrame((state, dt) => {
    const a = anchor.current
    const g = group.current
    if (!g) return
    const x = initXp()
    const stamp = x.holo?.[idx] || 0
    const k = age(stamp)
    // pre-compile friendly: never hidden, only collapsed when it is not on (or near) the screen
    if (!a.ok || k < 0) {
      g.scale.setScalar(1e-4)
      res.partMat.uniforms.uAge.value = -1
      res.frameMat.uniforms.uReveal.value = 0
      res.beamMat.uniforms.uPower.value = 0
      return
    }
    g.scale.setScalar(1)
    placeOnScreen(g, a, state.camera)
    g.updateMatrixWorld()
    const t = state.clock.elapsedTime
    const fu = res.frameMat.uniforms
    const px = a.perPx
    const pad = px * 110
    fu.uTime.value = t
    fu.uPx.value = px
    fu.uRect.value.set(a.w, a.h)
    fu.uSize.value.set(a.w + pad * 2, a.h + pad * 2)
    frame.current.scale.set(a.w + pad * 2, a.h + pad * 2, 1)
    const calm = reduced ? 1 : 0
    const rev = calm ? 1 : Math.min(1, Math.max(0, (k - 0.25) / 0.85))
    fu.uReveal.value = rev
    fu.uLock.value = calm ? 1 : 1 - Math.pow(1 - Math.min(1, Math.max(0, (k - 0.5) / 0.6)), 3)
    fu.uGlitch.value = calm ? 0 : Math.max(0, 1 - k / 1.3)
    const target = x.holoHover === idx ? 1 : 0
    hov.current += (target - hov.current) * (1 - Math.pow(0.004, Math.min(dt, 0.05)))
    fu.uHover.value = hov.current
    fu.uPower.value = 0.85 + 0.25 * hov.current + (calm ? 0 : Math.exp(-k * 2.2) * 0.9)

    // the projector apex = the emblem, in this group's local space
    const ew = stage.emblem
    tmpV.set(ew.x, ew.y, ew.z)
    g.worldToLocal(tmpV)
    const pu = res.partMat.uniforms
    pu.uSource.value.copy(tmpV)
    pu.uAge.value = calm ? 30 : k
    pu.uSize.value = px * 3.2

    const proj = calm || k >= 1.9 ? 0 : Math.sin((k / 1.9) * Math.PI)
    const bp = Math.max(proj, (calm ? 0.25 : 0.4) * hov.current)
    res.beamMat.uniforms.uPower.value = bp * (stage.mobile ? 0.6 : 1)
    res.beamMat.uniforms.uBody.value = proj
    if (bp > 0.002) {
      const arr = res.bg.attributes.position.array
      const hw = a.w / 2
      const hh = a.h / 2
      for (let c = 0; c < 4; c++) {
        // corners in order TL, TR, BR, BL
        const c0x = c === 0 || c === 3 ? -hw : hw
        const c0y = c < 2 ? hh : -hh
        const n = (c + 1) % 4
        const c1x = n === 0 || n === 3 ? -hw : hw
        const c1y = n < 2 ? hh : -hh
        const o = c * 9
        arr[o] = tmpV.x
        arr[o + 1] = tmpV.y
        arr[o + 2] = tmpV.z
        arr[o + 3] = c0x
        arr[o + 4] = c0y
        arr[o + 5] = 0
        arr[o + 6] = c1x
        arr[o + 7] = c1y
        arr[o + 8] = 0
      }
      res.bg.attributes.position.needsUpdate = true
    }
  })

  return (
    <group ref={group} scale={1e-4}>
      <mesh ref={beam} geometry={res.bg} material={res.beamMat} frustumCulled={false} renderOrder={3} />
      <mesh ref={frame} material={res.frameMat} renderOrder={3} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      <mesh ref={parts} geometry={res.pg} material={res.partMat} frustumCulled={false} renderOrder={4} />
    </group>
  )
}

export default function HoloDossiers({ tier = 'high', reduced = false }) {
  const count = tier === 'high' ? 720 : tier === 'medium' ? 380 : 170
  return (
    <>
      {[0, 1, 2].map((i) => (
        <Holo key={i} sel={`[data-anchor="xp-holo-${i}"]`} idx={i} count={count} reduced={reduced} />
      ))}
    </>
  )
}
