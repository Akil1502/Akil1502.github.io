import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { COL, CX, CZ, groundHeight, rng, tmpObj } from './gammaConst'

// Floating debris: low-poly boulders torn out of the crater, orbiting slowly in the gamma field.
// `lev` (0..1, owned by the scene) is how hard the field is lifting them: 0 = lying in the rubble, 1 = suspended
// high above the crater. A SMASH drops the field (lev → 0 in a blink) and the rocks bounce back up on the field.
// On top of the orbit every rock carries a small physical offset (spring + damping), so the field can be shoved:
//   · the cursor is a 3D ray from the lens: rocks near it are pushed away from it and tumble faster
//   · state.blasts (queued by the scene on every SMASH, ground-group space) throw nearby rocks out and up
//   · state.heave (fast scroll) rattles the whole cloud upward
// Instanced: 3 rock shapes, one draw each. Nothing allocated per frame.

function rockGeometry(detail, seed) {
  const g = new THREE.IcosahedronGeometry(0.5, detail)
  const p = g.attributes.position
  const h = (x, y, z) => {
    const s = Math.sin(x * 63.1 + y * 17.9 + z * 41.3 + seed * 9.7) * 43758.5453
    return s - Math.floor(s)
  }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const k = 0.72 + 0.5 * h(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100))
    p.setXYZ(i, x * k * 1.15, y * k * 0.85, z * k)
  }
  g.computeVertexNormals()
  return g
}

const RAY_R = 1.5 // reach of the cursor's push (world units around the ray)

