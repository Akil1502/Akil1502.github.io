import { useMemo } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useDispose } from './useDispose'
import { beamFx, beamBendGLSL } from './beamFx'

// HANGAR WALL — a far wall of hexagonal armour panels behind the suit, almost black: only the stretch near the armour
// catches a little gold light, a few panels glow, and impact flashes flood it for an instant. The repulsor beam lights
// it cyan where it passes and BENDS it (beamFx: the panel grid is shoved away from the beam and a distortion ring runs
// outward), which is what sells the beam's energy. Additive, one draw, a handful of ALU ops per pixel.
const vert = /* glsl */ `
varying vec3 vW;
varying vec4 vClip;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
  vClip = gl_Position;
}`
const frag = /* glsl */ `
uniform float uTime; uniform float uLevel; uniform float uFlash; uniform float uHalfH; uniform vec2 uFocus; uniform float uScan;
varying vec3 vW;
varying vec4 vClip;
${beamBendGLSL}
float hash2(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void main() {
  vec2 ndc = vClip.xy / vClip.w;
  vec3 bb = beamBend(vec2(ndc.x * uAspect, ndc.y));
  vec2 P = vW.xy + bb.xy * uHalfH;
  // hex panels (cell 1.9 world units)
  vec2 h = P / 1.9;
  const vec2 R = vec2(1.0, 1.7320508);
  vec2 a = mod(h, R) - R * 0.5;
  vec2 b = mod(h - R * 0.5, R) - R * 0.5;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  // cell id, snapped to the half-cell lattice: h - gv only equals it up to float error, and the sin hash below turns
  // that error into per-pixel noise (speckled bands in the panels the beam lights)
  vec2 id = floor((h - gv) / (R * 0.5) + 0.5);
  vec2 ag = abs(gv);
  float hd = max(dot(ag, normalize(R)), ag.x);
  float edge = 0.5 - hd;
  float aa = fwidth(h.x) * 1.4;
  float line = 1.0 - smoothstep(0.012, 0.012 + aa, edge);
  float rnd = hash2(id);
  float panel = step(0.92, rnd) * (0.5 + 0.5 * sin(uTime * (0.4 + rnd) + rnd * 40.0)) * smoothstep(0.0, 0.2, edge);
  // light pools: round the armour, and a slow horizontal work-light sweep while the suit is being built
  // (sized by the visible height, so a portrait screen does not sit inside the pool)
  vec2 fd = (vW.xy - uFocus) / (vec2(0.85, 0.62) * uHalfH);
  float pool = exp(-dot(fd, fd) * 2.2);
  float scan = uScan * exp(-pow((vW.y - (mod(uTime * 2.2, 16.0) - 8.0)) * 0.9, 2.0));
  vec3 gold = vec3(0.96, 0.66, 0.24);
  vec3 cyan = vec3(0.35, 0.86, 1.0);
  vec3 col = gold * (line * (0.003 + pool * 0.042) + panel * pool * 0.025) * uLevel;
  col += vec3(1.0, 0.86, 0.6) * (line * 0.2 + 0.012) * uFlash * (0.2 + pool);
  col += gold * line * scan * pool * 0.12;
  col += cyan * bb.z * (line * 0.9 + panel * 0.35 + 0.04);
  gl_FragColor = vec4(col, 1.0);
}`

export default function Backdrop({ dir, z = -11 }) {
  const { camera } = useThree()
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: {
          uTime: { value: 0 },
          uLevel: { value: 1 },
          uFlash: { value: 0 },
          uHalfH: { value: 8 },
          uFocus: { value: new THREE.Vector2(2, 0) },
          uScan: { value: 0 },
          ...beamFx,
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  const geo = useMemo(() => new THREE.PlaneGeometry(72, 44), [])
  useDispose([mat, geo], [mat, geo])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const u = mat.uniforms
    u.uTime.value = state.clock.elapsedTime
    u.uHalfH.value = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.position.z - z)
    const f = dir.wallFlash || 0
    u.uFlash.value = f
    dir.wallFlash = Math.max(0, f - dt * 2.4)
    u.uLevel.value = dir.wallLevel ?? 1
    u.uScan.value += ((dir.asm > 0.001 && dir.asm < 1 ? 1 : 0) - u.uScan.value) * (1 - Math.pow(0.05, dt))
    // the armour's position seen through onto the wall (so the light pool sits right behind it)
    if (dir.focus) {
      const cz = camera.position.z
      const k = (cz - z) / Math.max(0.5, cz - dir.focus.z)
      u.uFocus.value.set(camera.position.x + (dir.focus.x - camera.position.x) * k, camera.position.y + (dir.focus.y - camera.position.y) * k)
    }
  })

  return <mesh geometry={geo} material={mat} position={[0, 0, z]} renderOrder={-1} frustumCulled={false} />
}
