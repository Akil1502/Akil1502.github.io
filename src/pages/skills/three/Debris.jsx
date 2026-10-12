import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { scroll } from '../../../three/scrollStore'

// Storm debris, one InstancedMesh (one draw call) shared by two populations:
//   INFLOW  rock chips torn off the ground and sucked up into the vortex: each starts somewhere around the stage
//           (some right in front of the lens, so they sweep past the camera), spirals in toward the funnel mouth
//           and climbs its throat until the eye swallows it. Scroll speed and the vortex opening add suction.
//   BURST   chunks blasted out of a strike point (the page split, the finale slam): thrown mostly AT the camera
//           with gravity and tumble, so the big ones fly past / through the frame. burst(origin, power).
// Per-frame cost: a matrix compose per live instance (no allocations). Tiers scale both populations.
//
// Driven through `fx`: fx.vx/vy/vz (mouth centre), fx.vortexOpen, fx.vortexSpin, fx.flash, fx.debris 0..1.

const AXIS = new THREE.Vector3(0, Math.cos(-0.78), Math.sin(-0.78)) // must match Vortex TILT
const SIDE = new THREE.Vector3(1, 0, 0)
const UP = new THREE.Vector3().crossVectors(SIDE, AXIS) // perpendicular in the tilted plane

function rng(seed) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