export default function Debris({ tier, state }) {
  const total = tier === 'high' ? 150 : tier === 'medium' ? 84 : 42
  const geos = useMemo(() => [rockGeometry(0, 1), rockGeometry(0, 2), rockGeometry(1, 3)], [])
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos])
  const meshes = [useRef(), useRef(), useRef()]
  const group = useRef()
  const per = Math.ceil(total / 3)
  const data = useMemo(() => {
    const r = rng(902 + total)
    return Array.from({ length: per * 3 }, (_, i) => {
      const inner = r() < 0.4
      const rad = inner ? 1.0 + r() * 2.4 : 2.6 + r() * 3.2
      const a = r() * Math.PI * 2
      return {
        a0: a,
        rad,
        // a few big boulders, many pebbles
        size: (r() < 0.12 ? 0.55 + r() * 0.5 : 0.1 + r() * 0.3) * (inner ? 0.9 : 1),
        h: 0.6 + r() * 3.4 + (inner ? 0.6 : 0),
        w: (0.05 + r() * 0.09) * (r() < 0.5 ? 1 : -1) * (inner ? 1.4 : 1),
        bob: r() * Math.PI * 2,
        spinA: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: 0.2 + r() * 0.9,
        rest: 0, // ground height at the orbit (rocks resting in the rubble)
        lagK: 0.6 + r() * 0.8, // heavier rocks answer the field later
        lev: 1, // the field starts high: the rocks hang in the air until the first smash
        // physical offset from the orbit + its velocity, and extra tumble from being hit
        ox: 0,
        oy: 0,
        oz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rot: 0,
        rotV: 0,
        seed: r(),
        mesh: i % 3,
        slot: Math.floor(i / 3),
      }
    })
  }, [per, total])

  const q = useMemo(() => new THREE.Quaternion(), [])
  useLayoutEffect(() => {
    for (const d of data) d.rest = groundHeight(CX + Math.cos(d.a0) * d.rad, CZ + Math.sin(d.a0) * d.rad) + d.size * 0.35
  }, [data])

  useFrame((s, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    const t = s.clock.elapsedTime
    const target = state.lev
    const ray = state.ray
    const rayOn = ray && ray.on > 0.01
    const heave = state.heave || 0
    // blasts queued this frame (ground-group space)
    const blasts = state.blasts
    const nb = blasts ? blasts.n : 0
    const damp = Math.exp(-3.2 * dt)
    for (const d of data) {
      // each rock follows the field with its own inertia; a drop (state.drop) slams everything down at once
      const k = state.drop > 0 ? 1 - Math.pow(0.004, dt * (0.8 + d.lagK * 0.4)) : 1 - Math.pow(0.25, dt * d.lagK)
      d.lev += ((state.drop > 0 ? 0 : target) - d.lev) * k
      const ang = d.a0 + t * d.w
      const rr = d.rad * (1 + 0.18 * d.lev + 0.12 * heave) // the cloud swells as it lifts (and when the ground heaves)
      const bx = CX + Math.cos(ang) * rr
      const bz = CZ + Math.sin(ang) * rr * 0.85
      const by = d.rest + d.h * d.lev + Math.sin(t * 0.8 + d.bob) * 0.12 * d.lev
      const x = bx + d.ox
      const y = by + d.oy
      const z = bz + d.oz
      // forces on the offset: spring home, the cursor ray, blasts, heave
      let ax = -d.ox * 9
      let ay = -d.oy * 9
      let az = -d.oz * 9
      if (rayOn) {
        // closest point on the cursor ray → push perpendicular to it, harder the closer the rock sits
        const px = x - ray.ox
        const py = y - ray.oy
        const pz = z - ray.oz
        const along = px * ray.dx + py * ray.dy + pz * ray.dz
        if (along > 0) {
          const qx = px - ray.dx * along
          const qy = py - ray.dy * along
          const qz = pz - ray.dz * along
          const dist = Math.sqrt(qx * qx + qy * qy + qz * qz)
          const reach = RAY_R + d.size
          if (dist < reach) {
            const f = (1 - dist / reach) * (1 - dist / reach) * 70 * ray.on / (0.6 + d.size)
            const inv = 1 / (dist + 0.001)
            ax += qx * inv * f
            ay += qy * inv * f + f * 0.25
            az += qz * inv * f
            d.rotV += f * dt * 0.6
          }
        }
      }
      for (let b = 0; b < nb; b++) {
        const bl = blasts.list[b]
        const dx = x - bl.x
        const dz = z - bl.z
        const dd = dx * dx + dz * dz
        const fall = Math.exp(-dd / (bl.r * bl.r))
        if (fall < 0.02) continue
        const inv = 1 / (Math.sqrt(dd) + 0.3)
        const imp = (bl.power * 9 * fall) / (0.5 + d.size)
        d.vx += dx * inv * imp
        d.vz += dz * inv * imp
        d.vy += imp * (0.9 + d.seed)
        d.rotV += imp * 1.4
      }
      if (heave > 0.05) ay += heave * heave * 26 * (0.4 + d.seed) * Math.max(0, Math.sin(t * (5 + d.seed * 6) + d.seed * 40))
      d.vx = (d.vx + ax * dt) * damp
      d.vy = (d.vy + ay * dt) * damp
      d.vz = (d.vz + az * dt) * damp
      d.ox += d.vx * dt
      d.oy += d.vy * dt
      d.oz += d.vz * dt
      // never sink into the rubble
      if (by + d.oy < d.rest) {
        d.oy = d.rest - by
        if (d.vy < 0) d.vy *= -0.35
      }
      d.rotV *= Math.exp(-1.6 * dt)
      d.rot += d.rotV * dt
      tmpObj.position.set(bx + d.ox, by + d.oy, bz + d.oz)
      q.setFromAxisAngle(d.spinA, t * d.spin * (0.25 + d.lev) + d.rot)
      tmpObj.quaternion.copy(q)
      tmpObj.scale.setScalar(d.size)
      tmpObj.updateMatrix()
      meshes[d.mesh].current?.setMatrixAt(d.slot, tmpObj.matrix)
    }
    if (blasts) blasts.n = 0
    for (const m of meshes) if (m.current) m.current.instanceMatrix.needsUpdate = true
  })

  return (
    <group ref={group}>
      {geos.map((g, i) => (
        <instancedMesh key={i} ref={meshes[i]} args={[g, null, per]} frustumCulled={false}>
          <meshStandardMaterial color={i === 2 ? COL.rockHi : '#1d251d'} roughness={0.82} metalness={0.15} flatShading envMapIntensity={0.9} emissive={COL.greenDeep} emissiveIntensity={0.05} />
        </instancedMesh>
      ))}
    </group>
  )
}
