import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

// WARP STREAKS — light streaks streaming past the lens: hard during the camera's push through LET'S ASSEMBLE, and a
// faint hint whenever the visitor scrolls fast anywhere on the page. Each streak lives on a cylinder around the
// camera's axis and cycles from deep in the scene to just past the viewer; its length stretches with speed.
// One instanced draw call (camera-axis-aligned quads billboarded in the vertex shader); hidden when idle.

const vert = /* glsl */ `
  uniform float uPhase;
  uniform float uDepth;
  uniform float uStretch;
  uniform vec3 uCam;
  attribute float aAng;
  attribute float aRad;
  attribute float aSeed;
  attribute float aRate;
  attribute float aLen;
  attribute float aWidth;
  varying float vX;
  varying float vY;
  varying float vFade;
  varying float vSeed;
  void main() {
    float f = fract(aSeed + uPhase * aRate);
    float zHead = uCam.z - 1.2 - (1.0 - f) * uDepth;
    float len = aLen * (0.25 + uStretch * 2.6);
    float z = zHead - len * (1.0 - position.x);
    vec3 c = vec3(uCam.x * 0.8 + cos(aAng) * aRad, uCam.y * 0.6 + sin(aAng) * aRad * 0.8, z);
    vec3 view = normalize(cameraPosition - c);
    vec3 side = cross(vec3(0.0, 0.0, 1.0), view);
    float sl = length(side);
    side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
    c += side * position.y * aWidth;
    gl_Position = projectionMatrix * viewMatrix * vec4(c, 1.0);
    vX = position.x;
    vY = position.y;
    vFade = smoothstep(0.0, 0.3, f) * smoothstep(1.0, 0.82, f);
    vSeed = aSeed;
  }
`
const frag = /* glsl */ `
  uniform float uAmt;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vX;
  varying float vY;
  varying float vFade;
  varying float vSeed;
  void main() {
    float a = pow(1.0 - abs(vY), 1.5) * pow(vX, 1.4) * vFade * uAmt;
    vec3 col = mix(uColorA, uColorB, step(0.72, vSeed)) * (0.8 + vX);
    gl_FragColor = vec4(col, a);
  }
`

export default function Warp({ dir, tier }) {
  const mesh = useRef()
  const phase = useRef(0)
  const count = tier === 'high' ? 280 : tier === 'medium' ? 150 : 64
  const { geometry, material } = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 2, 1, 3])
    const ang = new Float32Array(count)
    const rad = new Float32Array(count)
    const seed = new Float32Array(count)
    const rate = new Float32Array(count)
    const len = new Float32Array(count)
    const width = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      ang[i] = Math.random() * Math.PI * 2
      rad[i] = 0.9 + Math.pow(Math.random(), 0.8) * 6.5
      seed[i] = Math.random()
      rate[i] = 0.6 + Math.random() * 0.8
      len[i] = 0.6 + Math.random() * 1.6
      width[i] = 0.006 + Math.pow(Math.random(), 3) * 0.028
    }
    g.setAttribute('aAng', new THREE.InstancedBufferAttribute(ang, 1))
    g.setAttribute('aRad', new THREE.InstancedBufferAttribute(rad, 1))
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1))
    g.setAttribute('aRate', new THREE.InstancedBufferAttribute(rate, 1))
    g.setAttribute('aLen', new THREE.InstancedBufferAttribute(len, 1))
    g.setAttribute('aWidth', new THREE.InstancedBufferAttribute(width, 1))
    g.instanceCount = count
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uPhase: { value: 0 },
        uDepth: { value: 34 },
        uStretch: { value: 0 },
        uCam: { value: new THREE.Vector3(0, 0, 10) },
        uAmt: { value: 0 },
        uColorA: { value: new THREE.Color('#ffd98a') },
        uColorB: { value: new THREE.Color('#ff6a3a') },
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

  useFrame((state, dtRaw) => {
    const d = dir.current
    const dt = Math.min(dtRaw, 0.05)
    const amt = d.active && !d.lite ? d.warp : 0
    const u = material.uniforms
    phase.current += dt * (0.05 + d.warpSpeed)
    u.uPhase.value = phase.current
    u.uStretch.value = d.warpSpeed
    u.uAmt.value = amt
    u.uCam.value.copy(state.camera.position)
    if (mesh.current) mesh.current.visible = amt > 0.004 || d.frame <= 4
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />
}
