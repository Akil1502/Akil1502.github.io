import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { Text } from '@react-three/drei'
import { STONES } from '../runes'
import { storm } from '../stormBus'
import { scroll } from '../../../three/scrollStore'
import { runeTexture, stoneGrainTexture } from './textures'

// The ring of runestones under the hammer: one carved standing stone per skill (10 core in storm-grey, 3 AI tools
// in warmer stone with gold runes). Each carries its rune (glowing additive glyph) and its skill name cut in Cinzel.
//
// ASSEMBLE: the first time the ring is called (fx.ring > 0.3) the stones burst up out of the ground in a shuffled
// order and snap into the ring with an overshoot; fx.ring then sinks / raises the whole ring per beat.
// LEVITATION: fx.spiral (0..1) lifts the stones off the ground into a rising spiral around the hammer, one after
// another, tumbling slowly as they float; scroll speed whips the spiral round (it springs back to the featured
// stone). fx.dropT >= 0 (seconds since the finale slam) drops them out of the air back into the ring, each landing
// with a flare.
// The ring / spiral turns the featured stone (storm.hover, else storm.feature) to the front, which lifts and
// brightens. A struck stone (hit()) blazes, then stays "awake" (its rune keeps glowing).
// ref: { worldPos(i, target), hit(i, power), group }

const N = STONES.length
const STEP = (Math.PI * 2) / N
const RISE = 1.35 // how far below the floor the stones start
const FLY = 0.75
const STAGGER = 0.055
// the levitating spiral: ~2.2 turns rising from just above the floor to above the hammer head
const SP_STEP = (Math.PI * 2) / 6
const SP_Y0 = 0.35
const SP_DY = 0.3
const SP_R0 = 2.05
const SP_DR = 0.045
const FONT = '/fonts/Cinzel-ExtraBold.ttf'
const COOL = new THREE.Color('#8fd8ff')
const GOLD = new THREE.Color('#ffcf73')
const WHITE = new THREE.Color('#ffffff')
const NAME_COOL = new THREE.Color('#c9d6e6')
const NAME_GOLD = new THREE.Color('#f2cf86')
// frames rendered (sunk under the floor, so unseen) right after mount, so the stone / rune / text shaders compile
// while the page transition still covers the screen instead of stalling the frame the ring first rises
const WARM_FRAMES = 3

const backOut = (x, c = 1.7) => (x >= 1 ? 1 : 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2))
const wrapAngle = (a) => ((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI

// the levitating spiral's energy track: a thin tube along the helix the stones float on, with pulses of
// lightning flowing up it (additive, so it blooms)
const helixVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const helixFrag = /* glsl */ `
  uniform float uTime;
  uniform float uAmt;
  uniform float uFlash;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    float u = vUv.x;
    float p1 = pow(fract(u * 9.0 - uTime * 0.8), 10.0);
    float p2 = pow(fract(u * 2.5 - uTime * 0.33 + 0.5), 18.0);
    float ends = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.9, 1.0, u));
    float k = (0.18 + p1 * 1.2 + p2 * 2.4 + uFlash * 0.5) * ends * uAmt;
    if (k < 0.004) discard;
    gl_FragColor = vec4(uColor * k, k);
  }
`
function helixGeometry(n, tier) {
  const pts = []
  const span = n - 1
  for (let k = 0; k <= 96; k++) {
    const i = -0.6 + (k / 96) * (span + 1.2) // a little past the first and last stone
    const a = i * SP_STEP
    const r = SP_R0 + i * SP_DR
    pts.push(new THREE.Vector3(Math.sin(a) * r, SP_Y0 + i * SP_DY - 0.06, Math.cos(a) * r))
  }
  const curve = new THREE.CatmullRomCurve3(pts)
  return new THREE.TubeGeometry(curve, tier === 'low' ? 160 : 320, 0.016, 5, false)
}

function rng(seed) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

// A rough-hewn standing stone: straight-ish flanks, an uneven rounded crown, chipped corners. Base at y = 0.
function stoneGeometry(seed, tier) {
  const r = rng(seed)
  const j = (a) => (r() - 0.5) * a
  const w = 0.31
  const s = new THREE.Shape()
  s.moveTo(-w + j(0.03), 0)
  s.lineTo(w + j(0.03), 0)
  s.lineTo(w + 0.02 + j(0.03), 0.34 + j(0.05))
  s.lineTo(w - 0.01 + j(0.03), 0.66 + j(0.05))
  s.quadraticCurveTo(w - 0.02 + j(0.04), 0.96 + j(0.05), 0.04 + j(0.06), 1.02 + j(0.04))
  s.quadraticCurveTo(-w + 0.02 + j(0.04), 0.98 + j(0.05), -w + j(0.03), 0.62 + j(0.05))
  s.lineTo(-w - 0.02 + j(0.03), 0.3 + j(0.05))
  s.closePath()
  const depth = 0.2
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    steps: 1,
    curveSegments: tier === 'low' ? 4 : 7,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.035,
    bevelSegments: tier === 'low' ? 1 : 2,
  })
  g.translate(0, 0, -depth / 2)
  return g
}

