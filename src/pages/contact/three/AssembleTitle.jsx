import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useLoader } from '@react-three/fiber'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js'
import { scroll, clamp, smoothstep } from '../../../three/scrollStore'
import { HERO, heroProgress, pushK } from '../timeline'
import { fireShock, fireBurst, fireFlash } from './fx'

// LET'S ASSEMBLE — the finale title as real extruded 3D type (Bebas Neue typeface JSON, one mesh per letter):
//   SLAM   when the pinned stage crosses HERO.slam the letters are hurled from right in front of the lens into the
//          scene, accelerating, and slam into formation one by one: each impact heats the letter's walls white-hot
//          (cooling to a red glow), throws sparks and kicks the letter back on a spring; the last letter of each line
//          shakes the camera and floods the stage with gold light.
//   ALIVE  at rest every letter is a little magnet: the cursor presses letters back into the screen and turns their
//          faces toward it; fast scrolling ripples a wave through the line.
//   PUSH   from HERO.push0 the title re-centres, rushes at the camera (which is dollying in at the same time) and parts
//          around the lens: the visitor flies straight through LET'S ASSEMBLE into the comms array.
// Resting layout is fitted to the DOM slot [data-anchor="ct-title-slot"], so it is responsive and never covers
// the DOM copy above/below it. Reduced motion: the letters simply scale in place; no flight, push or magnet.

const FONT_URL = '/fonts/BebasNeue.typeface.json'
const TITLE_Z = 0.3
const STAGGER = 0.055
const DUR = 0.52
const LINES = [
  { text: "LET'S", scale: 0.5, track: 0.3, depth: 0.34 },
  { text: 'ASSEMBLE', scale: 1, track: 0.04, depth: 0.26 },
]
const GAP = 0.17 // between the two lines (line-2 em)
const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const rand = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}
const easeIn3 = (k) => k * k * k
const ray = new THREE.Vector3()
// NDC → the point on the plane z = zPlane seen through that pixel (works for any camera orientation)
function toPlane(cam, nx, ny, zPlane, out) {
  ray.set(nx, ny, 0.5).unproject(cam).sub(cam.position)
  const k = Math.abs(ray.z) > 1e-5 ? (zPlane - cam.position.z) / ray.z : 0
  return out.copy(cam.position).addScaledVector(ray, k)
}

