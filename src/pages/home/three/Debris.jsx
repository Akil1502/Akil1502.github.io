import { useMemo, useRef, useEffect, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { scroll } from '../../../three/scrollStore'
import { useDispose } from './useDispose'

// WORKSHOP DEBRIS — loose hex nuts and armour offcuts adrift in the hangar between the far wall and the lens, so the
// space has real depth. Physics on a small fixed pool (CPU, no allocation): they drift towards the camera and stream
// with the scroll (fast scrolling flings them past the lens), the cursor shoves the ones it passes over, plate locks
// and blasts throw them outwards, and the repulsor beam blows them off its axis. One instanced draw per shape.
const _o = new THREE.Object3D()
const _p = new THREE.Vector3()
const _c = new THREE.Color()
const PAINT = ['#3a3e47', '#4c515b', '#2b2e35', '#a50b15', '#d39a47']

const Debris = forwardRef(function Debris({ tier = 'high', reduced = false }, ref) {
  const { camera, size } = useThree()
  const per = tier === 'high' ? 18 : tier === 'medium' ? 10 : 6
  const N = per * 2
  const geo = useMemo(() => {
    const nut = new THREE.CylinderGeometry(1, 1, 0.55, 6, 1)
    nut.rotateX(Math.PI / 2)
    const shard = new THREE.BoxGeometry(1.6, 0.12, 1)
    return { nut, shard }
  }, [])
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ metalness: 0.9, roughness: 0.34, envMapIntensity: 1.4 }), [])
  useDispose([geo, mat], [geo, mat])
  const meshA = useRef()
  const meshB = useRef()
  const S = useMemo(
    () => ({
      p: new Float32Array(N * 3),
      v: new Float32Array(N * 3),
      r: new Float32Array(N * 3),
      w: new Float32Array(N * 3),
      s: new Float32Array(N),
      init: false,
      mx: 0,
      my: 0,
    }),
    [N],
  )

  const halfAt = (z) => Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.max(0.5, camera.position.z - z)
  const spawn = (i, zMin, zMax) => {
    const z = zMin + Math.random() * (zMax - zMin)
    const h = halfAt(z)
    const asp = size.width / Math.max(1, size.height)
    S.p[i * 3] = camera.position.x + (Math.random() * 2 - 1) * h * asp * 1.05
    S.p[i * 3 + 1] = camera.position.y + (Math.random() * 2 - 1) * h * 1.05
    S.p[i * 3 + 2] = z
    S.v[i * 3] = (Math.random() - 0.5) * 0.1
    S.v[i * 3 + 1] = (Math.random() - 0.5) * 0.1
    S.v[i * 3 + 2] = 0
    for (let k = 0; k < 3; k++) {
      S.r[i * 3 + k] = Math.random() * Math.PI * 2
      S.w[i * 3 + k] = (Math.random() - 0.5) * 1.2
    }
    S.s[i] = (i < per ? 0.03 : 0.045) * (0.6 + Math.random() * 0.8)
  }

  useEffect(() => {
    // paint: mostly gunmetal, a few candy-red and gold offcuts
    for (const m of [meshA.current, meshB.current]) {
      if (!m) continue
      for (let i = 0; i < per; i++) m.setColorAt(i, _c.set(PAINT[Math.random() < 0.7 ? i % 3 : 3 + (i % 2)]))
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }, [per])

  useImperativeHandle(
    ref,
    () => ({
      // radial shove from a world point (plate lock / impact)
      shock(c, k = 1) {
        if (reduced) return
        for (let i = 0; i < N; i++) {
          const dx = S.p[i * 3] - c.x
          const dy = S.p[i * 3 + 1] - c.y
          const dz = S.p[i * 3 + 2] - c.z
          const d2 = dx * dx + dy * dy + dz * dz + 0.3
          const f = (k * 9) / d2
          const d = Math.sqrt(d2)
          S.v[i * 3] += (dx / d) * f
          S.v[i * 3 + 1] += (dy / d) * f
          S.v[i * 3 + 2] += (dz / d) * f * 0.5
          S.w[i * 3] += (Math.random() - 0.5) * f * 4
          S.w[i * 3 + 1] += (Math.random() - 0.5) * f * 4
        }
      },
      // blown off the beam axis a → b
      blast(a, b, k = 1) {
        if (reduced) return
        const bx = b.x - a.x
        const by = b.y - a.y
        const bz = b.z - a.z
        const bl = bx * bx + by * by + bz * bz || 1
        for (let i = 0; i < N; i++) {
          const px = S.p[i * 3] - a.x
          const py = S.p[i * 3 + 1] - a.y
          const pz = S.p[i * 3 + 2] - a.z
          const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / bl))
          const qx = px - bx * h
          const qy = py - by * h
          const qz = pz - bz * h
          const d = Math.sqrt(qx * qx + qy * qy + qz * qz) + 0.05
          const f = k * 14 * Math.exp(-d * d * 0.35)
          S.v[i * 3] += (qx / d) * f + bx * 0.04 * f
          S.v[i * 3 + 1] += (qy / d) * f + by * 0.04 * f
          S.v[i * 3 + 2] += (qz / d) * f * 0.6
          S.w[i * 3] += (Math.random() - 0.5) * f * 3
          S.w[i * 3 + 2] += (Math.random() - 0.5) * f * 3
        }
      },
    }),
    [N, S, reduced],
  )

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    if (!S.init) {
      for (let i = 0; i < N; i++) spawn(i, -8, 7.5)
      S.init = true
    }
    const camZ = camera.position.z
    const asp = size.width / Math.max(1, size.height)
    const vel = scroll.velocity || 0
    // cursor velocity (NDC / s) for the wake
    const mvx = (scroll.mouse.x - S.mx) / Math.max(dt, 1e-3)
    const mvy = (scroll.mouse.y - S.my) / Math.max(dt, 1e-3)
    S.mx = scroll.mouse.x
    S.my = scroll.mouse.y
    const drift = reduced ? 0 : 0.18 + Math.min(Math.abs(vel), 140) * 0.028
    const lift = reduced ? 0 : vel * 0.012
    const damp = Math.exp(-1.6 * dt)
    for (let i = 0; i < N; i++) {
      const i3 = i * 3
      if (!reduced) {
        // cursor: shove + drag along with the pointer's motion
        _p.set(S.p[i3], S.p[i3 + 1], S.p[i3 + 2]).project(camera)
        const dx = (_p.x - scroll.mouse.x) * asp
        const dy = _p.y - scroll.mouse.y
        const d = Math.hypot(dx, dy)
        if (d < 0.28 && _p.z < 1) {
          const f = (1 - d / 0.28) * halfAt(S.p[i3 + 2])
          S.v[i3] += ((dx / (d + 1e-3)) * 3.2 + mvx * 0.35) * f * dt
          S.v[i3 + 1] += ((dy / (d + 1e-3)) * 3.2 + mvy * 0.35) * f * dt
          S.w[i3 + 2] += (Math.random() - 0.5) * 8 * f * dt
        }
      }
      S.v[i3] *= damp
      S.v[i3 + 1] *= damp
      S.v[i3 + 2] = S.v[i3 + 2] * damp + (1 - damp) * drift
      S.p[i3] += S.v[i3] * dt
      S.p[i3 + 1] += (S.v[i3 + 1] + lift) * dt
      S.p[i3 + 2] += S.v[i3 + 2] * dt
      for (let k = 0; k < 3; k++) {
        S.w[i3 + k] += ((Math.sign(S.w[i3 + k]) || 1) * 0.4 - S.w[i3 + k]) * (1 - Math.exp(-0.8 * dt))
        S.r[i3 + k] += S.w[i3 + k] * dt
      }
      // recycle: past the lens or far out of frame → back to the far end
      const h = halfAt(S.p[i3 + 2])
      if (S.p[i3 + 2] > camZ - 0.7 || Math.abs(S.p[i3] - camera.position.x) > h * asp * 1.6 + 1 || Math.abs(S.p[i3 + 1] - camera.position.y) > h * 1.6 + 1) spawn(i, -9, -4)
      const m = i < per ? meshA.current : meshB.current
      if (!m) continue
      _o.position.set(S.p[i3], S.p[i3 + 1], S.p[i3 + 2])
      _o.rotation.set(S.r[i3], S.r[i3 + 1], S.r[i3 + 2])
      _o.scale.setScalar(S.s[i])
      _o.updateMatrix()
      m.setMatrixAt(i < per ? i : i - per, _o.matrix)
    }
    if (meshA.current) meshA.current.instanceMatrix.needsUpdate = true
    if (meshB.current) meshB.current.instanceMatrix.needsUpdate = true
  })

  return (
    <>
      <instancedMesh ref={meshA} args={[geo.nut, mat, per]} frustumCulled={false} />
      <instancedMesh ref={meshB} args={[geo.shard, mat, per]} frustumCulled={false} />
    </>
  )
})

export default Debris
