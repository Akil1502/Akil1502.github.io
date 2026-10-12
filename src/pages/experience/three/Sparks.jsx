import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { stage } from './stage'

/* Spark physics for every impact in the vault (baton discharges at the cursor, tripped lasers, landing files):
   a fixed ring buffer of hot streaks with gravity, air drag and a bouncy floor (stage.floorY). Each spark is a thin
   additive box stretched along its velocity, cooling from white-hot to red (kind 0) or ice-blue (kind 1, baton arcs).
   `emitSparks()` can be called from anywhere (DOM or 3D) — it only writes into typed arrays. Zero allocations per
   frame; dead sparks are written once as zero-scale and then skipped. */

const MAX = 360
const P = new Float32Array(MAX * 3)
const V = new Float32Array(MAX * 3)
const LIFE = new Float32Array(MAX) // remaining seconds (≤ 0 = dead)
const SPAN = new Float32Array(MAX) // total life (for the cooling curve)
const KIND = new Uint8Array(MAX)
const DEAD = new Uint8Array(MAX).fill(1) // matrix already zeroed
let head = 0
let cap = MAX // tier cap (set by the mounted component)
let enabled = true

// Spray `n` sparks from (x, y, z). `dir` biases the spray (unit-ish vector or null), `speed` world units / s.
export function emitSparks(x, y, z, n = 12, { speed = 4, up = 1.6, spread = 1, life = 0.9, kind = 0, dx = 0, dy = 0, dz = 0 } = {}) {
  if (!enabled) return
  for (let k = 0; k < n; k++) {
    const i = head
    head = (head + 1) % cap
    // random direction on a sphere, squashed toward the bias direction
    const u = Math.random() * 2 - 1
    const a = Math.random() * Math.PI * 2
    const r = Math.sqrt(1 - u * u)
    const s = speed * (0.35 + Math.random() * 0.85)
    P[i * 3] = x
    P[i * 3 + 1] = y
    P[i * 3 + 2] = z
    V[i * 3] = (r * Math.cos(a) * spread + dx) * s
    V[i * 3 + 1] = (u * spread + dy) * s + up * (0.5 + Math.random())
    V[i * 3 + 2] = (r * Math.sin(a) * spread + dz) * s
    const l = life * (0.45 + Math.random() * 0.75)
    LIFE[i] = l
    SPAN[i] = l
    KIND[i] = kind
    DEAD[i] = 0
  }
}

const UP = new THREE.Vector3(0, 1, 0)
const m4 = new THREE.Matrix4()
const q = new THREE.Quaternion()
const pos = new THREE.Vector3()
const scl = new THREE.Vector3()
const dir = new THREE.Vector3()
const col = new THREE.Color()
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)
const HOT = new THREE.Color(3.2, 2.6, 2.4)
const RED = new THREE.Color(2.4, 0.12, 0.22)
const ICE = new THREE.Color(1.1, 1.9, 3.2)

export default function Sparks({ tier = 'high', reduced = false }) {
  const count = tier === 'high' ? MAX : tier === 'medium' ? 220 : 110
  const mesh = useRef()
  const colors = useMemo(() => new Float32Array(MAX * 3), [])

  useEffect(() => {
    cap = count
    enabled = !reduced
    head = 0
    LIFE.fill(0)
    DEAD.fill(0) // force one zeroing pass
    // draw only the tier's share of the pool (the buffer is allocated at MAX so a tier change never re-creates it)
    if (mesh.current) mesh.current.count = count
    return () => {
      LIFE.fill(0)
      enabled = true
    }
  }, [count, reduced])

  useFrame((_, dt) => {
    const im = mesh.current
    if (!im) return
    const d = Math.min(dt, 0.05)
    const floor = stage.floorY + 0.02
    const drag = Math.pow(0.18, d)
    let dirty = false
    for (let i = 0; i < count; i++) {
      if (LIFE[i] <= 0) {
        if (!DEAD[i]) {
          im.setMatrixAt(i, ZERO)
          DEAD[i] = 1
          dirty = true
        }
        continue
      }
      dirty = true
      LIFE[i] -= d
      const j = i * 3
      V[j + 1] -= 9.5 * d
      V[j] *= drag
      V[j + 1] *= drag
      V[j + 2] *= drag
      P[j] += V[j] * d
      P[j + 1] += V[j + 1] * d
      P[j + 2] += V[j + 2] * d
      if (P[j + 1] < floor && V[j + 1] < 0) {
        // bounce: lose most of the energy, skid along the floor
        P[j + 1] = floor
        V[j + 1] *= -0.38
        V[j] *= 0.7
        V[j + 2] *= 0.7
      }
      const vx = V[j]
      const vy = V[j + 1]
      const vz = V[j + 2]
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz)
      const k = Math.max(0, LIFE[i] / SPAN[i]) // 1 → 0 as it cools
      dir.set(vx, vy, vz).multiplyScalar(1 / Math.max(sp, 1e-4))
      q.setFromUnitVectors(UP, dir)
      const w = 0.012 + 0.012 * k
      scl.set(w, Math.min(0.55, 0.02 + sp * 0.035), w)
      pos.set(P[j], P[j + 1], P[j + 2])
      m4.compose(pos, q, scl)
      im.setMatrixAt(i, m4)
      col.copy(KIND[i] ? ICE : RED).lerp(HOT, k * k).multiplyScalar(0.25 + 0.95 * k)
      im.setColorAt(i, col)
    }
    if (dirty) {
      im.instanceMatrix.needsUpdate = true
      if (im.instanceColor) im.instanceColor.needsUpdate = true
    }
  })

  return (
    <instancedMesh ref={mesh} args={[null, null, MAX]} frustumCulled={false} renderOrder={6}>
      <instancedBufferAttribute attach="instanceColor" args={[colors, 3]} />
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial toneMapped={false} transparent blending={THREE.AdditiveBlending} depthWrite={false} />
    </instancedMesh>
  )
}