// Foil faces: the extruded faces carry the same banded metal gradient as the site's gold/chrome display type, and a
// glint of light sweeps through the letters every few seconds (shared uniform objects, one program for both lines).
const FOIL = {
  gold: { stops: ['#fff4c8', '#f5c04a', '#b77d1a', '#f0c35a', '#ffe7a0'], pos: [0.42, 0.56, 0.74] },
  chrome: { stops: ['#ffffff', '#dfe3ea', '#7c828f', '#c9ced8', '#f4f6fb'], pos: [0.38, 0.52, 0.64] },
}
function foilMaterial(kind, cap, glint) {
  const f = FOIL[kind]
  const m = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    metalness: kind === 'gold' ? 0.8 : 0.75,
    roughness: 0.24,
    envMapIntensity: 2.2,
    emissive: '#ffffff',
    emissiveIntensity: kind === 'gold' ? 0.55 : 0.5,
  })
  const uniforms = {
    uF0: { value: new THREE.Color(f.stops[0]) },
    uF1: { value: new THREE.Color(f.stops[1]) },
    uF2: { value: new THREE.Color(f.stops[2]) },
    uF3: { value: new THREE.Color(f.stops[3]) },
    uF4: { value: new THREE.Color(f.stops[4]) },
    uFP: { value: new THREE.Vector3(...f.pos) },
    uCap: { value: cap },
    uGlintX: glint.x,
    uGlintW: glint.w,
    uGlint: glint.amt,
  }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGy;\nvarying float vWx;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGy = position.y;\nvWx = (modelMatrix * vec4(position, 1.0)).x;')
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vGy;
        varying float vWx;
        uniform vec3 uF0; uniform vec3 uF1; uniform vec3 uF2; uniform vec3 uF3; uniform vec3 uF4;
        uniform vec3 uFP; uniform float uCap; uniform float uGlintX; uniform float uGlintW; uniform float uGlint;
        vec3 foil(float d) {
          if (d < uFP.x) return mix(uF0, uF1, d / uFP.x);
          if (d < uFP.y) return mix(uF1, uF2, (d - uFP.x) / (uFP.y - uFP.x));
          if (d < uFP.z) return mix(uF2, uF3, (d - uFP.y) / (uFP.z - uFP.y));
          return mix(uF3, uF4, (d - uFP.z) / (1.0 - uFP.z));
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float fd = clamp(0.5 - vGy / uCap, 0.0, 1.0);
        vec3 fc = foil(fd);
        diffuseColor.rgb *= fc;
        float gl = smoothstep(uGlintW, 0.0, abs(vWx - uGlintX + vGy * 0.9)) * uGlint;
        totalEmissiveRadiance = fc * emissive + vec3(1.0, 0.98, 0.9) * gl * 1.6;`,
      )
  }
  m.customProgramCacheKey = () => 'ct-foil-v1'
  return m
}

function buildLetters(font, low) {
  const res = font.data.resolution || 1000
  const letters = []
  // cap height from a flat-topped capital
  const probe = new TextGeometry('E', { font, size: 1, depth: 0.01, curveSegments: 2, bevelEnabled: false })
  probe.computeBoundingBox()
  const CAP = probe.boundingBox.max.y - probe.boundingBox.min.y
  probe.dispose()
  const lineW = []
  LINES.forEach((L, li) => {
    let pen = 0
    for (const ch of L.text) {
      const glyph = font.data.glyphs[ch] || font.data.glyphs['?']
      const adv = (glyph ? glyph.ha : 500) / res
      const geo = new TextGeometry(ch, {
        font,
        size: 1,
        depth: L.depth,
        curveSegments: low ? 3 : 6,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.02,
        bevelOffset: 0,
        bevelSegments: low ? 1 : 3,
      })
      geo.computeBoundingBox()
      const bb = geo.boundingBox
      const cx = (bb.min.x + bb.max.x) / 2
      geo.translate(-cx, -CAP / 2, -L.depth / 2)
      geo.computeBoundingSphere()
      letters.push({ ch, line: li, geo, x: (pen + cx) * L.scale, scale: L.scale })
      pen += adv + L.track
    }
    lineW.push((pen - L.track) * L.scale)
  })
  const W = Math.max(lineW[0], lineW[1])
  const H = CAP + GAP + CAP * LINES[0].scale
  // centre each line, place baselines (block centred on the origin)
  const y2 = -H / 2 + CAP / 2
  const y1 = -H / 2 + CAP + GAP + (CAP * LINES[0].scale) / 2
  letters.forEach((l) => {
    l.x -= lineW[l.line] / 2
    l.y = l.line === 0 ? y1 : y2
  })
  return { letters, W, H, CAP }
}

export default function AssembleTitle({ dir, tier, ready }) {
  const low = tier === 'low'
  const font = useLoader(FontLoader, FONT_URL)
  const layout = useMemo(() => buildLetters(font, low), [font, low])
  const N = layout.letters.length
  const slotEl = useRef(null)

  const mats = useMemo(() => {
    // faces: banded foil metal that stays legible under any light (a share of self-illumination), walls: dark
    // and only glowing when hot, so every letter reads as a crisp light face on a dark extrusion
    const glint = { x: { value: -100 }, w: { value: 0.2 }, amt: { value: 0 } }
    const chrome = foilMaterial('chrome', layout.CAP, glint)
    const gold = foilMaterial('gold', layout.CAP, glint)
    const sides = layout.letters.map(
      (l) =>
        new THREE.MeshStandardMaterial({
          color: l.line === 0 ? '#22242b' : '#3a1307',
          metalness: 0.9,
          roughness: 0.34,
          envMapIntensity: 1.4,
          emissive: l.line === 0 ? '#e8232a' : '#ff5a1a',
          emissiveIntensity: 0.12,
        }),
    )
    return { chrome, gold, sides, glint }
  }, [layout])
  useEffect(
    () => () => {
      layout.letters.forEach((l) => l.geo.dispose())
    },
    [layout],
  )
  useEffect(
    () => () => {
      mats.chrome.dispose()
      mats.gold.dispose()
      mats.sides.forEach((m) => m.dispose())
    },
    [mats],
  )

  const root = useRef()
  const meshes = useRef([])
  const st = useMemo(
    () => ({
      g: 0,
      target: 0,
      rest: { x: 0, y: 0, s: 1, ok: false },
      q: new Float32Array(N),
      landAt: new Float32Array(N).fill(-10),
      oz: new Float32Array(N),
      vz: new Float32Array(N),
      orx: new Float32Array(N),
      vrx: new Float32Array(N),
      ory: new Float32Array(N),
      vry: new Float32Array(N),
      v: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      pushed: false,
      glint0: 0,
    }),
    [N],
  )

  useFrame((state, dtRaw) => {
    const d = dir.current
    const dt = Math.min(dtRaw, 0.05)
    const t = state.clock.elapsedTime
    const cam = state.camera
    const p = heroProgress()
    const u = REDUCED ? 0 : pushK(p)
    const group = root.current
    if (!group) return

    // trigger: forward across the slam line assembles, back above it scatters (fast)
    if (ready && p >= HERO.slam) st.target = 1
    else if (p < HERO.slam - 0.02) st.target = 0
    const gMax = (N - 1) * STAGGER + DUR
    if (d.frame <= 4) {
      // shader warm-up: draw every letter tiny for a few frames
      group.visible = true
      group.position.set(0, 0, -20)
      group.scale.setScalar(0.001)
      return
    }
    group.position.set(0, 0, 0)
    group.scale.setScalar(1)
    // (the slam clock tolerates long frames, so slow devices still see the lockup complete on time)
    st.g = clamp(st.g + Math.min(dtRaw, 0.12) * (st.target ? 1 : -2.6), 0, gMax)

    // resting layout: the DOM slot unprojected onto the title plane through the REAL camera (it tilts down over the
    // circle, so a straight-ahead mapping would float the title too high). Frozen while the camera pushes.
    if (!slotEl.current || !slotEl.current.isConnected) slotEl.current = document.querySelector('[data-anchor="ct-title-slot"]')
    const el = slotEl.current
    // (only measured while the title is (or is about to be) on stage: no layout reads on every frame of the page)
    if (el && u < 0.001 && (st.target === 1 || st.g > 0)) {
      const r = el.getBoundingClientRect()
      const W = state.size.width
      const H = state.size.height
      if (r.width > 4 && r.bottom > -H && r.top < H * 2) {
        cam.updateMatrixWorld()
        const nyc = -(((r.top + r.bottom) / 2 / H) * 2 - 1)
        toPlane(cam, (r.left / W) * 2 - 1, nyc, TITLE_Z, st.a)
        toPlane(cam, (r.right / W) * 2 - 1, nyc, TITLE_Z, st.b)
        const w = st.a.distanceTo(st.b)
        st.rest.x = (st.a.x + st.b.x) / 2
        st.rest.y = (st.a.y + st.b.y) / 2
        // height-limited too (the slot keeps the lockup's aspect, so this only matters if CSS squeezes it); 0.93
        // leaves room for the extrusion and the slightly-from-above view, which make the type read larger than its face
        st.rest.s = Math.min(w / layout.W, (w * (r.height / r.width)) / layout.H) * 0.93
        st.rest.ok = true
      }
    }
    const gone = u > 0.97 // through the title: it is behind the lens (and stays hidden while the camera pulls back)
    const on = d.active && st.rest.ok && st.g > 0.0001 && !gone
    group.visible = on
    if (!on) return

    const R = st.rest
    const S = R.s
    const aspect = state.size.width / Math.max(1, state.size.height)
    const mx = scroll.mouse.x
    const my = scroll.mouse.y
    const vel = clamp((scroll.velocity || 0) / 40, -1.5, 1.5)
    const narrow = state.size.width < 960
    // push choreography
    const recentre = smoothstep(0, 0.28, u)
    const cx = R.x * (1 - recentre)
    const cy = R.y + ((narrow ? 0.35 : 0.5) - R.y) * recentre
    const zPush = TITLE_Z + (7.6 - TITLE_Z) * easeIn3(smoothstep(0.1, 1, u))
    const part = Math.pow(smoothstep(0.3, 0.95, u), 1.4)
    const sPush = 1 + 0.12 * recentre
    const camZ = cam.position.z
    // the moment the lens passes through the letters: one impact + a flash of gold
    if (!st.pushed && u > 0.74) {
      st.pushed = true
      if (!REDUCED) scroll.impulse = Math.max(scroll.impulse || 0, 0.5)
      fireFlash(d, t, cam.position.x, cam.position.y, camZ - 2, '#ffcf6e', 1.4)
    } else if (st.pushed && u < 0.6) st.pushed = false

    let lastLanded = -1
    for (let i = 0; i < N; i++) {
      const L = layout.letters[i]
      const m = meshes.current[i]
      if (!m) continue
      const q = clamp((st.g - i * STAGGER) / DUR, 0, 1)
      const wasQ = st.q[i]
      st.q[i] = q
      // landing (forward only)
      if (q >= 1 && wasQ < 1 && st.target === 1) {
        st.landAt[i] = t
        const lx = cx + L.x * S
        const ly = cy + L.y * S
        if (!REDUCED) {
          fireBurst(d, t, lx, ly, TITLE_Z + 0.2, L.line === 0 ? '#ff4a3a' : '#ffc45a', 0.42)
          st.vz[i] -= 2.4 * S
        }
        lastLanded = i
      }
      const age = t - st.landAt[i]
      const heat = q >= 1 && age >= 0 ? Math.exp(-age * 1.9) : 0
      // flight pose (from just in front of the lens, accelerating into the slam)
      const e = REDUCED ? 1 : easeIn3(q)
      const sx = cx + L.x * S
      const sy = cy + L.y * S
      let x = sx
      let y = sy
      let z = TITLE_Z
      let rx = 0
      let ry = 0
      let rz = 0
      let sc = S * L.scale
      if (q < 1 && !REDUCED) {
        const f = 1 - e
        x = sx + (L.x * S * 0.25 + rand(i, 1) * 1.3) * f
        y = sy + (rand(i, 2) * 0.9 + 0.25) * f
        z = TITLE_Z + (8.4 - TITLE_Z) * f
        rx = rand(i, 3) * 1.1 * f
        ry = rand(i, 4) * 1.6 * f
        rz = rand(i, 5) * 0.7 * f
      }
      if (REDUCED) sc *= smoothstep(0, 1, q)
      // landed: spring kick (z + scale pulse) + cursor magnet + scroll ripple
      if (q >= 1 && !REDUCED) {
        st.v.set(sx, sy, TITLE_Z).project(cam)
        const dx = (st.v.x - mx) * aspect
        const dy = st.v.y - my
        const dist = Math.sqrt(dx * dx + dy * dy)
        const near = smoothstep(0.34, 0.0, dist) * (1 - recentre)
        const lean = smoothstep(0.75, 0.05, dist) * (1 - recentre)
        const tz = -0.42 * S * near
        const try_ = clamp(-dx * 1.4, -0.6, 0.6) * lean
        const trx = clamp(dy * 1.4, -0.5, 0.5) * lean + vel * 0.12 * Math.sin(t * 3 + i * 0.7)
        const k = 70
        const c = 9
        st.vz[i] += ((tz - st.oz[i]) * k - st.vz[i] * c) * dt
        st.oz[i] += st.vz[i] * dt
        st.vry[i] += ((try_ - st.ory[i]) * 50 - st.vry[i] * 7) * dt
        st.ory[i] += st.vry[i] * dt
        st.vrx[i] += ((trx - st.orx[i]) * 50 - st.vrx[i] * 7) * dt
        st.orx[i] += st.vrx[i] * dt
        z += st.oz[i]
        rx += st.orx[i]
        ry += st.ory[i]
        sc *= 1 + (age >= 0 ? 0.1 * Math.exp(-age * 8) * Math.cos(age * 19) : 0)
        y += Math.sin(t * 1.3 + i * 0.55) * 0.012 * S
      }
      // push through: the block rushes at the lens and parts around it (every letter clears the centre, so the
      // camera flies through a gap that opens in the middle of the word)
      if (u > 0) {
        const lx = L.x / layout.W
        const ly = (L.y / layout.H) * 0.8
        const len = Math.sqrt(lx * lx + ly * ly) || 1
        const spread = S * part * 3.4
        x = cx + L.x * S * sPush + (lx / len) * spread + lx * S * part * 2.6
        y = cy + L.y * S * sPush + (ly / len) * spread + ly * S * part * 1.4
        z += zPush - TITLE_Z
        ry += -(lx / len) * part * 1.25
        rx += -(ly / len) * part * 0.85
        rz += (lx / len) * part * 0.35
        sc *= sPush
      }
      m.visible = z < camZ - 0.35
      m.position.set(x, y, z)
      m.rotation.set(rx, ry, rz)
      m.scale.setScalar(sc)
      const sm = mats.sides[i]
      sm.emissiveIntensity = 0.12 + heat * 3.2 + (q < 1 && q > 0 ? 0.6 : 0)
    }
    // line completions: a heavier hit (camera shake, shockwave behind the line, light flood on the last letter)
    if (lastLanded === 4 || lastLanded === N - 1) {
      const big = lastLanded === N - 1
      if (!REDUCED) scroll.impulse = Math.max(scroll.impulse || 0, big ? 0.55 : 0.25)
      const ly = cy + (big ? layout.letters[N - 1].y : layout.letters[0].y) * S
      fireShock(d, t, cx, ly, TITLE_Z - 0.4, (big ? layout.W * 0.62 : layout.W * 0.3) * S, big ? '#f5c04a' : '#e8232a', big ? 1.2 : 0.9)
      if (big) {
        fireShock(d, t + 0.08, cx, cy, TITLE_Z - 0.6, layout.W * 0.9 * S, '#e8232a', 1.6)
        fireFlash(d, t, cx, cy, TITLE_Z + 2.2, '#ffc861', 1.25)
      }
    }
    // the gold face catches more light while the title is hot; a glint sweeps through the letters every 5.5 s
    mats.gold.emissiveIntensity = 0.55 + (st.g >= gMax ? 0 : 0.25)
    const gp = ((t - st.glint0) % 5.5) / 1.1
    const gl = mats.glint
    gl.x.value = cx + (gp - 0.5) * layout.W * S * 1.5
    gl.w.value = 0.22 * S
    gl.amt.value = gp < 1 && st.g >= gMax && !REDUCED ? Math.sin(gp * Math.PI) * (1 - recentre) : 0
  })

  return (
    <group ref={root} visible={false}>
      {layout.letters.map((l, i) => (
        <mesh key={i} ref={(m) => (meshes.current[i] = m)} geometry={l.geo} material={[l.line === 0 ? mats.chrome : mats.gold, mats.sides[i]]} />
      ))}
    </group>
  )
}
