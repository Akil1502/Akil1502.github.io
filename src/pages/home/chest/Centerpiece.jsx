import { useMemo, useRef, useEffect, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { armorUniforms } from '../three/armor'
import { naniteSize } from '../three/Nanites'
import { disposeAll } from '../three/useDispose'
import { loadChestData } from './loadChest'
import { getChestMaterials, chestUniforms } from './chestMaterials'
import { NANO_D, NANO_F, REACTOR, ASM_END, lockTime } from './chestField'
import { scroll } from '../../../three/scrollStore'
import meta from './meta'

// ARMOURED CHEST — the Home (Iron Man) centrepiece. A collectible-style armour bust with a heroic V-taper, built
// around the shared arc reactor (which sits recessed in a deep machined socket): candy-red pectorals on a gold trim
// layer meeting at a gold sternum ridge and keel, a segmented gold chevron ab stack, red side-rib plates sweeping into a
// narrow waist, gunmetal collarbones under a hollow gorget, and articulated pauldrons (a broad red cap with a spine
// over a gold trim and two tucked lames). No arms, no head, no face.
//  · suit-up   nanites hop out of the reactor and skim over the body, growing the circuit-traced under-suit; then the
//              SUIT-UP GANTRY: every armour piece flies in from off-screen (some from behind the camera), hovers out
//              along its explode vector and slams home — dir.onPlateLock fires for each one (sparks, weld, impulse)
//  · power-up  the panel seams and seal rings lamp-strike on (cyan), then pulse outward from the heart
//  · diagnostic the plates fly out radially from the reactor over the circuit-traced (PCB) under-suit
// The group pivots round the reactor socket (see useFrame), so the socket stays on the reactor whatever the turn.
// Geometry is generated procedurally in a worker (chestGeometry.js); materials are session-cached.

const STRIKE = [0, 0.7, 0.15, 1, 0.4, 1] // lamp strike over 0.7 s
function strikeAt(t) {
  if (t >= 0.7) return 1
  const f = (t / 0.7) * (STRIKE.length - 1)
  const i = Math.floor(f)
  return STRIKE[i] + (STRIKE[i + 1] - STRIKE[i]) * (f - i)
}

// dev-only inspection: ?cpx=noglow (no power-up glow), ?cpx=e0.7 (force the exploded view to 0.7), ?cpx=r0.5 (freeze
// the nanotech suit-up at reveal 0.5; combine as ?cpx=e0.7r0.9)
const CPX = import.meta.env.DEV && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('cpx') || '' : ''
const CPX_E = /e([\d.]+)/.exec(CPX)
const CPX_R = /r([\d.]+)/.exec(CPX)

const PARTS = ['under', 'red', 'gold', 'gun', 'chrome', 'glow']
// the swarm is fully landed (every nanite past nk = 1.1) above this reveal → skip its draw call
const SWARM_DONE = NANO_D + NANO_F * 1.1
// where HomeScene attaches the reactor (helmet-group space, not rotated with the armour) and where the socket is
const ATTACH = new THREE.Vector3(...meta.reactorAnchor)
const SOCKET = new THREE.Vector3(...REACTOR)
const _q = new THREE.Quaternion()
const _v = new THREE.Vector3()
const _n = new THREE.Vector3()
const _cam = new THREE.Vector3()
const _m3 = new THREE.Matrix3()
// dev-only: ?cpx=a0.5 freezes the gantry at uAsm 0.5
const CPX_A = /a([\d.]+)/.exec(CPX)

function toGeometry(m) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3))
  g.setAttribute('aExp', new THREE.BufferAttribute(m.aExp, 4))
  g.setAttribute('aSeam', new THREE.BufferAttribute(m.aSeam, 1))
  g.setAttribute('aFly', new THREE.BufferAttribute(m.aFly, 4))
  g.setAttribute('aPiv', new THREE.BufferAttribute(m.aPiv, 4))
  g.setIndex(new THREE.BufferAttribute(m.index, 1))
  g.computeBoundingSphere()
  // the exploded view moves vertices in the shader: grow the culling sphere to cover it
  g.boundingSphere.radius += 0.75
  return g
}