const Debris = forwardRef(function Debris({ tier = 'high', fx }, ref) {
  const mesh = useRef()
  const NI = tier === 'high' ? 90 : tier === 'medium' ? 48 : 20
  const NB = tier === 'high' ? 46 : tier === 'medium' ? 28 : 12
  const N = NI + NB
  const { geo, mat } = useMemo(() => {
    const g = new THREE.IcosahedronGeometry(1, 0)
    // squash it into a chip so tumbling reads
    g.scale(1, 0.55, 0.8)
    const m = new THREE.MeshStandardMaterial({
      color: '#2b313b',
      roughness: 0.85,
      metalness: 0.1,
      flatShading: true,
      emissive: new THREE.Color('#8fd8ff'),
      emissiveIntensity: 0,
    })
    return { geo: g, mat: m }
  }, [])
  useEffect(
    () => () => {
      geo.dispose()
      mat.dispose()
    },
    [geo, mat],
  )

  // static per-chip data
  const inflow = useMemo(() => {
    const r = rng(77)
    const a = []
    for (let i = 0; i < NI; i++) {
      const near = i % 6 === 0 // every sixth chip starts in front of the lens
      a.push({
        phase: r(),
        speed: 0.05 + r() * 0.06,
        ang: r() * Math.PI * 2,
        spin: 0.6 + r() * 0.9,
        size: (near ? 0.09 + r() * 0.12 : 0.035 + r() * 0.08) * (tier === 'low' ? 1.3 : 1),
        sx: (r() - 0.5) * (near ? 7 : 22),
        sy: -2.6 + r() * 2.2,
        sz: near ? 4.5 + r() * 3.5 : -8 + r() * 10,
        rx: r() * 6,
        ry: r() * 6,
        rs: 1 + r() * 3,
      })
    }
    return a
  }, [NI, tier])
  const bursts = useMemo(() => {
    const a = []
    for (let i = 0; i < NB; i++) a.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Euler(), w: new THREE.Vector3(), size: 0, age: 0, life: 0, on: false })
    return a
  }, [NB])
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), a: new THREE.Vector3(), b: new THREE.Vector3(), cam: new THREE.Vector3(), nextB: 0, suction: 0, glow: 0 }), [])

  useImperativeHandle(
    ref,
    () => ({
      // origin: world Vector3, power ~0.5..1.5. Thrown toward the camera in a cone, with gravity.
      burst(origin, power = 1, camPos) {
        const cam = camPos || tmp.cam.set(0, 0, 10)
        const n = Math.round(NB * Math.min(1, 0.45 + power * 0.45))
        for (let k = 0; k < n; k++) {
          const b = bursts[tmp.nextB]
          tmp.nextB = (tmp.nextB + 1) % NB
          b.p.copy(origin)
          // aim: toward the camera, spread wide, kicked upward
          tmp.a.subVectors(cam, origin).normalize()
          const sp = (6 + Math.random() * 9) * power
          b.v.set(tmp.a.x + (Math.random() - 0.5) * 1.8, tmp.a.y + 0.35 + Math.random() * 0.9, tmp.a.z * (0.55 + Math.random() * 0.6))
          b.v.normalize().multiplyScalar(sp)
          b.q.set(Math.random() * 6, Math.random() * 6, Math.random() * 6)
          b.w.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14)
          b.size = (0.05 + Math.random() * 0.16) * (Math.random() < 0.18 ? 2.2 : 1)
          b.age = 0
          b.life = 1.4 + Math.random() * 0.9
          b.on = true
        }
        tmp.glow = 1
      },
    }),
    [NB, bursts, tmp],
  )

  useFrame((state, dt) => {
    const m = mesh.current
    if (!m) return
    const d = Math.min(dt, 0.1)
    const t = state.clock.elapsedTime
    const o = tmp.o
    const amt = fx.debris
    // suction: the vortex opening + scroll speed pull harder
    const want = 0.6 + fx.vortexOpen * 1.2 + Math.min(2.5, Math.abs(scroll.velocity) * 0.05)
    tmp.suction += (want - tmp.suction) * (1 - Math.pow(0.05, d))
    tmp.glow *= Math.exp(-d * 2.5)
    mat.emissiveIntensity = fx.flash * 0.35 + tmp.glow * 0.6
    const cx = fx.vx
    const cy = fx.vy
    const cz = fx.vz
    let idx = 0
    for (let i = 0; i < NI; i++) {
      const c = inflow[i]
      const u = (c.phase + t * c.speed * tmp.suction * 0.35) % 1
      c.ang += d * c.spin * tmp.suction * (0.4 + u * 2.2)
      // point on the funnel: radius shrinks as the chip climbs toward the eye
      const h = u * 9.5 * 0.8
      const r = 10.5 * (1 - u * 0.78) * 0.62
      const ca = Math.cos(c.ang)
      const sa = Math.sin(c.ang)
      tmp.a.set(cx, cy, cz).addScaledVector(AXIS, h).addScaledVector(SIDE, ca * r).addScaledVector(UP, sa * r)
      // early in its life the chip is still near where it was torn up
      const pull = Math.pow(1 - Math.min(1, u * 2.6), 2)
      tmp.b.set(c.sx, c.sy, c.sz)
      tmp.a.lerp(tmp.b, pull)
      const fade = Math.min(1, u * 14) * (1 - Math.max(0, (u - 0.86) / 0.14))
      const s = c.size * fade * amt
      o.position.copy(tmp.a)
      o.rotation.set(c.rx + t * c.rs, c.ry + t * c.rs * 0.7, 0)
      o.scale.setScalar(Math.max(1e-4, s))
      o.updateMatrix()
      m.setMatrixAt(idx++, o.matrix)
    }
    let live = 0
    for (let i = 0; i < NB; i++) {
      const b = bursts[i]
      if (b.on) {
        live++
        b.age += d
        b.v.y -= 9.8 * d * 0.8
        b.v.multiplyScalar(Math.exp(-d * 0.35))
        b.p.addScaledVector(b.v, d)
        b.q.x += b.w.x * d
        b.q.y += b.w.y * d
        b.q.z += b.w.z * d
        if (b.age > b.life || b.p.z > 9.6) b.on = false
      }
      o.position.copy(b.p)
      o.rotation.copy(b.q)
      const k = b.on ? Math.min(1, b.age * 12) * (1 - Math.max(0, (b.age - b.life + 0.3) / 0.3)) : 0
      o.scale.setScalar(Math.max(1e-4, b.size * k))
      o.updateMatrix()
      m.setMatrixAt(idx++, o.matrix)
    }
    m.instanceMatrix.needsUpdate = true
    m.visible = amt > 0.01 || live > 0
  })

  return <instancedMesh ref={mesh} args={[geo, mat, N]} frustumCulled={false} />
})

export default Debris
