import { useMemo, useRef, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useDispose } from './useDispose'
import { beamFx } from './beamFx'

// REPULSOR UNIBEAM — fired from the chest reactor on click (and once by itself when the charge cycle tops out).
// A camera-facing ribbon from the muzzle to a far point: white-hot core, cyan sheath, two helical strands and pressure
// pulses racing outward; the head shoots out in ~0.1 s, holds, then the beam thins and dies. A star-flare muzzle flash
// sits on the reactor. While it lives it writes its on-screen footprint into beamFx, which bends the hangar wall and
// the smoke around it. World space (the mesh sits at the scene root).
const SHOOT = 0.1
const HOLD = 0.2
const DIE = 0.5
const LIFE = SHOOT + HOLD + DIE

const ribbonVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const ribbonFrag = /* glsl */ `
uniform float uTime; uniform float uHead; uniform float uDie; uniform float uPower;
varying vec2 vUv;
void main() {
  float x = vUv.x;
  if (x > uHead) discard;
  float y = vUv.y * 2.0 - 1.0;
  float w = max(0.06, 1.0 - uDie * 0.9);
  float yy = y / w;
  float core = exp(-yy * yy * 70.0);
  float sheath = exp(-yy * yy * 5.0);
  float pulse = 0.6 + 0.4 * sin(x * 160.0 - uTime * 80.0);
  float ph = x * 70.0 - uTime * 45.0;
  float s1 = exp(-pow((yy - 0.5 * sin(ph)) * 8.0, 2.0));
  float s2 = exp(-pow((yy + 0.5 * sin(ph + 1.7)) * 8.0, 2.0));
  float head = exp(-pow((x - uHead) * 40.0, 2.0)) * (1.0 - step(0.999, uHead));
  float root = smoothstep(0.0, 0.015, x);
  vec3 cyan = vec3(0.35, 0.86, 1.0);
  vec3 col = vec3(1.0) * core * 3.0 + cyan * (sheath * pulse * 0.85 + (s1 + s2) * 0.6 * sheath) + vec3(0.85, 0.97, 1.0) * head * 2.2 * sheath;
  gl_FragColor = vec4(col * root * (1.0 - uDie) * uPower, 1.0);
}`
const flashFrag = /* glsl */ `
uniform float uK; uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * vec2(3.0, 1.0); // the quad is 3:1 (room for the streak)
  float d = length(p) * 2.0;
  float a = atan(p.y, p.x);
  float rays = pow(abs(cos(a * 3.0 + uTime * 0.6)), 40.0) + pow(abs(cos(a * 3.0 + 0.52 - uTime * 0.4)), 60.0) * 0.6;
  // + an anamorphic streak (a lens artefact: a thin horizontal line through the source)
  float streak = exp(-abs(p.y) * 160.0) * exp(-abs(p.x) * 2.2) * 1.6 * smoothstep(1.5, 1.1, abs(p.x));
  float g = exp(-d * d * 7.0) * 1.4 + rays * exp(-d * 2.2) * 1.3 + exp(-d * d * 90.0) * 3.0 + streak;
  vec3 col = mix(vec3(0.4, 0.88, 1.0), vec3(1.0), exp(-d * d * 30.0));
  gl_FragColor = vec4(col * g * uK, 1.0);
}`

const _x = new THREE.Vector3()
const _y = new THREE.Vector3()
const _z = new THREE.Vector3()
const _mid = new THREE.Vector3()
const _hd = new THREE.Vector3()
const _p = new THREE.Vector3()

