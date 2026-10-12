import { Suspense, useEffect, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Lightformer, AdaptiveDpr } from '@react-three/drei'
import CameraRig from './CameraRig'
import Effects from './Effects'
import Particles from './primitives/Particles'
import GlobalFx from '../fx/GlobalFx'
import { PAGE_GL } from '../pages/registry'
import { pageById, PAGES } from '../data/heroes'
import { scroll } from './scrollStore'

// Lets anything (DOM or GL) request a camera impact shake: window.__portfolioImpulse(0.5)
if (typeof window !== 'undefined') {
  window.__portfolioImpulse = (v = 0.4) => {
    scroll.impulse = Math.max(scroll.impulse || 0, v)
  }
}

// Neutral studio environment for reflections (no network). Pages add their own coloured lights.
function Studio() {
  return (
    <Environment resolution={256} frames={1}>
      <color attach="background" args={['#050308']} />
      <Lightformer intensity={4} color={'#ffffff'} position={[0, 6, -8]} scale={[12, 2, 1]} />
      <Lightformer intensity={3} color={'#ffd9b0'} position={[-8, 1, -4]} rotation-y={Math.PI / 2} scale={[14, 3, 1]} />
      <Lightformer intensity={3} color={'#cfe6ff'} position={[8, 3, -4]} rotation-y={-Math.PI / 2} scale={[10, 3, 1]} />
      <Lightformer intensity={1.5} color={'#ffffff'} position={[0, -6, -6]} rotation-x={Math.PI / 2} scale={[12, 3, 1]} />
      <Lightformer form="ring" intensity={5} color={'#fff4e0'} position={[2, 4, 6]} scale={3} />
    </Environment>
  )
}

// Smoothly blends background + fog colour to the active hero's palette.
function ThemeBlend({ pageId }) {
  const { scene } = useThree()
  const target = useRef(new THREE.Color(PAGES[0].theme.bg))
  useEffect(() => {
    const p = pageById[pageId] || PAGES[0]
    target.current.set(p.theme.bg)
  }, [pageId])
  useFrame((_, dt) => {
    const k = 1 - Math.pow(0.02, dt)
    if (scene.background?.isColor) scene.background.lerp(target.current, k)
    if (scene.fog) scene.fog.color.lerp(target.current, k)
  })
  return null
}

// Uploads every texture the scene's materials reference (maps + shader uniforms) that is not on the GPU yet, so the
// first frame that draws one does not pay for the upload. Already-current textures are skipped by three itself.
function warmTextures(gl, scene) {
  const seen = new Set()
  const add = (v) => {
    if (v && v.isTexture && !v.isRenderTargetTexture && !seen.has(v)) seen.add(v)
  }
  scene.traverse((o) => {
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []
    for (const m of mats) {
      for (const k in m) add(m[k])
      if (m.uniforms) for (const k in m.uniforms) add(m.uniforms[k]?.value)
    }
  })
  for (const t of seen) {
    try {
      gl.initTexture(t)
    } catch {
      /* uploads on first draw instead */
    }
  }
}

// Compiles the program of every material in the scene — including objects that start hidden and only appear
// mid-choreography (storms, beams, sparks…), which would otherwise compile on their first visible frame. Compiled
// with a render target bound when post-processing is on, because the composer draws the scene into one (the target
// is part of the program key). Returns the programs so the caller can wait for the driver to finish them.
function warmPrograms(gl, scene, camera, intoTarget) {
  const rt = intoTarget ? new THREE.WebGLRenderTarget(1, 1) : null
  const prev = gl.getRenderTarget()
  let mats = null
  try {
    if (rt) gl.setRenderTarget(rt)
    mats = gl.compile(scene, camera)
  } catch {
    /* anything left compiles on first draw */
  } finally {
    gl.setRenderTarget(prev)
    rt?.dispose()
  }
  return mats ? [...mats].map((m) => gl.properties.get(m)?.currentProgram).filter(Boolean) : []
}

