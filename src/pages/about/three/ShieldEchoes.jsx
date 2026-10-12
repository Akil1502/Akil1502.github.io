import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { BANDS, buildShieldGeometries, disposeShieldGeometries } from './shieldGeometry'

/* ------------------------------------------------------------------------------------------------
 * SHIELD STORM — echo shields that fly in true depth.
 * K instanced copies of the shield (same materials as the hero shield, lighter geometry; 7 draw calls
 * whatever K is: every part is an InstancedMesh and they all share one instance-matrix buffer).
 * Each echo flies a two-leg ricochet in 3D, both legs quadratic Béziers:
 *   leg A  start → R    the start is either behind the camera (the arrival STORM: echoes rush past the
 *                       lens into the scene) or the shield itself (a VOLLEY: click / fast scroll);
 *                       R sits on the edge of the frame at some depth — the ricochet (sparks, flash, kick)
 *   leg B  R → shield   swinging the other way in depth (toward the lens or deep into the haze), homing
 *                       on the live position of the hero shield, which absorbs it (glint, spin kick)
 * The rig owns the clock: it calls update(...) once per frame after it has placed the hero shield and
 * receives ricochet / absorb callbacks. Light trails for the echoes go to LightTrail ribbons 1..K.
 * ---------------------------------------------------------------------------------------------- */

const TAU = Math.PI * 2
const PARTS = ['outer', 'silver', 'inner', 'core', 'rim', 'back', 'star']

function bez(a, c, b, u) {
  const v = 1 - u
  return v * v * a + 2 * v * u * c + u * u * b
}
const easeInQuad = (t) => t * t
const rand = (a, b) => a + Math.random() * (b - a)
const P = { x: 0, y: 0, z: 0 }

// position of echo e at its local time t (leg B homes on the live target `main`) → P
function at(e, t, main) {
  if (t < e.tA) {
    const u = Math.max(0, t / e.tA)
    P.x = bez(e.sx, e.cax, e.rx, u)
    P.y = bez(e.sy, e.cay, e.ry, u)
    P.z = bez(e.sz, e.caz, e.rz, u)
  } else {
    const u = Math.min(1, (t - e.tA) / e.tB)
    const k = easeInQuad(u) * 0.55 + u * 0.45
    P.x = bez(e.rx, e.cbx, main.x, k)
    P.y = bez(e.ry, e.cby, main.y, k)
    P.z = bez(e.rz, e.cbz, main.z, k)
  }
  return P
}

