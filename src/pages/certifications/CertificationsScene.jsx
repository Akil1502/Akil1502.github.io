import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import AmuletRig from './three/AmuletRig'
import CardPortals from './three/CardPortals'
import NextPortal from './three/NextPortal'
import MirrorCity from './three/MirrorCity'
import SpellFrames from './three/SpellFrames'
import CursorSparks from './three/CursorSparks'
import { MirrorDimension } from './three/Backdrop'
import { resetCert } from './store'

/*
 * CERTIFICATIONS — DOCTOR STRANGE · 3D layer (inside the single persistent <Canvas>).
 *   - MirrorCity: a procedural city that folds around the page (flat mirrored cities → a tunnel of skyscrapers),
 *     flown through with scroll, corkscrewed by scroll speed, bent around the focused card, lit by impact waves
 *   - MirrorDimension: the kaleidoscope fold glowing at the far end of the tunnel (not on low tier)
 *   - AmuletRig: the relic (procedural amulet), its spell circles, spark crown, time seal, haze and lights;
 *     pinned to the viewport and blended between one pose per DOM beat
 *   - CardPortals: a sling-ring spark portal + sigil in each certification card's window
 *   - SpellFrames: spell circles cast from the depth of the tunnel to frame each certification
 *   - NextPortal: the portal that tears open around the next-page call to action
 *   - CursorSparks: a sling-ring of sparks orbiting the pointer (not for reduced motion)
 */
export default function CertificationsScene({ tier = 'high', ready = true }) {
  const { size } = useThree()
  const aspect = size.width / Math.max(1, size.height)
  const reduced = useMemo(() => (typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false), [])
  useEffect(() => () => resetCert(), [])
  // the kaleidoscope plane closes the far end of the city tunnel: scale it to cover the view there (camera z = 10)
  const far = 58
  const halfH = Math.tan((21 * Math.PI) / 180) * (10 + far) * 1.12
  return (
    <>
      <MirrorCity tier={tier} ready={ready} />
      {tier !== 'low' ? <MirrorDimension tier={tier} aspect={aspect} intensity={0.24} position={[0, 0, -far]} scale={halfH} /> : null}
      <AmuletRig tier={tier} ready={ready} />
      <CardPortals tier={tier} />
      <SpellFrames tier={tier} />
      <NextPortal tier={tier} />
      {!reduced ? <CursorSparks tier={tier} /> : null}
    </>
  )
}
