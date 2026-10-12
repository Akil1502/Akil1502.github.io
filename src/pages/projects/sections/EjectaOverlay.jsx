import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { addAfterEffect } from '@react-three/fiber'
import { ej, makeRockGeometry, makeRockMaterial, makeRockMatrices, makeDustGeometry, makeDustMaterial, ROCKS } from '../three/ejectaSim'
import { COL, CX, CZ, GROUND_Y } from '../three/gammaConst'

// The NEAR half of the EJECTA: a transparent WebGL layer ABOVE the DOM text. It mirrors the persistent canvas camera
// every frame and draws only what has crossed the plane of the text (rock chunks bursting past the lens, the dust
// they drag, the wall of dust a big SMASH throws at the camera), plus two screen effects:
//   · a gamma light flood washing over the page from the impact point (additive: it never darkens the text)
//   · a lens strike: a chunk aimed at the camera hits the glass and leaves a crack that flares and fades
// It renders only while something is in front of the text (ej.near > 0), right after the persistent canvas has
// rendered the same step (addAfterEffect), and is hidden (visibility) otherwise, so the page pays nothing at rest.
// The host is a fixed layer inside the page (so it stacks above the content but under
// the HUD, nav, cursor and transitions); the canvas is created in the effect so every mount gets a fresh context.

const fxVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`
const fxFrag = /* glsl */ `
  uniform vec2 uRes;
  uniform vec2 uFlashPos;
  uniform float uFlashAge;
  uniform float uFlashPow;
  uniform vec2 uLensPos;
  uniform float uLensAge;
  uniform float uSeed;
  uniform vec3 uGreen;
  varying vec2 vUv;
  float h11(float n) { return fract(sin(n * 127.1 + uSeed * 13.7) * 43758.5453); }
  void main() {
    vec2 ndc = vUv * 2.0 - 1.0;
    float asp = uRes.x / uRes.y;
    vec3 col = vec3(0.0);
    float alpha = 0.0;
    // gamma light flood from the impact point
    if (uFlashAge >= 0.0 && uFlashAge < 0.7) {
      vec2 d = (ndc - uFlashPos) * vec2(asp, 1.0);
      float g = exp(-dot(d, d) * 0.9) * uFlashPow * exp(-uFlashAge * 5.5) * smoothstep(0.0, 0.03, uFlashAge);
      col += uGreen * g * 0.32;
    }
    // lens strike: radial fractures + broken concentric arcs around the hit, a white-hot flare that cools to green
    if (uLensAge >= 0.0 && uLensAge < 1.6) {
      vec2 p = (ndc - uLensPos) * vec2(asp, 1.0) * 0.5;
      float r = length(p);
      float a = atan(p.y, p.x);
      const float N = 13.0;
      float s = (a + 3.14159265) / 6.2831853 * N;
      float lines = 0.0;
      for (int k = -1; k <= 1; k++) {
        float sec = floor(s) + float(k);
        float sm = mod(sec + N, N);
        float ang = (sec + 0.5 + (h11(sm) - 0.5) * 0.7) / N * 6.2831853 - 3.14159265;
        ang += 0.03 * sin(r * 55.0 + sm * 4.0) + 0.015 * sin(r * 150.0 + sm);
        float dA = abs(atan(sin(a - ang), cos(a - ang)));
        float len = 0.1 + 0.32 * h11(sm + 3.0);
        float w = 0.0008 + 0.0014 * (1.0 - r / len);
        lines += smoothstep(w, 0.0, dA * r) * step(r, len) * (1.0 - 0.75 * r / len);
      }
      float rk = floor(r / 0.045 + 0.5);
      if (rk >= 1.0 && rk <= 4.0) {
        float sec = floor(s);
        float on = step(0.42, h11(sec + rk * 17.0));
        float rr = rk * 0.045 * (1.0 + 0.14 * (h11(sec * 3.0 + rk) - 0.5));
        lines += on * smoothstep(0.0011, 0.0, abs(r - rr)) * (0.75 - rk * 0.12);
      }
      lines = min(lines, 1.2);
      float env = smoothstep(0.0, 0.02, uLensAge) * (1.0 - smoothstep(0.4, 1.55, uLensAge));
      float flare = exp(-uLensAge * 7.0);
      // a pinpoint of impact (crushed glass), a brief small flare, hairline fractures that cool to gamma green
      float core = exp(-r * r * 4000.0) * (0.5 + 1.2 * flare) + exp(-r * r * 400.0) * flare * 0.35;
      vec3 hot = mix(uGreen * 0.9, vec3(0.92, 1.0, 0.9), 0.35 + 0.5 * flare);
      col += hot * (lines * (0.5 + 0.9 * flare) + core) * env;
      // the fractures catch a little opacity so they read on bright type too
      alpha += lines * env * 0.22;
    }
    // premultiplied: rgb > alpha adds light over the page instead of covering it
    gl_FragColor = vec4(col, min(alpha, 0.6));
  }