const Unibeam = forwardRef(function Unibeam({ reduced = false }, ref) {
  const { size } = useThree()
  const ribbon = useMemo(() => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0),
      new THREE.ShaderMaterial({
        vertexShader: ribbonVert,
        fragmentShader: ribbonFrag,
        uniforms: { uTime: { value: 0 }, uHead: { value: 0 }, uDie: { value: 0 }, uPower: { value: 1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    )
    m.matrixAutoUpdate = false
    m.frustumCulled = false
    m.visible = false
    m.renderOrder = 7
    return m
  }, [])
  const flash = useMemo(() => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 1),
      new THREE.ShaderMaterial({
        vertexShader: ribbonVert,
        fragmentShader: flashFrag,
        uniforms: { uK: { value: 0 }, uTime: { value: 0 } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    )
    m.frustumCulled = false
    m.visible = false
    m.renderOrder = 8
    return m
  }, [])
  useDispose([ribbon.geometry, ribbon.material, flash.geometry, flash.material], [ribbon, flash])

  const st = useRef({ t: LIFE, a: new THREE.Vector3(), b: new THREE.Vector3(), power: 1, width: 0.42, flashK: 0, flashS: 2.6, wave: 0 })

  useImperativeHandle(
    ref,
    () => ({
      // a, b: world-space muzzle and far end
      fire(a, b, { power = 1, width = 0.42 } = {}) {
        const s = st.current
        s.t = 0
        s.a.copy(a)
        s.b.copy(b)
        s.power = power
        s.width = width
        s.flashK = 1
        s.flashS = 2.1 * Math.min(power, 1.15)
        s.wave = reduced ? 0 : 1
      },
      // point-blank: no beam, just the muzzle flash at full size (the shot comes straight at the viewer)
      flare(a, k = 1) {
        const s = st.current
        s.a.copy(a)
        s.flashK = 1.4 * k
        s.flashS = 6.5 * k
      },
      // the live beam (for lights and physics): returns head fraction 0..1 and intensity, or null
      state() {
        const s = st.current
        if (s.t >= LIFE) return null
        return s
      },
    }),
    [reduced],
  )

  useFrame((state, delta) => {
    const s = st.current
    const dt = Math.min(delta, 0.1)
    const t = state.clock.elapsedTime
    const cam = state.camera
    beamFx.uAspect.value = size.width / Math.max(1, size.height)
    // muzzle flash (also used by the point-blank flare)
    s.flashK = Math.max(0, s.flashK - dt * 3.2)
    flash.visible = s.flashK > 0.01
    if (flash.visible) {
      flash.position.copy(s.a)
      flash.quaternion.copy(cam.quaternion)
      flash.scale.setScalar(s.flashS * (0.7 + 0.3 * s.flashK))
      flash.material.uniforms.uK.value = s.flashK * s.flashK
      flash.material.uniforms.uTime.value = t
    }
    if (s.t >= LIFE) {
      ribbon.visible = false
      beamFx.uBeamK.value = Math.max(0, beamFx.uBeamK.value - dt * 3)
      s.wave = Math.max(0, s.wave - dt * 1.2)
      beamFx.uBeamWave.value = s.wave
      beamFx.uBeamAge.value += dt
      return
    }
    s.t += dt
    if (import.meta.env.DEV && window.__homeBeamHold && s.t > SHOOT + 0.05) s.t = SHOOT + 0.05
    const head = Math.min(1, s.t / SHOOT)
    const die = Math.max(0, (s.t - SHOOT - HOLD) / DIE)
    const u = ribbon.material.uniforms
    u.uTime.value = t
    u.uHead.value = head
    u.uDie.value = Math.min(1, die)
    u.uPower.value = s.power
    // camera-facing ribbon round the beam axis
    _x.subVectors(s.b, s.a)
    const len = _x.length()
    _x.divideScalar(len || 1)
    _mid.addVectors(s.a, s.b).multiplyScalar(0.5)
    _z.subVectors(cam.position, _mid).normalize()
    _y.crossVectors(_z, _x).normalize()
    _z.crossVectors(_x, _y)
    ribbon.matrix.makeBasis(_x, _y, _z)
    ribbon.matrix.scale(_p.set(len, s.width * (1 + (1 - head) * 0.6), 1))
    ribbon.matrix.setPosition(s.a)
    ribbon.matrixWorldNeedsUpdate = true
    ribbon.visible = true
    // on-screen footprint for the background bend: muzzle → current head
    const asp = beamFx.uAspect.value
    _p.copy(s.a).project(cam)
    beamFx.uBeamA.value.set(_p.x * asp, _p.y)
    _hd.copy(s.a).lerp(s.b, head)
    _p.copy(_hd).project(cam)
    beamFx.uBeamB.value.set(_p.x * asp, _p.y)
    beamFx.uBeamK.value = s.power * (1 - Math.min(1, die)) * (reduced ? 0.5 : 1)
    s.wave = Math.max(0, s.wave - dt * 0.9)
    beamFx.uBeamWave.value = s.wave * s.power
    beamFx.uBeamAge.value = s.t
  })

  return (
    <>
      <primitive object={ribbon} />
      <primitive object={flash} />
    </>
  )
})

export default Unibeam
export const BEAM_LIFE = LIFE
