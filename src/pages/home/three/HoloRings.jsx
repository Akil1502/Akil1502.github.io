import { useEffect, useMemo, useRef, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { scroll } from '../../../three/scrollStore'
import { armorUniforms } from './armor'
import { useDispose } from './useDispose'

// 3D HUD RINGS that wrap round the armour (not flat overlays): they sit in the armour's space, are depth-tested
// against it (the chest hides their far side) and their back faces read dimmer, so they are clearly *around* it.
//  · BAND   a holographic cylinder band (rails, tick scale, data blocks, a wrapped HUD caption, a sweeping head).
//           SUIT-UP GANTRY: it rides up the body to each plate as it locks (the weld beams start on it); in the
//           diagnostic it rides the scan line; at rest it circles the reactor.
//  · GYRO   a vertical tick ring turning about the body axis (gimbal), strong while the suit is being built.
//  · ORBIT  a thin tilted orbit with three satellites.
// The whole rig hangs on a spring: it leans after the cursor, spins faster with scroll speed and jolts on impacts.
const vert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const frag = (annulus) => /* glsl */ `
uniform float uTime; uniform float uOpacity; uniform vec3 uColor; uniform vec3 uColor2; uniform float uHead;
uniform float uFlash; uniform sampler2D uText; uniform float uHasText; uniform float uInner; uniform float uTicks;
varying vec2 vUv;
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float band(float v, float c, float w) { float aa = fwidth(v) * 1.5; return 1.0 - smoothstep(w, w + aa, abs(v - c)); }
float stripe(float x, float w) { float d = abs(fract(x + 0.5) - 0.5); float aa = fwidth(x) * 1.2; return 1.0 - smoothstep(w, w + aa, d); }
void main() {
  ${
    annulus
      ? `vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float u = atan(p.y, p.x) / 6.2831853 + 0.5;
  float v = (r - uInner) / (1.0 - uInner);`
      : `float u = vUv.x;
  float v = vUv.y;`
  }
  float rails = band(v, 0.07, 0.035) + band(v, 0.93, 0.035) * 0.8;
  float minor = stripe(u * uTicks, 0.06) * step(0.12, v) * step(v, 0.3);
  float major = stripe(u * uTicks * 0.1, 0.012) * step(0.12, v) * step(v, 0.46);
  float cell = floor(u * 72.0);
  float on = step(0.42, hash1(cell + floor(uTime * 0.7 + hash1(cell) * 3.0) * 17.0));
  float fb = fract(u * 72.0);
  float blocks = on * step(0.12, fb) * step(fb, 0.88) * step(0.56, v) * step(v, 0.8);
  float ty = (v - 0.5) / 0.36;
  float txt = texture2D(uText, vec2(fract(u * 2.0), clamp(ty, 0.0, 1.0))).a * step(0.0, ty) * step(ty, 1.0) * uHasText;
  blocks *= 1.0 - uHasText;
  float dh = fract(u - uHead + 0.5) - 0.5;
  float sweep = dh < 0.0 ? exp(dh * 18.0) * 0.8 : exp(-dh * dh * 6000.0);
  sweep *= step(0.04, v) * step(v, 0.96);
  float face = gl_FrontFacing ? 1.0 : 0.38;
  float a = (rails * 0.9 + minor * 0.55 + major * 0.9 + blocks * 0.22 + txt * 0.9) * face;
  a += sweep * 0.55 * face + uFlash * (rails + major) * 0.8;
  vec3 col = mix(uColor, uColor2, clamp(sweep + uFlash * 0.5, 0.0, 1.0));
  gl_FragColor = vec4(col * a * uOpacity * 1.7, 1.0);
}`

const CAPTION = 'MK 85 // SUIT-UP GANTRY // PLATE LOCK SEQUENCE // ARC REACTOR 92.5% // REPULSOR ARMED // TELEMETRY LIVE //  '

function makeMat({ annulus = false, color, color2, inner = 0.9, ticks = 180, text = null }) {
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag(annulus),
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uColor2: { value: new THREE.Color(color2) },
      uHead: { value: 0 },
      uFlash: { value: 0 },
      uText: { value: text },
      uHasText: { value: 0 },
      uInner: { value: inner },
      uTicks: { value: ticks },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  })
}

const BAND_R = 1.34
const GYRO_R = 1.62
const ORBIT_R = 1.86
const sat = new THREE.Object3D()
const _w = new THREE.Vector3()