`

export default function EjectaOverlay({ tier }) {
  const host = useRef(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    const canvas = document.createElement('canvas')
    canvas.style.visibility = 'hidden'
    el.appendChild(canvas)
    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: tier !== 'low', powerPreference: 'high-performance', stencil: false })
    } catch {
      canvas.remove()
      return
    }
    renderer.setClearColor(0x000000, 0)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    const dprCap = tier === 'high' ? 1.5 : tier === 'medium' ? 1.25 : 1

    const scene = new THREE.Scene()
    const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 140)
    cam.matrixAutoUpdate = false
    cam.matrixWorldAutoUpdate = false
    // light that matches the crater below: bruised purple sky, gamma bounce from the ground, a warm key
    // (stronger than the scene's: up close the chunks must read as lit rock against the dark sky, not silhouettes)
    scene.add(new THREE.HemisphereLight('#b49cff', '#58e83a', 1.7))
    const key = new THREE.DirectionalLight('#fff1d6', 2.6)
    key.position.set(6, 8, 10)
    scene.add(key)
    const under = new THREE.DirectionalLight(COL.green, 1.8)
    under.position.set(0, -6, 4)
    scene.add(under)
    const glow = new THREE.PointLight(COL.green, 90, 34, 1.4)
    glow.position.set(CX, GROUND_Y + 1.4, CZ)
    scene.add(glow)

    const rockGeo = makeRockGeometry()
    const rockMat = makeRockMaterial(-1)
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, ROCKS)
    rocks.instanceMatrix = makeRockMatrices()
    rocks.frustumCulled = false
    scene.add(rocks)
    const dustGeo = makeDustGeometry()
    const dustMat = makeDustMaterial(-1)
    const dust = new THREE.Points(dustGeo, dustMat)
    dust.frustumCulled = false
    dust.renderOrder = 4
    scene.add(dust)
    const fxGeo = new THREE.BufferGeometry()
    fxGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const fxMat = new THREE.ShaderMaterial({
      vertexShader: fxVert,
      fragmentShader: fxFrag,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uFlashPos: { value: new THREE.Vector2() },
        uFlashAge: { value: -1 },
        uFlashPow: { value: 0 },
        uLensPos: { value: new THREE.Vector2() },
        uLensAge: { value: -1 },
        uSeed: { value: 0 },
        uGreen: { value: new THREE.Color(COL.green) },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: false,
    })
    const fx = new THREE.Mesh(fxGeo, fxMat)
    fx.frustumCulled = false
    fx.renderOrder = 10
    scene.add(fx)

    let w = 1
    let h = 1
    let pr = 1
    const resize = () => {
      w = Math.max(1, window.innerWidth)
      h = Math.max(1, window.innerHeight)
      pr = Math.min(window.devicePixelRatio || 1, dprCap)
      renderer.setPixelRatio(pr)
      renderer.setSize(w, h, false)
      fxMat.uniforms.uRes.value.set(w * pr, h * pr)
    }
    resize()
    window.addEventListener('resize', resize)

    // build the three programs now, not on the first smash (the driver links them while the page settles), then do
    // their first use (uniform / attribute lookups are synchronous GL queries) as soon as each one is linked
    let warmRaf = 0
    try {
      const parallel = renderer.extensions.has('KHR_parallel_shader_compile')
      let progs = [...renderer.compile(scene, cam)].map((m) => renderer.properties.get(m)?.currentProgram).filter(Boolean)
      const t0 = performance.now()
      const warm = () => {
        progs = progs.filter((p) => {
          if (parallel && !p.isReady()) return true
          try {
            p.getUniforms()
            p.getAttributes()
          } catch {
            /* released meanwhile */
          }
          return false
        })
        if (progs.length && performance.now() - t0 < 4000) warmRaf = requestAnimationFrame(warm)
      }
      warm()
    } catch {
      /* compiled on first use instead */
    }

    // drawn right after the persistent canvas renders each frame (same simulation step, same camera, no extra
    // animation loop of its own; nothing runs while the main canvas is paused)
    let shown = false
    let drawn = -1
    const tick = () => {
      const c = ej.camera
      if (!c || ej.near <= 0) {
        if (shown) {
          renderer.clear()
          canvas.style.visibility = 'hidden'
          shown = false
          drawn = -1
        }
        return
      }
      // redraw only when the simulation has moved (never twice per step)
      if (ej.frame === drawn) return
      drawn = ej.frame
      cam.matrixWorld.copy(c.matrixWorld)
      cam.matrixWorldInverse.copy(c.matrixWorldInverse)
      cam.projectionMatrix.copy(c.projectionMatrix)
      cam.projectionMatrixInverse.copy(c.projectionMatrixInverse)
      rocks.instanceMatrix.needsUpdate = true
      rockGeo.attributes.aVel.needsUpdate = true
      rockGeo.attributes.aHeat.needsUpdate = true
      dustGeo.attributes.position.needsUpdate = true
      dustGeo.attributes.aSize.needsUpdate = true
      dustGeo.attributes.aAlpha.needsUpdate = true
      dustGeo.attributes.aTint.needsUpdate = true
      const ph = h * pr
      dustMat.uniforms.uScale.value = ph / (2 * Math.tan(THREE.MathUtils.degToRad((c.fov || 42) / 2)))
      dustMat.uniforms.uMaxPx.value = ph * (tier === 'low' ? 0.3 : 0.42)
      const u = fxMat.uniforms
      u.uFlashAge.value = ej.time - ej.flash.t0
      u.uFlashPos.value.set(ej.flash.x, ej.flash.y)
      u.uFlashPow.value = ej.flash.power
      u.uLensAge.value = ej.time - ej.lens.t0
      u.uLensPos.value.set(ej.lens.x, ej.lens.y)
      u.uSeed.value = ej.lens.seed
      fx.visible = u.uFlashAge.value < 0.7 || u.uLensAge.value < 1.6
      renderer.render(scene, cam)
      if (!shown) {
        canvas.style.visibility = 'visible'
        shown = true
      }
    }
    const unsub = addAfterEffect(tick)

    return () => {
      cancelAnimationFrame(warmRaf)
      unsub()
      window.removeEventListener('resize', resize)
      for (const r of [rockGeo, rockMat, dustGeo, dustMat, fxGeo, fxMat]) r.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    }
  }, [tier])
  return <div ref={host} className="pj-ejecta" aria-hidden="true" />
}
