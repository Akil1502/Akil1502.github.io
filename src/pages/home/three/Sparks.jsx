import { useMemo, useRef, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useDispose } from './useDispose'

// GPU spark bursts (plate locks, weld points, impacts): one instanced draw of camera-facing streaks. Each spark is a
// ballistic particle (drag + gravity) evaluated entirely in the vertex shader from its spawn data, stretched along its
// screen-space velocity and cooling white → orange → red. burst() writes a few slots of a ring buffer; nothing is
// simulated on the CPU. World space (the mesh sits at the scene root).
const vert = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aVel;
attribute vec4 aInfo; // x: spawn time, y: life, z: size, w: hue (> 0.7 = repulsor cyan)
uniform float uTime;
varying float vK;
varying float vHue;
varying vec2 vUv;
void main() {
  float age = uTime - aInfo.x;
  vK = age / aInfo.y;
  vHue = aInfo.w;
  vUv = uv;
  if (age < 0.0 || vK >= 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  const float DRAG = 2.6;
  const float GRAV = 5.5;
  float dr = exp(-DRAG * age);
  vec3 p = aOrigin + aVel * (1.0 - dr) / DRAG + vec3(0.0, -0.5 * GRAV * age * age, 0.0);
  vec3 v = aVel * dr + vec3(0.0, -GRAV * age, 0.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec2 vv = (viewMatrix * vec4(v, 0.0)).xy;
  float sp = length(vv);
  vec2 d2 = sp > 1e-4 ? vv / sp : vec2(1.0, 0.0);
  vec2 side = vec2(-d2.y, d2.x);
  float len = clamp(sp * 0.045, 0.015, 0.5) * aInfo.z;
  float wid = 0.016 * aInfo.z * (1.0 - vK * 0.6);
  mv.xy += d2 * (position.x - 0.5) * len + side * position.y * wid;
  gl_Position = projectionMatrix * mv;
}`
const frag = /* glsl */ `
varying float vK;
varying float vHue;
varying vec2 vUv;
void main() {
  float a = (1.0 - vK);
  a *= a;
  float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
  vec3 hot = vec3(1.0, 0.96, 0.85);
  vec3 warm = vHue > 0.7 ? vec3(0.45, 0.9, 1.0) : mix(vec3(1.0, 0.5, 0.12), vec3(0.9, 0.16, 0.05), smoothstep(0.4, 1.0, vK));
  vec3 col = mix(hot, warm, smoothstep(0.0, 0.45, vK));
  gl_FragColor = vec4(col * 2.6 * a * across * (0.25 + 0.75 * vUv.x), 1.0);
}`

const Sparks = forwardRef(function Sparks({ tier = 'high' }, ref) {
  const N = tier === 'high' ? 720 : tier === 'medium' ? 380 : 160
  const mesh = useMemo(() => {
    const plane = new THREE.PlaneGeometry(1, 1)
    plane.translate(0.5, 0, 0) // x: 0 tail … 1 head
    const g = new THREE.InstancedBufferGeometry()
    g.index = plane.index
    g.setAttribute('position', plane.getAttribute('position'))
    g.setAttribute('uv', plane.getAttribute('uv'))
    g.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3))
    g.setAttribute('aVel', new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3))
    const info = new Float32Array(N * 4)
    for (let i = 0; i < N; i++) info[i * 4] = -999 // never spawned
    g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4))
    g.instanceCount = N
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(g, m)
    mesh.frustumCulled = false
    mesh.renderOrder = 6
    plane.dispose()
    return mesh
  }, [N])
  useDispose([mesh.geometry, mesh.material], [mesh])
  const st = useRef({ next: 0, now: 0, dirty: false, live: 0 })

  useImperativeHandle(
    ref,
    () => ({
      // pos: world point · dir: main direction (unit; null = all round) · count · speed · spread 0..1 · hue (0.9 = cyan)
      burst(pos, dir, count = 40, { speed = 4, spread = 0.7, hue = 0, life = 0.9, size = 1 } = {}) {
        const s = st.current
        const g = mesh.geometry
        const o = g.attributes.aOrigin.array
        const v = g.attributes.aVel.array
        const inf = g.attributes.aInfo.array
        const n = Math.min(count, N)
        for (let k = 0; k < n; k++) {
          const i = s.next
          s.next = (s.next + 1) % N
          // random direction in a cone round dir (or a sphere)
          let rx = Math.random() * 2 - 1
          let ry = Math.random() * 2 - 1
          let rz = Math.random() * 2 - 1
          const rl = Math.hypot(rx, ry, rz) || 1
          rx /= rl
          ry /= rl
          rz /= rl
          let dx = rx
          let dy = ry
          let dz = rz
          if (dir) {
            dx = dir.x + rx * spread
            dy = dir.y + ry * spread
            dz = dir.z + rz * spread
            const dl = Math.hypot(dx, dy, dz) || 1
            dx /= dl
            dy /= dl
            dz /= dl
          }
          const sp = speed * (0.35 + Math.random() * 0.75)
          o[i * 3] = pos.x
          o[i * 3 + 1] = pos.y
          o[i * 3 + 2] = pos.z
          v[i * 3] = dx * sp
          v[i * 3 + 1] = dy * sp + 0.8
          v[i * 3 + 2] = dz * sp
          inf[i * 4] = s.now + Math.random() * 0.04
          inf[i * 4 + 1] = life * (0.5 + Math.random() * 0.7)
          inf[i * 4 + 2] = size * (0.6 + Math.random() * 0.8)
          inf[i * 4 + 3] = hue > 0 ? hue : Math.random() < 0.12 ? 0.9 : 0
        }
        s.dirty = true
        s.live = Math.max(s.live, life * 1.3)
      },
    }),
    [mesh, N],
  )

  useFrame((state, dt) => {
    const s = st.current
    s.now = state.clock.elapsedTime
    mesh.material.uniforms.uTime.value = s.now
    s.live = Math.max(0, s.live - dt)
    mesh.visible = s.live > 0
    if (s.dirty) {
      const g = mesh.geometry
      g.attributes.aOrigin.needsUpdate = true
      g.attributes.aVel.needsUpdate = true
      g.attributes.aInfo.needsUpdate = true
      s.dirty = false
    }
  })

  return <primitive object={mesh} />
})

export default Sparks