const Runestones = forwardRef(function Runestones({ tier = 'high', fx, radius = 2.7 }, ref) {
  const group = useRef()
  const stoneRefs = useRef([])
  const runeMats = useRef([])
  const textRefs = useRef([])
  const st = useRef({ clock: -1, rot: 0, srot: 0, whip: 0, whipV: 0, landed: false, warm: WARM_FRAMES })
  const hit = useMemo(() => new Float32Array(N), [])
  const sp = useMemo(() => new Float32Array(N), [])
  const dropped = useMemo(() => new Uint8Array(N), [])
  const awake = useMemo(() => new Float32Array(N), [])
  const feat = useMemo(() => new Float32Array(N), [])
  const tmpC = useMemo(() => new THREE.Color(), [])

  const geos = useMemo(() => [stoneGeometry(11, tier), stoneGeometry(29, tier), stoneGeometry(47, tier)], [tier])
  const runeGeo = useMemo(() => new THREE.PlaneGeometry(0.3, 0.45), [])
  const helix = useRef()
  const helixGeo = useMemo(() => helixGeometry(N, tier), [tier])
  const helixMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: helixVert,
        fragmentShader: helixFrag,
        uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uFlash: { value: 0 }, uColor: { value: new THREE.Color('#8fd8ff') } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  const mats = useMemo(() => {
    const grain = stoneGrainTexture()
    return STONES.map(
      (s) =>
        new THREE.MeshStandardMaterial({
          color: s.ai ? '#4b463f' : '#394049',
          roughness: 0.9,
          metalness: 0.06,
          flatShading: true,
          roughnessMap: grain,
          bumpMap: grain,
          bumpScale: 1.2,
          emissive: s.ai ? '#ffb347' : '#5fb8ff',
          emissiveIntensity: 0,
        }),
    )
  }, [])
  const runeMaterials = useMemo(
    () =>
      STONES.map(
        (s) =>
          new THREE.MeshBasicMaterial({
            map: runeTexture(s.rune),
            color: s.ai ? GOLD : COOL,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
      ),
    [],
  )
  runeMats.current = runeMaterials

  // shuffled launch order (seeded) so the ring fills from every side at once
  const delays = useMemo(() => {
    const r = rng(2026)
    const order = STONES.map((_, i) => i)
    for (let i = order.length - 1; i > 0; i--) {
      const k = Math.floor(r() * (i + 1))
      ;[order[i], order[k]] = [order[k], order[i]]
    }
    const d = new Float32Array(N)
    order.forEach((idx, slot) => (d[idx] = slot * STAGGER))
    return d
  }, [])

  useEffect(
    () => () => {
      geos.forEach((g) => g.dispose())
      runeGeo.dispose()
      helixGeo.dispose()
      helixMat.dispose()
      mats.forEach((m) => m.dispose())
      runeMaterials.forEach((m) => m.dispose())
    },
    [geos, runeGeo, mats, runeMaterials, helixGeo, helixMat],
  )

  useImperativeHandle(
    ref,
    () => ({
      worldPos(i, target) {
        const s = stoneRefs.current[i]
        if (!s) return target.set(0, 0, 0)
        return s.localToWorld(target.set(0, 0.62, 0.16))
      },
      hit(i, power = 1) {
        if (i < 0 || i >= N) return
        hit[i] = Math.max(hit[i], power)
        awake[i] = 1
      },
      get group() {
        return group.current
      },
    }),
    [hit, awake],
  )

  useFrame((state, dt) => {
    const g = group.current
    if (!g) return
    const d = Math.min(dt, 0.1)
    const s = st.current
    const t = state.clock.elapsedTime
    if (s.clock < 0 && fx.ring > 0.3) s.clock = 0
    if (s.clock < 0) {
      // stones still wait at their mount position (y = -5 local, well under the opaque floor)
      g.visible = s.warm > 0
      if (helix.current) helix.current.visible = s.warm > 0 // compile the helix shader behind the transition
      if (s.warm > 0) s.warm--
      return
    }
    g.visible = fx.ring > 0.01
    if (!g.visible) return // fully sunk (concepts beat, hand-off): nothing to place or light
    s.clock += d
    const sink = (1 - fx.ring) * (RISE + 1.2)

    // turn the featured stone to the front
    const hov = storm.hover
    const want = hov >= 0 && hov < N ? hov : storm.feature >= 0 && storm.feature < N ? storm.feature : -1
    if (want >= 0) {
      s.rot += wrapAngle(-want * STEP - s.rot) * (1 - Math.pow(0.004, d))
      s.srot += wrapAngle(-want * SP_STEP - s.srot) * (1 - Math.pow(0.01, d))
    } else {
      s.rot += d * 0.07
      s.srot += d * 0.12
    }
    // scroll speed whips the spiral round (angular velocity follows scroll speed); once the page rests it unwinds
    // the short way back to the featured stone
    const spinWant = Math.max(-45, Math.min(45, scroll.velocity)) * 0.075
    s.whipV += (spinWant - s.whipV) * (1 - Math.pow(0.05, d))
    s.whip = wrapAngle(s.whip + s.whipV * d)
    s.whip *= Math.exp(-d * 1.1)
    const allLit = fx.allLit
    const spWant = fx.spiral
    const dropT = fx.dropT
    let spSum = 0
    for (let i = 0; i < N; i++) {
      const stone = stoneRefs.current[i]
      if (!stone) continue
      const k = Math.min(1, Math.max(0, (s.clock - delays[i]) / FLY))
      const e = backOut(k, 1.9)
      feat[i] += ((i === want ? 1 : 0) - feat[i]) * (1 - Math.pow(0.003, d))
      hit[i] *= Math.exp(-d * 3.2)
      if (allLit > 0) awake[i] = Math.max(awake[i], allLit)
      const f = feat[i]
      // levitation blend: stones lift one after another (higher stones later), fall all at once on the slam
      sp[i] += (spWant - sp[i]) * (1 - Math.pow(spWant > sp[i] ? 0.25 + i * 0.035 : 0.05, d)) * e
      if (dropT >= 0) {
        const fall = Math.max(0, dropT - delays[i] * 0.5)
        const lift = Math.max(0, 1 - fall * fall * 7)
        if (lift < sp[i]) sp[i] = lift
        if (lift <= 0 && !dropped[i]) {
          dropped[i] = 1
          hit[i] = Math.max(hit[i], 0.7)
        }
      } else dropped[i] = 0
      const v = sp[i]
      const vs = v * v * (3 - 2 * v)
      spSum += vs
      const a = i * STEP + s.rot
      const rr = radius + f * 0.25
      const bob = Math.sin(t * 1.3 + i * 1.9) * 0.02 * e
      // ring slot
      const rx = Math.sin(a) * rr
      const ry = -RISE * (1 - e) - sink + f * 0.16 + bob
      const rz = Math.cos(a) * rr
      // spiral slot
      const sa = i * SP_STEP + s.srot + s.whip
      const sr = SP_R0 + i * SP_DR + f * 0.3
      const sx = Math.sin(sa) * sr
      const sy = SP_Y0 + i * SP_DY + Math.sin(t * 0.9 + i * 1.3) * 0.09 + f * 0.12 - sink
      const sz = Math.cos(sa) * sr
      stone.position.set(rx + (sx - rx) * vs, ry + (sy - ry) * vs, rz + (sz - rz) * vs)
      const tumble = vs * (1 - f * 0.8)
      stone.rotation.set(
        -0.05 + (1 - e) * 0.5 * Math.sin(i * 2.3) + Math.sin(t * 0.6 + i) * 0.22 * tumble,
        a + wrapAngle(sa - a) * vs + (1 - e) * 1.2 * Math.cos(i),
        (1 - e) * 0.3 * Math.sin(i * 4.1) + Math.cos(t * 0.5 + i * 1.7) * 0.18 * tumble,
      )
      stone.scale.setScalar(Math.max(1e-4, (0.6 + 0.4 * Math.min(1, k * 2.5)) * (1 + 0.12 * f) * (1 - vs * 0.12)))

      const glow = 0.22 + awake[i] * 0.55 + f * 0.6 + hit[i] * 3.2
      const rm = runeMats.current[i]
      if (rm) rm.color.copy(STONES[i].ai ? GOLD : COOL).multiplyScalar(glow * (0.8 + 0.2 * Math.sin(t * 3 + i)))
      mats[i].emissiveIntensity = hit[i] * 0.32 + f * 0.05 + fx.flash * 0.05
      const tx = textRefs.current[i]
      if (tx && tx.material) {
        tmpC.copy(STONES[i].ai ? NAME_GOLD : NAME_COOL).lerp(WHITE, Math.min(1, f * 0.6 + hit[i] * 0.6))
        tx.color = tmpC.getHex()
        tx.fillOpacity = 0.55 + 0.45 * Math.min(1, awake[i] + f)
      }
    }
    const hx = helix.current
    if (hx) {
      const amt = spSum / N
      hx.visible = amt > 0.02
      hx.rotation.y = s.srot + s.whip
      hx.position.y = -sink
      helixMat.uniforms.uTime.value = t
      helixMat.uniforms.uAmt.value = amt * amt
      helixMat.uniforms.uFlash.value = fx.flash
    }
  })

  return (
    <group ref={group} visible={false}>
      <group ref={helix} visible={false}>
        <mesh geometry={helixGeo} material={helixMat} renderOrder={3} frustumCulled={false} />
      </group>
      {STONES.map((s, i) => (
        <group
          key={s.name}
          ref={(el) => {
            stoneRefs.current[i] = el
          }}
          position={[0, -5, 0]}
        >
          <mesh geometry={geos[i % 3]} material={mats[i]} castShadow />
          <mesh geometry={runeGeo} material={runeMaterials[i]} position={[0, 0.64, 0.148]} renderOrder={4} />
          <Text
            ref={(el) => {
              textRefs.current[i] = el
            }}
            font={FONT}
            fontSize={s.name.length > 16 ? 0.052 : 0.064}
            maxWidth={0.52}
            lineHeight={1.05}
            letterSpacing={0.03}
            textAlign="center"
            anchorX="center"
            anchorY="top"
            position={[0, 0.34, 0.15]}
            color={s.ai ? '#f2cf86' : '#c9d6e6'}
            material-side={THREE.FrontSide}
            material-toneMapped={false}
          >
            {s.name.toUpperCase()}
          </Text>
        </group>
      ))}
    </group>
  )
})

export default Runestones
