import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { fx } from './fxState'

// G3 · a faint ribbon of light in the page accent that follows the cursor through 3D space: its head sits on a
// plane in front of the hero objects, older samples recede into depth and drift up like heat, so camera parallax
// separates it from the page. Brightness follows cursor speed and it fades out when the cursor rests, so it never
// sits on top of text. A soft accent point light rides with it (high / medium tiers) and every click or finger tap
// drops an expanding light ring at that spot.
const N = 44
const PLANE_Z = 3.2
const RINGS = 4

const ribbonVert = /* glsl */ `
  attribute float aAlong;
  attribute float aSide;
  varying float vAlong;
  varying float vSide;
  void main() {
    vAlong = aAlong;
    vSide = aSide;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const ribbonFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uEnergy;
  varying float vAlong;
  varying float vSide;
  void main() {
    float edge = 1.0 - vSide * vSide;
    float fade = pow(1.0 - vAlong, 1.7);
    float a = edge * edge * fade * uEnergy;
    vec3 col = mix(uColor, vec3(1.0), smoothstep(0.55, 1.0, edge) * 0.55 * (1.0 - vAlong));
    gl_FragColor = vec4(col * 1.15, a * 0.4);
  }
`
const glowFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uEnergy;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float a = exp(-d * d * 5.0) * uEnergy;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), exp(-d * d * 30.0)) * 1.3, a * 0.55);
  }
`
const ringFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLife;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float band = exp(-pow((d - 0.86) / 0.06, 2.0)) + 0.35 * exp(-pow((d - 0.7) / 0.12, 2.0));
    float a = band * uLife * step(d, 1.0);
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.35) * 1.4, a * 0.7);
  }
`
const uvVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const _ndc = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _hit = new THREE.Vector3()

// pointer NDC → world point on the plane z = PLANE_Z (written into `out`)
function toPlane(camera, x, y, out) {
  _ndc.set(x, y, 0.5).unproject(camera)
  _dir.copy(_ndc).sub(camera.position).normalize()
  const t = (PLANE_Z - camera.position.z) / (Math.abs(_dir.z) > 1e-4 ? _dir.z : -1e-4)
  return out.copy(camera.position).addScaledVector(_dir, t)
}