// first use of a program: three fetches its uniform / attribute tables (synchronous GL queries) — do it while hidden
function firstUse(p) {
  try {
    p.getUniforms()
    p.getAttributes()
  } catch {
    /* released meanwhile */
  }
}

// Marks the page's 3D scene as mounted so the transition can reveal (see PageMount in App.jsx). The page is still
// hidden (loader / transition cover) at this point, so its textures are uploaded, its shaders compiled and each
// program's first use done now rather than mid-animation. With parallel shader compile the finished programs are
// picked up as the driver reports them; without it the links are forced a few per frame (~6 ms budget), so the cover
// animation keeps moving. Either way the reveal waits at most 2.2 s.
function GLMounted({ id, tier }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    const into = tier !== 'low'
    warmTextures(gl, scene)
    let progs = warmPrograms(gl, scene, camera, into)
    const done = new Set()
    const parallel = gl.extensions.has('KHR_parallel_shader_compile')
    const t0 = performance.now()
    let sweeps = 0
    let frame = 0
    let raf = 0
    const use = (p) => {
      firstUse(p)
      done.add(p)
    }
    const poll = () => {
      frame++
      if (parallel) {
        progs = progs.filter((p) => {
          if (!p.isReady()) return true
          use(p)
          return false
        })
      } else {
        const f0 = performance.now()
        while (progs.length && performance.now() - f0 < 6) use(progs.shift())
      }
      // parts of a scene mount a few frames after the page itself (nested suspense, staged set pieces): sweep again
      // on frames 3 and 8 and pick up whatever has appeared since, then reveal
      if (!progs.length && sweeps < 2 && frame >= (sweeps ? 8 : 3)) {
        sweeps++
        warmTextures(gl, scene)
        progs = warmPrograms(gl, scene, camera, into).filter((p) => !done.has(p))
      }
      if ((sweeps >= 2 && !progs.length) || performance.now() - t0 > 2200) scroll.glReady = id
      else raf = requestAnimationFrame(poll)
    }
    poll()
    return () => cancelAnimationFrame(raf)
  }, [id, gl, scene, camera, tier])
  return null
}

function PageGL({ pageId, tier, ready }) {
  if (!pageId || !PAGE_GL[pageId]) return null
  const C = PAGE_GL[pageId]
  return (
    <Suspense fallback={null}>
      <group key={pageId}>
        <C tier={tier} ready={ready} page={pageById[pageId]} />
      </group>
      <GLMounted id={pageId} tier={tier} />
    </Suspense>
  )
}

export default function Scene({ tier, ready, pageId }) {
  const isLow = tier.tier === 'low'
  const theme = (pageById[pageId] || PAGES[0]).theme
  return (
    <div className="gl-layer" aria-hidden="true">
      <Canvas
        dpr={[1, tier.dpr]}
        gl={{ antialias: !isLow, powerPreference: 'high-performance', alpha: false, stencil: false, depth: true }}
        camera={{ fov: 42, near: 0.1, far: 140, position: [0, 0, 10] }}
        frameloop="always"
        onCreated={({ gl }) => {
          // a GPU round trip three makes lazily on the first anisotropic texture upload — do it before anything moves
          gl.capabilities.getMaxAnisotropy()
        }}
      >
        <color attach="background" args={[PAGES[0].theme.bg]} />
        <fog attach="fog" args={[PAGES[0].theme.bg, 18, 46]} />
        <ThemeBlend pageId={pageId} />
        <Suspense fallback={null}>
          <Studio />
        </Suspense>
        <ambientLight intensity={0.22} />
        <directionalLight position={[6, 8, 10]} intensity={1.2} color={'#fff1d6'} />
        <CameraRig enabled={ready} />
        <Particles tier={tier.tier} colorA={theme.primary} colorB={theme.accent} />
        <GlobalFx tier={tier.tier} color={theme.accent} />
        <PageGL pageId={pageId} tier={tier.tier} ready={ready} />
        <Effects tier={tier.tier} />
        <AdaptiveDpr pixelated />
      </Canvas>
    </div>
  )
}
