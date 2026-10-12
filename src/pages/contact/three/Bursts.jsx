import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'

// IMPACT SPARKS — every landing throws a fistful of white-hot streaks out of the impact point. Fully analytic on the
// GPU (ballistic flight with air drag + gravity, evaluated per vertex from the burst's start time), drawn as
// screen-space streaks between the spark's position now and 75 ms ago, so fast sparks smear like a long exposure.
// About one in eight sparks is a "lens seeker": it is thrown almost straight at the camera and tears past the
// viewer as a long streak. One instanced draw call for every burst; nothing is drawn while no burst is alive.

export const BURSTS = 16

const vert = /* glsl */ `
  uniform float uTime;
  uniform vec2 uRes;
  uniform vec4 uB[${BURSTS}];
  uniform vec3 uC[${BURSTS}];
  uniform float uPow[${BURSTS}];
  attribute float aBurst;
  attribute vec3 aDir;
  attribute float aSpeed;
  attribute float aSize;
  attribute float aLifeT;
  varying float vLife;
  varying float vSide;
  varying vec3 vColor;
  vec3 posAt(vec3 o, vec3 v, float a) {
    const float K = 2.4;
    return o + v * ((1.0 - exp(-K * a)) / K) + vec3(0.0, -1.1, 0.0) * a * a;
  }
  void main() {
    int bi = int(aBurst + 0.5);
    vec4 B = uB[bi];
    float age = uTime - B.w;
    float life = age / aLifeT;
    vLife = life;
    vColor = uC[bi];
    vSide = position.y;
    if (B.w < 0.0 || life <= 0.0 || life >= 1.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
    vec3 vel = aDir * aSpeed * uPow[bi];
    vec3 p1 = posAt(B.xyz, vel, age);
    vec3 p0 = posAt(B.xyz, vel, max(0.0, age - 0.075));
    vec4 c1 = projectionMatrix * viewMatrix * vec4(p1, 1.0);
    vec4 c0 = projectionMatrix * viewMatrix * vec4(p0, 1.0);
    if (c1.w < 0.3 || c0.w < 0.3) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
    vec2 s1 = c1.xy / c1.w;
    vec2 s0 = c0.xy / c0.w;
    vec2 dpx = (s1 - s0) * uRes * 0.5;
    float len = length(dpx);
    vec2 dir = len > 0.001 ? dpx / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float w = clamp(aSize * (1.0 - life * 0.5) * (24.0 / c1.w), 1.1, 16.0);
    vec4 c = position.x > 0.5 ? c1 : c0;
    vec2 offPx = nrm * position.y * w + dir * (position.x - 0.5) * 2.0 * w;
    c.xy += offPx / (uRes * 0.5) * c.w;
    gl_Position = c;
  }
`
const frag = /* glsl */ `
  varying float vLife;
  varying float vSide;
  varying vec3 vColor;
  void main() {
    float across = 1.0 - abs(vSide);
    float a = pow(across, 1.2) * pow(1.0 - vLife, 0.9);
    // white-hot at birth, cooling into the hero's colour
    vec3 col = mix(vec3(1.0, 0.96, 0.88), vColor, smoothstep(0.05, 0.5, vLife)) * (2.8 - 1.6 * vLife);
    gl_FragColor = vec4(col, a);
  }
`

export default function Bursts({ dir, tier }) {
  const mesh = useRef()
  const per = tier === 'high' ? 64 : tier === 'medium' ? 36 : 16
  const { geometry, material } = useMemo(() => {
    const n = BURSTS * per
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 2, 1, 3])
    const burst = new Float32Array(n)
    const dirs = new Float32Array(n * 3)
    const speed = new Float32Array(n)
    const size = new Float32Array(n)
    const lifeT = new Float32Array(n)
    const v = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      burst[i] = Math.floor(i / per)
      const seeker = Math.random() < 0.13
      if (seeker) {
        v.set((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.55, 1).normalize()
        speed[i] = 10 + Math.random() * 5
      } else {
        v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1)
        if (v.lengthSq() < 1e-4) v.set(0, 1, 0)
        v.normalize()
        if (Math.random() < 0.65) v.z = Math.abs(v.z) * 0.7 + 0.3
        v.y += 0.25
        v.normalize()
        speed[i] = 2.2 + Math.pow(Math.random(), 1.6) * 6.5
      }
      dirs[i * 3] = v.x
      dirs[i * 3 + 1] = v.y
      dirs[i * 3 + 2] = v.z
      size[i] = 0.7 + Math.pow(Math.random(), 2) * 2.0
      lifeT[i] = 0.7 + Math.random() * 0.9
    }
    g.setAttribute('aBurst', new THREE.InstancedBufferAttribute(burst, 1))
    g.setAttribute('aDir', new THREE.InstancedBufferAttribute(dirs, 3))
    g.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speed, 1))
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 1))
    g.setAttribute('aLifeT', new THREE.InstancedBufferAttribute(lifeT, 1))
    g.instanceCount = n
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uB: { value: Array.from({ length: BURSTS }, () => new THREE.Vector4(0, 0, 0, -1)) },
        uC: { value: Array.from({ length: BURSTS }, () => new THREE.Color('#ffffff')) },
        uPow: { value: new Array(BURSTS).fill(1) },
      },
    })
    return { geometry: g, material: m }
  }, [per])
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const d = dir.current
    const t = state.clock.elapsedTime
    const u = material.uniforms
    u.uTime.value = t
    u.uRes.value.set(state.size.width, state.size.height)
    let any = false
    for (let i = 0; i < BURSTS; i++) {
      const b = d.bursts[i]
      if (b.at >= 0 && t - b.at > 1.5) b.at = -1
      if (b.at >= 0) any = true
      u.uB.value[i].set(b.x, b.y, b.z, d.active ? b.at : -1)
      u.uPow.value[i] = b.power
      if (b.dirty) {
        u.uC.value[i].set(b.color)
        b.dirty = false
      }
    }
    if (mesh.current) mesh.current.visible = any || d.frame <= 4
  })

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={9} />
}