export default function CursorTrail({ tier = 'high', color = '#f5c04a' }) {
  const camera = useThree((s) => s.camera)
  const light = useRef()
  const withLight = tier !== 'low'

  const d = useMemo(() => {
    const pts = new Float32Array(N * 3)
    const pos = new Float32Array(N * 2 * 3)
    const along = new Float32Array(N * 2)
    const side = new Float32Array(N * 2)
    for (let i = 0; i < N; i++) {
      along[i * 2] = along[i * 2 + 1] = i / (N - 1)
      side[i * 2] = 1
      side[i * 2 + 1] = -1
    }
    const index = []
    for (let i = 0; i < N - 1; i++) {
      const a = i * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
    const geo = new THREE.BufferGeometry()
    const posAttr = new THREE.BufferAttribute(pos, 3)
    posAttr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('position', posAttr)
    geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1))
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1))
    geo.setIndex(index)
    const col = new THREE.Color(color)
    const ribbonMat = new THREE.ShaderMaterial({
      vertexShader: ribbonVert,
      fragmentShader: ribbonFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uColor: { value: col }, uEnergy: { value: 0 } },
    })
    const plane = new THREE.PlaneGeometry(1, 1)
    const glowMat = new THREE.ShaderMaterial({
      vertexShader: uvVert,
      fragmentShader: glowFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: col }, uEnergy: { value: 0 } },
    })
    const rings = Array.from({ length: RINGS }, () => ({
      t: 1e9,
      mat: new THREE.ShaderMaterial({
        vertexShader: uvVert,
        fragmentShader: ringFrag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: col }, uLife: { value: 0 } },
      }),
      mesh: null,
    }))
    return { pts, pos, geo, ribbonMat, plane, glowMat, rings, col, head: new THREE.Vector3(), target: new THREE.Vector3(), lx: 0, ly: 0, nx: 0, ny: 1, energy: 0, presence: 0, init: false, seq: 0, ringHead: 0 }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const targetColor = useMemo(() => new THREE.Color(), [])
  targetColor.set(color)

  useEffect(
    () => () => {
      d.geo.dispose()
      d.ribbonMat.dispose()
      d.plane.dispose()
      d.glowMat.dispose()
      d.rings.forEach((r) => r.mat.dispose())
    },
    [d],
  )

  const ribbonRef = useRef()
  const glowRef = useRef()
  const ringRefs = useRef([])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const p = fx.pointer
    d.col.lerp(targetColor, 1 - Math.exp(-dt * 3))

    // ---- click / tap ripple rings ----
    if (p.downSeq !== d.seq) {
      d.seq = p.downSeq
      if (!fx.reduced) {
        const r = d.rings[d.ringHead]
        d.ringHead = (d.ringHead + 1) % RINGS
        r.t = 0
        const m = ringRefs.current[d.rings.indexOf(r)]
        if (m) toPlane(camera, (p.downX / window.innerWidth) * 2 - 1, -((p.downY / window.innerHeight) * 2 - 1), m.position)
      }
    }
    for (let i = 0; i < RINGS; i++) {
      const r = d.rings[i]
      const m = ringRefs.current[i]
      if (!m) continue
      r.t += dt
      const life = r.t < 0.85 ? 1 - r.t / 0.85 : 0
      m.visible = life > 0
      if (life > 0) {
        const k = 1 - Math.pow(1 - r.t / 0.85, 3)
        m.scale.setScalar(0.15 + k * (p.touch ? 2.4 : 1.3))
        r.mat.uniforms.uLife.value = life * life
      }
    }

    // ---- ribbon ----
    const want = p.has && !fx.reduced ? 1 : 0
    d.presence += (want - d.presence) * (1 - Math.exp(-dt * 5))
    toPlane(camera, p.x, p.y, d.target)
    const pts = d.pts
    const appeared = p.has && !d.hadPointer
    d.hadPointer = p.has
    if (!d.init || appeared || (d.presence < 0.02 && d.target.distanceTo(d.head) > 0.5) || d.target.distanceTo(d.head) > 2.5) {
      // first sight of the cursor, a re-entry, or a teleport (touch, tab switch): start collapsed at the cursor, no streak
      d.head.copy(d.target)
      for (let i = 0; i < N; i++) {
        pts[i * 3] = d.head.x
        pts[i * 3 + 1] = d.head.y
        pts[i * 3 + 2] = d.head.z
      }
      d.init = true
    }
    const hx = d.head.x
    const hy = d.head.y
    d.head.lerp(d.target, 1 - Math.exp(-dt * 26))
    const speed = Math.hypot(d.head.x - hx, d.head.y - hy) / Math.max(dt, 1e-3)
    const eTarget = Math.min(speed / 5, 1) * d.presence
    d.energy += (eTarget - d.energy) * (1 - Math.exp(-dt * (eTarget > d.energy ? 14 : 2.2)))

    for (let i = N - 1; i > 0; i--) {
      const j = i * 3
      pts[j] = pts[j - 3]
      pts[j + 1] = pts[j - 2] + dt * 0.12
      pts[j + 2] = pts[j - 1] - dt * 1.8
    }
    pts[0] = d.head.x
    pts[1] = d.head.y
    pts[2] = d.head.z

    const pos = d.pos
    const W = 0.05 * (0.4 + d.energy * 0.6)
    const ribbonOn = d.energy > 0.003
    // the ribbon is rebuilt (and re-uploaded) only while it is visible
    for (let i = 0; ribbonOn && i < N; i++) {
      const a = Math.max(0, i - 1) * 3
      const b = Math.min(N - 1, i + 1) * 3
      const tx = pts[a] - pts[b]
      const ty = pts[a + 1] - pts[b + 1]
      const len = Math.hypot(tx, ty)
      if (len > 1e-5) {
        d.nx = -ty / len
        d.ny = tx / len
      }
      const w = W * Math.pow(1 - i / (N - 1), 0.85)
      const j = i * 3
      const o = i * 6
      pos[o] = pts[j] + d.nx * w
      pos[o + 1] = pts[j + 1] + d.ny * w
      pos[o + 2] = pts[j + 2]
      pos[o + 3] = pts[j] - d.nx * w
      pos[o + 4] = pts[j + 1] - d.ny * w
      pos[o + 5] = pts[j + 2]
    }
    if (ribbonOn) d.geo.attributes.position.needsUpdate = true
    d.ribbonMat.uniforms.uEnergy.value = d.energy
    if (ribbonRef.current) ribbonRef.current.visible = ribbonOn

    const g = glowRef.current
    if (g) {
      g.position.copy(d.head)
      g.scale.setScalar(0.5 + d.energy * 0.5)
      d.glowMat.uniforms.uEnergy.value = d.presence * (0.12 + d.energy * 0.8)
      g.visible = d.glowMat.uniforms.uEnergy.value > 0.003
    }
    if (light.current) {
      light.current.position.set(d.head.x, d.head.y, d.head.z + 0.8)
      light.current.intensity = d.presence * (0.8 + d.energy * 7)
      light.current.color.copy(d.col)
    }
  })

  return (
    <group>
      <mesh ref={ribbonRef} geometry={d.geo} material={d.ribbonMat} frustumCulled={false} renderOrder={20} />
      <mesh ref={glowRef} geometry={d.plane} material={d.glowMat} frustumCulled={false} renderOrder={21} />
      {d.rings.map((r, i) => (
        <mesh key={i} ref={(m) => (ringRefs.current[i] = m)} geometry={d.plane} material={r.mat} visible={false} frustumCulled={false} renderOrder={22} />
      ))}
      {withLight ? <pointLight ref={light} intensity={0} distance={7} decay={2} /> : null}
    </group>
  )
}