function buildSwarm(sw, count, material) {
  const size = naniteSize(count)
  const hex = new THREE.CylinderGeometry(size, size, size * 0.32, 6, 1)
  hex.setAttribute('aTarget', new THREE.InstancedBufferAttribute(sw.aTarget, 3))
  hex.setAttribute('aNormalT', new THREE.InstancedBufferAttribute(sw.aNormal, 3))
  hex.setAttribute('aRand', new THREE.InstancedBufferAttribute(sw.aRand, 4))
  const mesh = new THREE.InstancedMesh(hex, material, count)
  mesh.instanceColor = new THREE.InstancedBufferAttribute(sw.color, 3)
  mesh.frustumCulled = false
  mesh.visible = false
  return mesh
}

export default function Centerpiece({ dir, tier = 'high', count = 5200, sourceRef }) {
  const quality = tier === 'low' ? 'low' : 'high'
  const [data, setData] = useState(null)
  useEffect(() => {
    let alive = true
    loadChestData(quality, count).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [quality, count])
  const M = useMemo(() => getChestMaterials(tier), [tier])
  return data ? <Chest data={data} M={M} dir={dir} tier={tier} count={count} sourceRef={sourceRef} /> : null
}

function Chest({ data, M, dir, tier, count, sourceRef }) {
  const { gl, camera, scene } = useThree()
  const geos = useMemo(() => Object.fromEntries(PARTS.map((k) => [k, toGeometry(data.meshes[k])])), [data])
  const swarm = useMemo(() => buildSwarm(data.swarm, count, M.nanites), [data, count, M])
  const hitGeo = useMemo(() => {
    const g = new THREE.SphereGeometry(1, 24, 16)
    g.scale(1.3, 1.12, 0.6)
    g.translate(0, -0.05, -0.45)
    return g
  }, [])
  // the materials are session-cached (programs survive a round trip); only per-mount geometry is freed here
  useEffect(
    () => () => {
      disposeAll(Object.values(geos), hitGeo)
      swarm.geometry.dispose()
      swarm.dispose()
    },
    [geos, swarm, hitGeo],
  )

  const all = useRef()
  const root = useRef()
  const strike = useRef({ on: false, t: 10, level: 0, fired: false })
  const warmed = useRef(false)
  const warmWait = useRef(0)
  // programs compiled by the warm-up that the driver has not finished yet (KHR_parallel_shader_compile)
  const warming = useRef(null)
  // hover / click only count while the armour is (mostly) formed: the raycaster does not skip hidden objects, so the
  // invisible hit volume would otherwise answer while the suit is retracted into the reactor
  const live = useRef(false)
  const gantry = useRef({ prev: ASM_END, lockT: data.pieces.map((pc) => lockTime(pc.d)), cx: 0, cy: 0, push: 0, rattle: 0, ug: 0 })

  // HUD anchors: four different plates (pauldron cap, pectoral, side rib, abdominal segment), top → bottom
  useEffect(() => {
    dir.helmAnchor = (name, out) => {
      const a = data.anchors[name]
      if (!a || !root.current) return out.set(0, 0, 0)
      const E = chestUniforms.uExplode.value
      // same offset (and breathing) as the vertex shader applies to the plate
      const k = E * (1 + 0.045 * Math.sin(armorUniforms.uTime.value * 1.6 + a.w * 6.2832) * E)
      out.set(a.p[0] + a.e[0] * k, a.p[1] + a.e[1] * k, a.p[2] + a.e[2] * k)
      root.current.updateWorldMatrix(true, false)
      return root.current.localToWorld(out)
    }
    dir.pieceWorld = (i, out, outN) => {
      const pc = data.pieces[i]
      if (!pc || !root.current) return false
      root.current.updateWorldMatrix(true, false)
      out.set(pc.c[0], pc.c[1], pc.c[2])
      root.current.localToWorld(out)
      if (outN) outN.set(pc.n[0], pc.n[1], pc.n[2]).applyMatrix3(_m3.getNormalMatrix(root.current.matrixWorld)).normalize()
      return true
    }
    dir.plates = data.pieces.length
    // lock times, so HomeScene can count locked plates against this frame's progress (no one-frame lag in the readout)
    dir.lockT = gantry.current.lockT
    return () => {
      dir.helmAnchor = null
      dir.chestReady = false
      dir.pieceWorld = null
      dir.lockT = null
      dir.plates = 0
      chestUniforms.uAsm.value = ASM_END
      chestUniforms.uPush.value = 0
      chestUniforms.uRattle.value = 0
      chestUniforms.uUnderGlow.value = 0
      dir.hover = false
      dir.eyes = 0
      dir.eyeLight = 0
      chestUniforms.uExplode.value = 0
      chestUniforms.uPower.value = 0
      M.glow.uniforms.uLevel.value = 0
    }
  }, [dir, data, M])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    if (CPX_R) armorUniforms.uReveal.value = +CPX_R[1]
    const reveal = armorUniforms.uReveal.value
    const asm = CPX_A ? +CPX_A[1] : dir.asm ?? ASM_END

    // one-time shader warm-up against the real scene (lights, env map) and a render target — the way HomeScene
    // warms the shared materials — so the armour, under-suit, glow and swarm programs exist before the suit-up.
    // Waits for the studio environment map (part of the program key) so the warm-up is not thrown away.
    if (!warmed.current && all.current && (scene.environment || ++warmWait.current > 120)) {
      warmed.current = true
      const rt = tier !== 'low' ? new THREE.WebGLRenderTarget(1, 1) : null
      const prev = gl.getRenderTarget()
      let mats = null
      try {
        if (rt) gl.setRenderTarget(rt)
        mats = gl.compile(all.current, camera, scene)
      } catch {
        /* compiles on first draw instead */
      } finally {
        gl.setRenderTarget(prev)
        rt?.dispose()
      }
      // The suit-up show (nanites + gantry) waits until the programs are really finished, not just queued: the first
      // draw of a program the driver is still compiling blocks the frame (on Windows / ANGLE that is a visible hitch
      // right as the plates start to fly). With parallel compile the status is polled each frame (below, capped at
      // 6 s); without it the links are forced now, while only the reactor is on stage.
      const progs = mats ? [...mats].map((m) => gl.properties.get(m)?.currentProgram).filter(Boolean) : []
      if (gl.extensions.has('KHR_parallel_shader_compile') && progs.length) warming.current = { progs, t0: performance.now() }
      else {
        for (const pr of progs) {
          try {
            pr.getUniforms()
          } catch {
            /* released meanwhile */
          }
        }
        dir.chestReady = true
      }
    }
    if (warming.current) {
      const w = warming.current
      w.progs = w.progs.filter((pr) => {
        if (!pr.isReady()) return true
        try {
          pr.getUniforms() // first use (uniform lookups) now, not on the first visible frame
        } catch {
          /* released meanwhile */
        }
        return false
      })
      if (!w.progs.length || performance.now() - w.t0 > 6000) {
        warming.current = null
        dir.chestReady = true
      }
    }

    // Pivot round the heart: HomeScene attaches the reactor at a fixed offset that does not turn with the armour, so
    // an armour turned about the stage origin would slide its socket off the reactor (at a strong mouse-look pitch
    // the reactor sank behind the socket floor or stood proud of it). Offset this group so the socket centre always
    // lands on the attachment point, whatever the parent's rotation.
    const g = all.current
    if (g?.parent) {
      _q.copy(g.parent.quaternion).invert()
      g.position.copy(ATTACH).applyQuaternion(_q).sub(SOCKET)
    }

    // below this reveal every nanite-built fragment is discarded and (asm = 0) every plate is parked → skip the draws
    if (root.current) root.current.visible = reveal > NANO_F - 0.01 || asm > 0.001
    live.current = reveal > 0.8 && asm >= 1
    if (!live.current) dir.hover = false
    swarm.visible = reveal > 0.001 && reveal < SWARM_DONE
    // nanite source: the reactor centre, given in the parent's space → this group's space
    if (sourceRef?.current && g) M.nanites.userData.uni.uSource.value.copy(sourceRef.current).sub(g.position)

    chestUniforms.uExplode.value = CPX_E ? +CPX_E[1] : dir.explode || 0

    // ---- SUIT-UP GANTRY: progress comes from HomeScene (dir.asm); a piece crossing its lock time fires its impact
    const G = gantry.current
    chestUniforms.uAsm.value = asm
    for (let i = 0; i < G.lockT.length; i++) {
      const lt = G.lockT[i]
      if (G.prev < lt && asm >= lt && asm - G.prev < 0.25 && dir.onPlateLock && dir.pieceWorld?.(i, _v, _n)) dir.onPlateLock(_v, _n, data.pieces[i], i)
    }
    G.prev = asm
    // cursor lift: plates near the pointer ease away from the body (a hair at rest, a lot in the exploded view)
    if (root.current) {
      const cam = state.camera
      _v.set(scroll.mouse.x, scroll.mouse.y, 0.5).unproject(cam)
      _cam.copy(cam.position)
      _v.sub(_cam).normalize()
      root.current.getWorldPosition(_n)
      const tz = Math.abs(_v.z) > 1e-4 ? (_n.z + 0.4 - _cam.z) / _v.z : 0
      _v.multiplyScalar(tz).add(_cam)
      root.current.worldToLocal(_v)
      const k = 1 - Math.pow(0.002, dt)
      const cu = chestUniforms.uCursor.value
      cu.x += (_v.x - cu.x) * k
      cu.y += (_v.y - cu.y) * k
      cu.z = 0.15
    }
    G.push += ((dir.hover ? 0.16 : 0.06) + (dir.explode || 0) * 0.5 - G.push) * (1 - Math.pow(0.05, dt))
    chestUniforms.uPush.value = live.current ? G.push : 0
    G.rattle += (Math.min(1, Math.abs(scroll.velocity || 0) / 90) * 0.1 - G.rattle) * (1 - Math.pow(0.02, dt))
    chestUniforms.uRattle.value = G.rattle
    G.ug += ((asm > 0.001 && asm < 1 ? 1 : 0) - G.ug) * (1 - Math.pow(0.03, dt))
    chestUniforms.uUnderGlow.value = G.ug

    // power-up: lamp strike on the seams / vents / seal rings once the suit is formed; re-armed on retract
    const s = strike.current
    const formed = reveal >= 1.06 && asm >= 1
    if (formed && !s.on) {
      s.on = true
      s.t = 0
      s.fired = false
    } else if (!formed && s.on && (reveal < 0.98 || asm < 0.98)) s.on = false
    if (s.on) {
      s.t += dt
      s.level = strikeAt(s.t)
      if (!s.fired && s.t >= 0.7) {
        s.fired = true
        dir.onPowerUp?.()
      }
    } else s.level = Math.max(0, s.level - dt * 5)
    const flare = 1 + (dir.hover ? 0.55 : 0) + (dir.blink || 0) * 1.6
    const lvl = CPX.includes('noglow') ? 0 : s.level * flare
    const t = state.clock.elapsedTime
    chestUniforms.uPower.value = lvl * (0.85 + 0.15 * Math.sin(t * 1.7))
    chestUniforms.uRim.value = dir.lightScale ?? 1
    M.glow.uniforms.uLevel.value = lvl * 3.2
    dir.eyes = s.level
    dir.eyeLight = lvl * 0.8
  })

  return (
    <group ref={all}>
      <group
        ref={root}
        visible={false}
        onPointerOver={(e) => {
          if (!live.current) return
          e.stopPropagation()
          dir.hover = true
        }}
        onPointerOut={() => (dir.hover = false)}
      >
        {PARTS.map((k) => (
          <mesh key={k} geometry={geos[k]} material={M[k]} raycast={noRaycast} frustumCulled={false} />
        ))}
        {/* cheap invisible hit volume for hover / click (the armour itself is ~300k triangles) */}
        <mesh geometry={hitGeo}>
          <meshBasicMaterial visible={false} />
        </mesh>
      </group>
      <primitive object={swarm} />
    </group>
  )
}

const noRaycast = () => null
