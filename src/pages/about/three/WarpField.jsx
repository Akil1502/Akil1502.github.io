import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { warp } from './warpState'

/* ------------------------------------------------------------------------------------------------
 * WARP FIELD — a tunnel of star streaks around the camera axis.
 * At rest: faint specks drifting slowly toward the viewer (dust in a dark hangar).
 * Fast scroll: the specks stretch into long red / white / blue streaks rushing past the lens — the
 * page jumps to warp speed. Scrolling up runs the tunnel backwards. The vanishing point leans toward
 * the cursor (far streaks bend more than near ones), so the visitor steers the jump.
 * Everything moves in the vertex shader: the CPU only advances one "travel" uniform. The rig owns the
 * warp amount (warpState) so the shield, stars and DOM overlay all agree.
 * ---------------------------------------------------------------------------------------------- */

const DEPTH = 54
const NEAR = 10.5 // wrap just behind the camera (z = 10)

const vert = /* glsl */ `
  attribute vec4 aStar;   // x, y (tunnel cross-section), z0, seed
  uniform float uTravel;
  uniform float uLen;
  uniform float uDir;
  uniform float uWarp;
  uniform vec2 uBend;
  varying float vAlong;
  varying float vAcross;
  varying float vFade;
  varying float vSeed;
  void main() {
    float seed = aStar.w;
    float z = mod(aStar.z + uTravel * (0.75 + 0.5 * seed), ${DEPTH.toFixed(1)}) - ${(DEPTH - NEAR).toFixed(1)};
    float len = 0.05 + uLen * (0.6 + 0.8 * seed);
    // position.y: 0 at the head .. 1 at the tail; the tail trails behind the direction of travel
    float zz = z - position.y * len * uDir;
    vec2 xy = aStar.xy;
    float far = clamp((10.0 - zz) / ${DEPTH.toFixed(1)}, 0.0, 1.0);
    xy += uBend * far * far * 7.0;
    vec2 radial = normalize(aStar.xy + 1e-4);
    vec2 tang = vec2(-radial.y, radial.x);
    float w = (0.016 + 0.014 * seed) * (1.0 + uWarp * 0.6);
    vec3 p = vec3(xy + tang * position.x * w, zz);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vAlong = position.y;
    vAcross = position.x * 2.0;
    vSeed = seed;
    vFade = smoothstep(-${(DEPTH - NEAR).toFixed(1)}, -30.0, z) * smoothstep(${NEAR.toFixed(1)}, 8.0, z);
  }
`
const frag = /* glsl */ `
  uniform float uWarp;
  uniform float uAlpha;
  varying float vAlong;
  varying float vAcross;
  varying float vFade;
  varying float vSeed;
  void main() {
    vec3 col = vSeed < 0.7 ? vec3(0.92, 0.95, 1.0) : (vSeed < 0.85 ? vec3(1.0, 0.22, 0.3) : vec3(0.32, 0.55, 1.0));
    float across = 1.0 - vAcross * vAcross;
    float along = mix(1.0, pow(1.0 - vAlong, 1.6), smoothstep(0.02, 0.2, uWarp));
    float a = vFade * across * along * (0.14 + 0.5 * uWarp) * uAlpha * (0.5 + 0.5 * fract(vSeed * 13.7));
    gl_FragColor = vec4(col * (0.75 + 0.95 * uWarp), a);
    #include <colorspace_fragment>
  }
`

export default function WarpField({ tier = 'high', reduced = false }) {
  const count = tier === 'high' ? 820 : tier === 'medium' ? 480 : 220
  const geo = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry()
    // a quad: x across (-0.5..0.5), y along (0 head .. 1 tail)
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3))
    g.setIndex([0, 2, 1, 1, 2, 3])
    const a = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      // annulus around the camera axis (nothing dead centre, where the content reads)
      const ang = Math.random() * Math.PI * 2
      const r = 1.1 + Math.pow(Math.random(), 0.7) * 10
      a[i * 4] = Math.cos(ang) * r * 1.35
      a[i * 4 + 1] = Math.sin(ang) * r
      a[i * 4 + 2] = Math.random() * DEPTH
      a[i * 4 + 3] = Math.random()
    }
    g.setAttribute('aStar', new THREE.InstancedBufferAttribute(a, 4))
    g.instanceCount = count
    return g
  }, [count])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTravel: { value: 0 },
          uLen: { value: 0 },
          uDir: { value: 1 },
          uWarp: { value: 0 },
          uAlpha: { value: tier === 'low' ? 0.8 : 1 },
          uBend: { value: new THREE.Vector2() },
        },
      }),
    [tier],
  )
  useEffect(
    () => () => {
      geo.dispose()
      mat.dispose()
    },
    [geo, mat],
  )
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const u = mat.uniforms
    const w = reduced ? 0 : warp.k
    u.uTravel.value += dt * ((reduced ? 0.12 : 0.55) + w * 62) * warp.dir
    // keep the float precise over a long visit (one invisible pop every few hours of scrolling)
    if (Math.abs(u.uTravel.value) > 4e4) u.uTravel.value = 0
    u.uLen.value = w * w * 7.5
    u.uDir.value = warp.dir
    u.uWarp.value = w
    u.uBend.value.set(warp.mx * 0.9, warp.my * 0.6)
  })
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={-1} />
}
