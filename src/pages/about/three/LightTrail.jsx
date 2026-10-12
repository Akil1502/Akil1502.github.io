import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import * as THREE from 'three'

/* ------------------------------------------------------------------------------------------------
 * LIGHT TRAIL — camera-facing ribbons of light left behind by the flying shields.
 *   ribbon 0      : the shield itself — a wide red / white / blue streak (a flag of light)
 *   ribbons 1..n  : the storm echoes — thin white-blue streaks
 * Driven imperatively by the rig, after it has placed the shields for the frame (no frame lag):
 *   sample(r, x, y, z, width, intensity)   push this frame's head for ribbon r
 *   reset(r, x, y, z)                       collapse ribbon r onto a point (teleports, hides)
 *   commit(camera)                          rebuild the vertex buffer (once per frame)
 * Every ribbon keeps its last N heads (one per frame) in typed arrays; nothing allocates per frame.
 * The ribbon is invisible when its shield is still: each head carries an intensity derived from the
 * shield's speed, and the tail fades with age.
 * ---------------------------------------------------------------------------------------------- */

const vert = /* glsl */ `
  attribute vec2 aUv;     // x: age along the ribbon (0 head .. 1 tail), y: across (-1 .. 1)
  attribute float aAlpha;
  attribute float aKind;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vKind;
  void main() {
    vUv = aUv;
    vAlpha = aAlpha;
    vKind = aKind;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const frag = /* glsl */ `
  uniform float uTime;
  uniform float uBoost;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vKind;
  float glow(float x, float c, float w) {
    float d = (x - c) / w;
    return exp(-d * d);
  }
  void main() {
    float ac = vUv.y;
    vec3 col;
    if (vKind < 0.5) {
      // three luminous lines side by side — flag red, white-hot core, star blue — in a faint shared haze
      vec3 red = vec3(1.55, 0.1, 0.17);
      vec3 white = vec3(1.45, 1.5, 1.7);
      vec3 blue = vec3(0.2, 0.48, 2.0);
      col = red * glow(ac, -0.56, 0.17) + white * glow(ac, 0.0, 0.12) + blue * glow(ac, 0.56, 0.17);
      col += vec3(0.35, 0.4, 0.75) * glow(ac, 0.0, 0.7) * 0.1;
      // a shimmer travelling down the streak, and the head burning hotter than the tail
      col *= 0.8 + 0.2 * sin(vUv.x * 38.0 - uTime * 26.0);
      col *= 1.0 + 0.5 * (1.0 - smoothstep(0.0, 0.25, vUv.x));
    } else {
      vec3 white = vec3(0.95, 1.02, 1.3);
      vec3 blue = vec3(0.22, 0.42, 1.5);
      col = white * glow(ac, 0.0, 0.13) + blue * glow(ac, 0.0, 0.5) * 0.25;
    }
    float a = clamp(vAlpha, 0.0, 1.0);
    gl_FragColor = vec4(col * uBoost, a);
  }
