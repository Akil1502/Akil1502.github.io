import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

// LIGHT TRAILS — while a hero is in flight (portal → past the lens → formation) it drags a ribbon of light in its
// own colour. The flight is scroll-scrubbed and analytic, so the trail needs no history buffer: it is simply the
// same path sampled a little further back in time (k − Δ…k), billboarded toward the camera on the CPU (6 ribbons ×
// SEG samples, one draw call, buffers written in place). Scrolling backwards pulls the trail backwards too.

const SEG = 30
const SPAN = 0.3 // how much of the flight (in k) the trail covers

const vert = /* glsl */ `
  attribute float aT;
  attribute float aSide;
  attribute float aTok;
  uniform vec3 uColor[6];
  uniform float uAlpha[6];
  varying float vT;
  varying float vSide;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    int ti = int(aTok + 0.5);
    vT = aT;
    vSide = aSide;
    vColor = uColor[ti];
    vAlpha = uAlpha[ti];
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`
const frag = /* glsl */ `
  varying float vT;
  varying float vSide;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float across = 1.0 - abs(vSide);
    float a = pow(across, 1.3) * pow(1.0 - vT, 1.7) * smoothstep(0.0, 0.06, vT + 0.02) * vAlpha;
    vec3 col = mix(vColor, vec3(1.0, 0.97, 0.9), pow(across, 5.0) * 0.7 * (1.0 - vT)) * 1.6;
    gl_FragColor = vec4(col, a);
  }
`

export default function Trails({ dir, colors }) {
  const mesh = useRef()
  const { geometry, material, posAttr } = useMemo(() => {
    const n = colors.length
    const verts = n * SEG * 2
    const g = new THREE.BufferGeometry()
    const pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3)
    pos.setUsage(THREE.DynamicDrawUsage)
    const aT = new Float32Array(verts)
    const aSide = new Float32Array(verts)
    const aTok = new Float32Array(verts)
    const index = []
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < SEG; j++) {
        const v = (k * SEG + j) * 2
        aT[v] = aT[v + 1] = j / (SEG - 1)
        aSide[v] = -1
        aSide[v + 1] = 1
        aTok[v] = aTok[v + 1] = k
        if (j < SEG - 1) index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3)
      }
    }
    g.setAttribute('position', pos)
    g.setAttribute('aT', new THREE.BufferAttribute(aT, 1))
    g.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1))
    g.setAttribute('aTok', new THREE.BufferAttribute(aTok, 1))
    g.setIndex(index)
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uColor: { value: colors.map((c) => new THREE.Color(c)) },
        uAlpha: { value: new Array(colors.length).fill(0) },
      },
    })
    return { geometry: g, material: m, posAttr: pos }
  }, [colors])
  const work = useMemo(
    () => ({
      pts: Array.from({ length: SEG }, () => new THREE.Vector3()),
      tan: new THREE.Vector3(),
      view: new THREE.Vector3(),
      side: new THREE.Vector3(),
    }),
    [],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const d = dir.current
    const arr = posAttr.array
    const alpha = material.uniforms.uAlpha.value
    const cam = state.camera.position
    let any = false
    for (let i = 0; i < colors.length; i++) {
      const tr = d.trails[i]
      const on = d.active && tr.on > 0.002 && !d.lite
      alpha[i] = on ? tr.on : 0
      if (!on) continue
      any = true
      const k = tr.k
      const P = work.pts
      for (let j = 0; j < SEG; j++) d.pathAt(i, Math.max(0, k - (j / (SEG - 1)) * SPAN), P[j])
      const w0 = tr.width
      for (let j = 0; j < SEG; j++) {
        const a = P[Math.max(0, j - 1)]
        const b = P[Math.min(SEG - 1, j + 1)]
        work.tan.subVectors(a, b)
        work.view.subVectors(cam, P[j])
        work.side.crossVectors(work.tan, work.view)
        const l = work.side.length()
        const w = w0 * Math.pow(1 - j / SEG, 0.7)
        if (l > 1e-6) work.side.multiplyScalar(w / l)
        else work.side.set(0, 0, 0)
        const v = ((i * SEG + j) * 2) * 3
        arr[v] = P[j].x - work.side.x
        arr[v + 1] = P[j].y - work.side.y
        arr[v + 2] = P[j].z - work.side.z
        arr[v + 3] = P[j].x + work.side.x
        arr[v + 4] = P[j].y + work.side.y
        arr[v + 5] = P[j].z + work.side.z
      }
    }
    if (any) posAttr.needsUpdate = true
    if (mesh.current) mesh.current.visible = any || d.frame <= 4
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={4} />
}