const ShieldEchoes = forwardRef(function ShieldEchoes({ tier = 'high', materials }, ref) {
  const K = tier === 'high' ? 6 : tier === 'medium' ? 4 : 2
  const geo = useMemo(() => buildShieldGeometries(tier === 'low' ? 40 : 72), [tier])
  useEffect(() => () => disposeShieldGeometries(geo), [geo])
  const matrix = useMemo(() => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(K * 16), 16)
    a.setUsage(THREE.DynamicDrawUsage)
    return a
  }, [K])
  const meshes = useRef([])
  const dummy = useMemo(() => new THREE.Object3D(), [])

  const echoes = useMemo(
    () =>
      Array.from({ length: K }, () => ({
        on: false,
        t: 0,
        delay: 0,
        tA: 0.5,
        tB: 0.6,
        hit: false,
        // leg A: s → r via ca ; leg B: r → target via cb (target is live)
        sx: 0, sy: 0, sz: 0,
        cax: 0, cay: 0, caz: 0,
        rx: 0, ry: 0, rz: 0,
        cbx: 0, cby: 0, cbz: 0,
        x: 0, y: 0, z: 0,
        px: 0, py: 0, pz: 0,
        spin: Math.random() * TAU,
        spinVel: 14,
        scale: 0.8,
        trail: false,
      })),
    [K],
  )

  // the shared instance buffer goes on every part (before the first render); nothing is drawn until an
  // echo is live, but the programs compile with the page (count 0 skips the draw, not the compile)
  const bind = (i) => (el) => {
    meshes.current[i] = el
    if (el && el.instanceMatrix !== matrix) {
      el.instanceMatrix = matrix
      el.count = 0
    }
  }

  const parts = useMemo(() => {
    const byKey = {}
    BANDS.forEach((b, i) => (byKey[b.key] = { geo: geo.bands[i], mat: materials[b.mat] }))
    byKey.rim = { geo: geo.rim, mat: materials.rim }
    byKey.back = { geo: geo.back, mat: materials.back }
    byKey.star = { geo: geo.star, mat: materials.star }
    return PARTS.map((k) => byKey[k])
  }, [geo, materials])

  useImperativeHandle(
    ref,
    () => ({
      count: K,
      active() {
        for (let i = 0; i < K; i++) if (echoes[i].on) return true
        return false
      },
      /**
       * Launch the storm.
       * mode 'storm'  — from behind the camera (arrival), staggered
       * mode 'volley' — out of the shield at (ox, oy, oz)
       * view: { cx, cy, camZ, tanHalf, aspect } (camera centre + frustum maths)
       */
      launch(mode, ox, oy, oz, rad, view) {
        const { cx, cy, camZ, tanHalf, aspect } = view
        // The storm keeps to the shield's half of the frame, so it never flies across the copy beside it
        // (desktop: shield right, text left → bx = 1; phone: shield above the text → by = 1). A centred
        // shield leaves the storm free to use the whole frame. The click volley is deliberate and ignores it.
        const sd = Math.max(1, camZ - oz)
        const snx = (ox - cx) / (tanHalf * sd * aspect)
        const sny = (oy - cy) / (tanHalf * sd)
        const keep = mode === 'storm'
        const bx = keep && Math.abs(snx) > 0.2 ? Math.sign(snx) : 0
        const by = keep && !bx && Math.abs(sny) > 0.2 ? Math.sign(sny) : 0
        for (let i = 0; i < K; i++) {
          const e = echoes[i]
          e.on = true
          e.hit = false
          e.t = 0
          e.trail = false
          e.scale = rad * rand(0.72, 0.9)
          const side = bx || (i % 2 ? -1 : 1)
          // the ricochet point: on the frame edge (left / right, some top / bottom) at depth zr
          const zr = rand(-3.5, 1.2)
          const hh = tanHalf * (camZ - zr)
          const hw = hh * aspect
          const edge = i % 3 === 2 ? 'v' : 'h'
          if (edge === 'h') {
            e.rx = cx + side * hw * 0.9
            e.ry = cy + (by ? by * rand(0.3, 0.8) : rand(-0.55, 0.55)) * hh
          } else {
            e.rx = cx + (bx ? bx * rand(0.25, 0.75) : rand(-0.6, 0.6)) * hw
            e.ry = cy + (by || (i % 4 < 2 ? 1 : -1)) * hh * 0.86
          }
          e.rz = zr
          const toward = i % 2 === 0
          if (mode === 'storm') {
            // from behind the viewer, offset so they skim past the lens (not through it)
            e.delay = i * 0.07 + rand(0, 0.05)
            e.sx = cx + side * rand(1.3, 2.1)
            e.sy = cy + (by ? by * rand(0.5, 1.2) : rand(-1.1, 1.1))
            e.sz = camZ + rand(1.5, 3)
            e.cax = (e.sx + e.rx) * 0.5 + side * 0.6
            e.cay = (e.sy + e.ry) * 0.5
            e.caz = rand(2, 5)
            e.tA = rand(0.42, 0.58)
            e.tB = rand(0.55, 0.85)
            e.cbz = toward ? -7 : rand(-2, 1)
          } else {
            e.delay = i * 0.045
            e.sx = ox
            e.sy = oy
            e.sz = oz
            // half the volley comes at the lens, half dives deep into the haze
            e.caz = toward ? rand(4.2, 6) : rand(-9, -6)
            e.cax = (ox + e.rx) * 0.5 + rand(-1, 1)
            e.cay = (oy + e.ry) * 0.5 + rand(-1, 1)
            e.tA = rand(0.38, 0.52)
            e.tB = rand(0.6, 0.85)
            e.cbz = toward ? rand(-8, -5) : rand(3.5, 5.5)
          }
          e.cbx = e.rx + (cx - e.rx) * (bx ? 0.12 : 0.3)
          e.cby = e.ry + (by ? by * rand(0, 1.2) : rand(-1.2, 1.2))
          e.spinVel = rand(16, 26) * (Math.random() > 0.5 ? 1 : -1)
          e.x = e.sx
          e.y = e.sy
          e.z = e.sz
        }
      },
      stop() {
        for (let i = 0; i < K; i++) echoes[i].on = false
      },
      /**
       * Advance the echoes and write the instances.
       * main: live target { x, y, z }; cb: { ricochet(x,y,z,dx,dy), absorb(i), trail(i, x,y,z, width, k) | idle(i) }
       */
      update(dt, main, cb) {
        let n = 0
        for (let i = 0; i < K; i++) {
          const e = echoes[i]
          if (!e.on) {
            cb.idle(i)
            continue
          }
          e.t += dt
          const t = e.t - e.delay
          if (t < 0) {
            cb.idle(i)
            continue
          }
          e.px = e.x
          e.py = e.y
          e.pz = e.z
          if (t >= e.tA && !e.hit) {
            e.hit = true
            cb.ricochet(e.rx, e.ry, e.rz, e.px - e.rx, e.py - e.ry)
            e.spinVel *= -1.3
          }
          if (t >= e.tA + e.tB) {
            e.on = false
            cb.absorb(i)
            cb.idle(i)
            continue
          }
          at(e, t, main)
          e.x = P.x
          e.y = P.y
          e.z = P.z
          e.spin += e.spinVel * dt
          // face roughly along the flight: tip toward the direction of travel, tumble a little
          const vx = (e.x - e.px) / Math.max(dt, 1e-3)
          const vy = (e.y - e.py) / Math.max(dt, 1e-3)
          const vz = (e.z - e.pz) / Math.max(dt, 1e-3)
          const sp = Math.hypot(vx, vy, vz)
          // shrink to nothing as it is absorbed
          const tb = t >= e.tA ? (t - e.tA) / e.tB : 0
          const s = e.scale * (tb > 0.85 ? Math.max(0.05, (1 - tb) / 0.15) : 1) * Math.min(1, t * 6 + 0.2)
          dummy.position.set(e.x, e.y, e.z)
          dummy.rotation.set(Math.max(-1.1, Math.min(1.1, -vy * 0.06 + vz * 0.03)), Math.max(-1.1, Math.min(1.1, vx * 0.06)), e.spin)
          dummy.scale.setScalar(s)
          dummy.updateMatrix()
          dummy.matrix.toArray(matrix.array, n * 16)
          n++
          // the trail is sampled along the curve itself (sub-steps on slow frames), so it stays a smooth arc
          // whatever the frame rate; the first sample after launch has no meaningful predecessor
          if (!e.trail) {
            e.trail = true
            cb.reset(i, e.x, e.y, e.z)
          } else {
            const k = Math.min(1, sp / 6)
            const steps = Math.min(5, Math.max(1, Math.ceil(Math.hypot(e.x - e.px, e.y - e.py, e.z - e.pz) / 0.3)))
            for (let j = 1; j < steps; j++) {
              at(e, t - dt * (1 - j / steps), main)
              cb.trail(i, P.x, P.y, P.z, s * 0.7, k)
            }
            cb.trail(i, e.x, e.y, e.z, s * 0.7, k)
          }
        }
        for (let m = 0; m < meshes.current.length; m++) {
          const mesh = meshes.current[m]
          if (mesh) mesh.count = n
        }
        if (n) matrix.needsUpdate = true
        return n
      },
    }),
    [K, echoes, matrix, dummy],
  )

  return (
    <group>
      {parts.map((p, i) => (
        <instancedMesh
          key={PARTS[i]}
          ref={bind(i)}
          args={[p.geo, p.mat, K]}
          frustumCulled={false}
          raycast={() => null}
        />
      ))}
    </group>
  )
})

export default ShieldEchoes