`

const LightTrail = forwardRef(function LightTrail({ ribbons = 1, points = 40 }, ref) {
  const R = ribbons
  const N = points
  const data = useMemo(() => {
    const total = R * N
    return {
      px: new Float32Array(total),
      py: new Float32Array(total),
      pz: new Float32Array(total),
      pw: new Float32Array(total),
      pi: new Float32Array(total),
      live: new Uint8Array(R), // ribbon r has any visible intensity left
      side: new Float32Array(R * 3),
      warm: 0,
    }
  }, [R, N])

  const { geometry, material } = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const verts = R * N * 2
    const pos = new Float32Array(verts * 3)
    const uv = new Float32Array(verts * 2)
    const alpha = new Float32Array(verts)
    const kind = new Float32Array(verts)
    const index = []
    for (let r = 0; r < R; r++) {
      for (let j = 0; j < N; j++) {
        const v = (r * N + j) * 2
        uv[v * 2] = j / (N - 1)
        uv[v * 2 + 1] = -1
        uv[(v + 1) * 2] = j / (N - 1)
        uv[(v + 1) * 2 + 1] = 1
        kind[v] = kind[v + 1] = r === 0 ? 0 : 1
        if (j < N - 1) {
          const a = v
          const b = v + 1
          const c = v + 2
          const d = v + 3
          index.push(a, c, b, b, c, d)
        }
      }
    }
    const pAttr = new THREE.BufferAttribute(pos, 3)
    pAttr.setUsage(THREE.DynamicDrawUsage)
    const aAttr = new THREE.BufferAttribute(alpha, 1)
    aAttr.setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', pAttr)
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2))
    g.setAttribute('aAlpha', aAttr)
    g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1))
    g.setIndex(index)
    const m = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uBoost: { value: 1 } },
    })
    return { geometry: g, material: m }
  }, [R, N])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  const tmp = useMemo(() => ({ t: new THREE.Vector3(), c: new THREE.Vector3(), s: new THREE.Vector3() }), [])
  const mesh = useRef(null)

  useImperativeHandle(
    ref,
    () => {
      const shift = (r) => {
        const o = r * N
        data.px.copyWithin(o + 1, o, o + N - 1)
        data.py.copyWithin(o + 1, o, o + N - 1)
        data.pz.copyWithin(o + 1, o, o + N - 1)
        data.pw.copyWithin(o + 1, o, o + N - 1)
        data.pi.copyWithin(o + 1, o, o + N - 1)
      }
      return {
        material,
        sample(r, x, y, z, width, intensity) {
          if (r >= R) return
          shift(r)
          const o = r * N
          data.px[o] = x
          data.py[o] = y
          data.pz[o] = z
          data.pw[o] = width
          data.pi[o] = intensity
          if (intensity > 0.001) data.live[r] = 1
          else if (data.live[r] && data.pi[o + N - 1] < 0.001) {
            let any = 0
            for (let j = 0; j < N; j++) any = Math.max(any, data.pi[o + j])
            if (any < 0.001) data.live[r] = 0
          }
        },
        // ribbon r is not flying this frame: age it out without adding light
        idle(r) {
          if (r >= R || !data.live[r]) return
          const o = r * N
          shift(r)
          data.pi[o] = 0
          let any = 0
          for (let j = 0; j < N; j++) any = Math.max(any, data.pi[o + j])
          if (any < 0.001) data.live[r] = 0
        },
        reset(r, x, y, z) {
          if (r >= R) return
          const o = r * N
          for (let j = 0; j < N; j++) {
            data.px[o + j] = x
            data.py[o + j] = y
            data.pz[o + j] = z
            data.pi[o + j] = 0
            data.pw[o + j] = 0
          }
          data.live[r] = 0
        },
        commit(camera, time) {
          material.uniforms.uTime.value = time
          // nothing in flight: skip the upload and the draw call entirely
          let anyLive = false
          for (let r = 0; r < R; r++) if (data.live[r]) anyLive = true
          // (drawn for the first few frames regardless, so its program compiles with the page, not mid-flight)
          if (data.warm < 4) data.warm++
          if (mesh.current) mesh.current.visible = anyLive || data.warm < 4
          if (!anyLive) return
          const pos = geometry.attributes.position.array
          const alpha = geometry.attributes.aAlpha.array
          const cp = camera.position
          for (let r = 0; r < R; r++) {
            const o = r * N
            const vbase = o * 2
            if (!data.live[r]) {
              // collapse: zero alpha is enough (the vertices may stay where they were)
              for (let j = 0; j < N * 2; j++) alpha[vbase + j] = 0
              continue
            }
            let sx = data.side[r * 3]
            let sy = data.side[r * 3 + 1]
            let sz = data.side[r * 3 + 2]
            for (let j = 0; j < N; j++) {
              const i = o + j
              const a = j > 0 ? i - 1 : i
              const b = j < N - 1 ? i + 1 : i
              tmp.t.set(data.px[a] - data.px[b], data.py[a] - data.py[b], data.pz[a] - data.pz[b])
              tmp.c.set(cp.x - data.px[i], cp.y - data.py[i], cp.z - data.pz[i])
              tmp.s.crossVectors(tmp.t, tmp.c)
              const l = tmp.s.length()
              if (l > 1e-5) {
                sx = tmp.s.x / l
                sy = tmp.s.y / l
                sz = tmp.s.z / l
              }
              const age = j / (N - 1)
              const half = data.pw[i] * 0.5 * Math.pow(1 - age, 0.55)
              const v = (vbase + j * 2) * 3
              pos[v] = data.px[i] - sx * half
              pos[v + 1] = data.py[i] - sy * half
              pos[v + 2] = data.pz[i] - sz * half
              pos[v + 3] = data.px[i] + sx * half
              pos[v + 4] = data.py[i] + sy * half
              pos[v + 5] = data.pz[i] + sz * half
              // the hero streak lingers; the echoes' streaks are short comet tails
              const fa = data.pi[i] * Math.pow(1 - age, r === 0 ? 1.35 : 2.6)
              alpha[vbase + j * 2] = fa
              alpha[vbase + j * 2 + 1] = fa
            }
            data.side[r * 3] = sx
            data.side[r * 3 + 1] = sy
            data.side[r * 3 + 2] = sz
          }
          geometry.attributes.position.needsUpdate = true
          geometry.attributes.aAlpha.needsUpdate = true
        },
      }
    },
    [data, geometry, material, R, N, tmp],
  )

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} renderOrder={1} />
})

export default LightTrail
