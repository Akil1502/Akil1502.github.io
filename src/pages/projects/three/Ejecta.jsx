import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { ej, resetEjecta, stepEjecta, makeRockGeometry, makeRockMaterial, makeRockMatrices, makeDustGeometry, makeDustMaterial, ROCKS, DUST } from './ejectaSim'

const DUST_ATTRS = ['position', 'aSize', 'aAlpha', 'aTint']

// The far half of the EJECTA (see ejectaSim.js): steps the shared simulation once per frame and draws every chunk and
// dust puff that is still BEHIND the plane of the text. The overlay canvas above the DOM draws the rest.
export default function Ejecta({ tier }) {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const gl = useThree((s) => s.gl)
  const rocks = useRef()
  const puffs = useRef()
  const rockGeo = useMemo(makeRockGeometry, [])
  const rockMat = useMemo(() => makeRockMaterial(1), [])
  const matrices = useMemo(makeRockMatrices, [])
  const dustGeo = useMemo(makeDustGeometry, [])
  const dustMat = useMemo(() => makeDustMaterial(1), [])

  // budget + shared attribute hook-up (layout effect: before the first frame). No reset here: React re-runs layout
  // effects whenever a Suspense boundary above re-shows this tree, which must not wipe chunks in flight.
  useLayoutEffect(() => {
    ej.cap = tier === 'high' ? ROCKS : tier === 'medium' ? 30 : 16
    ej.dustCap = tier === 'high' ? DUST : tier === 'medium' ? 170 : 90
    ej.scale = tier === 'high' ? 1 : tier === 'medium' ? 0.65 : 0.38
    ej.camera = camera
    if (rocks.current) {
      rocks.current.instanceMatrix = matrices
      rocks.current.count = ROCKS
    }
  }, [tier, camera, matrices])
  // a fresh, empty field on every visit; nothing left flying when the page goes
  useEffect(() => {
    resetEjecta()
    return () => resetEjecta()
  }, [])

  useEffect(
    () => () => {
      rockGeo.dispose()
      rockMat.dispose()
      dustGeo.dispose()
      dustMat.dispose()
    },
    [rockGeo, rockMat, dustGeo, dustMat],
  )

  const was = useRef(false)
  // drawn (empty) for the first few frames so both programs compile at mount, not on the first smash
  const warm = useRef(3)
  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    ej.camera = camera
    stepEjecta(dt)
    const on = ej.active || warm.current > 0
    if (warm.current > 0) warm.current--
    if (rocks.current) rocks.current.visible = on
    if (puffs.current) puffs.current.visible = on
    if (on || was.current) {
      matrices.needsUpdate = true
      rockGeo.attributes.aVel.needsUpdate = true
      rockGeo.attributes.aHeat.needsUpdate = true
      for (let k = 0; k < DUST_ATTRS.length; k++) dustGeo.attributes[DUST_ATTRS[k]].needsUpdate = true
      const ph = size.height * gl.getPixelRatio()
      dustMat.uniforms.uScale.value = ph / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
      // a hard cap on the sprite size keeps the fill rate of a burst inside the budget
      dustMat.uniforms.uMaxPx.value = ph * (tier === 'low' ? 0.3 : 0.42)
    }
    was.current = on
  })

  return (
    <group>
      <instancedMesh ref={rocks} args={[rockGeo, rockMat, ROCKS]} frustumCulled={false} />
      <points ref={puffs} geometry={dustGeo} material={dustMat} frustumCulled={false} renderOrder={6} />
    </group>
  )
}