const HoloRings = forwardRef(function HoloRings({ dir, reduced = false, tier = 'high' }, ref) {
  const seg = tier === 'low' ? 96 : 160
  const geo = useMemo(
    () => ({
      band: new THREE.CylinderGeometry(BAND_R, BAND_R, 0.16, seg, 1, true),
      gyro: new THREE.RingGeometry(GYRO_R * 0.93, GYRO_R, seg, 1),
      orbit: new THREE.RingGeometry(ORBIT_R * 0.985, ORBIT_R, seg, 1),
      sat: new THREE.OctahedronGeometry(0.045, 0),
    }),
    [seg],
  )
  const tex = useMemo(() => {
    if (typeof document === 'undefined') return null
    const c = document.createElement('canvas')
    c.width = 2048
    c.height = 64
    const t = new THREE.CanvasTexture(c)
    t.wrapS = THREE.RepeatWrapping
    t.anisotropy = 4
    return t
  }, [])
  const mats = useMemo(
    () => ({
      band: makeMat({ color: '#f5c04a', color2: '#ffffff', text: tex, ticks: 240 }),
      gyro: makeMat({ annulus: true, color: '#7fe9ff', color2: '#ffffff', inner: 0.93, ticks: 120 }),
      orbit: makeMat({ annulus: true, color: '#f5c04a', color2: '#7fe9ff', inner: 0.985, ticks: 90 }),
      sat: new THREE.MeshBasicMaterial({ color: new THREE.Color('#bff7ff').multiplyScalar(2.2), transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
    }),
    [tex],
  )
  useDispose([geo, mats, tex], [geo, mats, tex])

  // the wrapped caption is drawn once the HUD font is in (falls back to the browser monospace)
  useEffect(() => {
    if (!tex) return
    let alive = true
    const draw = () => {
      if (!alive) return
      const c = tex.image
      const g = c.getContext('2d')
      g.clearRect(0, 0, c.width, c.height)
      g.font = '38px "Share Tech Mono", "JetBrains Mono", monospace'
      g.textBaseline = 'middle'
      g.fillStyle = '#fff'
      const w = g.measureText(CAPTION).width || 1
      for (let x = 8; x < c.width; x += w) g.fillText(CAPTION, x, c.height / 2 + 2)
      tex.needsUpdate = true
      mats.band.uniforms.uHasText.value = 1
    }
    const f = document.fonts
    if (f?.load) f.load('38px "Share Tech Mono"').then(draw, draw)
    else draw()
    return () => {
      alive = false
    }
  }, [tex, mats])

  const rig = useRef()
  const band = useRef()
  const gyro = useRef()
  const orbitG = useRef()
  const sats = useRef()
  const st = useRef({ rx: 0.3, rz: 0, vx: 0, vz: 0, y: 0.3, spin: 0, flash: 0, lvl: 0, gantry: 0, lockY: 0.3, lockT: -9 })

  useImperativeHandle(
    ref,
    () => ({
      // a plate locked at armour-space height y: the band snaps there and flashes; the rig jolts
      lock(y, big = 0) {
        const s = st.current
        s.lockY = y
        s.flash = Math.min(1.5, s.flash + 0.6 + big * 2)
        if (!reduced) {
          s.vx += (Math.random() - 0.5) * (0.8 + big * 6)
          s.vz += (Math.random() - 0.5) * (0.8 + big * 6)
        }
      },
      kick(k = 1) {
        const s = st.current
        s.flash = Math.min(1.5, s.flash + k)
        if (!reduced) {
          s.vx += (Math.random() - 0.5) * 5 * k
          s.vz += (Math.random() - 0.5) * 5 * k
        }
      },
      // world point on the band nearest to a world point (weld beam origin)
      bandPoint(target, out) {
        if (!band.current) return out.copy(target)
        band.current.updateWorldMatrix(true, false)
        _w.copy(target)
        band.current.worldToLocal(_w)
        const a = Math.atan2(_w.z, _w.x)
        out.set(Math.cos(a) * BAND_R, 0, Math.sin(a) * BAND_R)
        return band.current.localToWorld(out)
      },
    }),
    [reduced],
  )

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const t = state.clock.elapsedTime
    const s = st.current
    const asm = dir.asm ?? 1.4
    const building = asm > 0.001 && asm < 1 ? 1 : 0
    s.gantry += (building - s.gantry) * (1 - Math.pow(0.02, dt))
    const ex = dir.explode || 0
    const present = Math.min(1, dir.armorPresence ?? 1) * (dir.lightScale ?? 1)
    const lvl = present * (0.5 + s.gantry * 0.5 + ex * 0.25)
    s.lvl += (lvl - s.lvl) * (1 - Math.pow(0.05, dt))
    // eased in, but never brighter than the armour is present: a scroll-scrubbed exit takes the rig with it at once
    // (no ghost rings hanging where the suit was, whatever the frame rate)
    s.lvl = Math.min(s.lvl, present)
    s.flash = Math.max(0, s.flash - dt * 2.6)
    if (rig.current) rig.current.visible = s.lvl > 0.01

    // spring lean after the cursor (+ impact jolts)
    const tx = 0.32 + scroll.mouse.y * 0.2
    const tz = -scroll.mouse.x * 0.16
    if (reduced) {
      s.rx = tx
      s.rz = tz
    } else {
      s.vx += ((tx - s.rx) * 26 - s.vx * 5.5) * dt
      s.vz += ((tz - s.rz) * 26 - s.vz * 5.5) * dt
      s.rx += s.vx * dt
      s.rz += s.vz * dt
    }
    if (rig.current) rig.current.rotation.set(s.rx, 0, s.rz)

    // band height: gantry → the plate being locked; diagnostic → the scan line; rest → reactor height
    const restY = 0.3 + Math.sin(t * 0.6) * 0.05
    let ty = restY
    if (s.gantry > 0.02) ty = s.lockY
    if (ex > 0.02) ty = armorUniforms.uScanY.value * 0.92
    s.y += (ty - s.y) * (1 - Math.pow(reduced ? 0.2 : 0.004, dt))
    const vel = Math.abs(scroll.velocity || 0)
    s.spin += dt * (reduced ? 0.06 : 0.3 + Math.min(vel, 120) * 0.02 + s.gantry * 1.4)
    if (band.current) {
      band.current.position.y = s.y
      band.current.rotation.y = s.spin
      band.current.scale.setScalar(1 + s.flash * 0.035)
    }
    const mb = mats.band.uniforms
    mb.uTime.value = t
    mb.uOpacity.value = s.lvl * 0.8
    mb.uHead.value = (t * 0.22) % 1
    mb.uFlash.value = s.flash
    if (gyro.current) gyro.current.rotation.y = reduced ? 0.6 : t * 0.35 + s.spin * 0.25
    const mg = mats.gyro.uniforms
    mg.uTime.value = t
    mg.uOpacity.value = s.lvl * (0.18 + s.gantry * 0.55 + ex * 0.35)
    mg.uHead.value = (t * 0.3) % 1
    mg.uFlash.value = s.flash * 0.6
    if (orbitG.current) orbitG.current.rotation.z = reduced ? 0 : -t * 0.12 - s.spin * 0.1
    const mo = mats.orbit.uniforms
    mo.uTime.value = t
    mo.uOpacity.value = s.lvl * 0.55
    mo.uHead.value = (-t * 0.12) % 1
    mo.uFlash.value = s.flash * 0.4
    mats.sat.opacity = s.lvl
    if (sats.current) {
      for (let i = 0; i < 3; i++) {
        const a = t * (0.5 + i * 0.13) + (i * Math.PI * 2) / 3
        sat.position.set(Math.cos(a) * ORBIT_R, Math.sin(a) * ORBIT_R, 0)
        sat.rotation.set(t * 2 + i, t * 1.3, 0)
        sat.updateMatrix()
        sats.current.setMatrixAt(i, sat.matrix)
      }
      sats.current.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group ref={rig} position={[0, 0, -0.57]} visible={false}>
      <mesh ref={band} geometry={geo.band} material={mats.band} renderOrder={3} />
      <mesh ref={gyro} geometry={geo.gyro} material={mats.gyro} position={[0, 0.05, 0]} renderOrder={3}>
        {/* vertical ring: the annulus stands in the YZ plane and turns about the body axis */}
      </mesh>
      <group rotation={[1.22, 0.28, 0.38]}>
        <group ref={orbitG}>
          <mesh geometry={geo.orbit} material={mats.orbit} renderOrder={3} />
          <instancedMesh ref={sats} args={[geo.sat, mats.sat, 3]} frustumCulled={false} renderOrder={4} />
        </group>
      </group>
    </group>
  )
})

export default HoloRings
