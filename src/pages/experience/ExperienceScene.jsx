import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import Cluster from './three/Cluster'
import TripwireFloor from './three/TripwireFloor'
import Smoke from './three/Smoke'
import LedgerRail from './three/LedgerRail'
import LaserVault from './three/LaserVault'
import HoloDossiers from './three/HoloDossiers'
import Sparks from './three/Sparks'
import { stage, updateStage } from './three/stage'
import { scroll } from '../../three/scrollStore'
import { initXp, clearXp, age } from './signals'

/* EXPERIENCE — BLACK WIDOW, 3D layer.
   A dark vault: the red-glass hourglass emblem turning on its axle inside a gunmetal gimbal ring, flanked by two
   stun batons, standing in haze over a glossy floor crossed by a sweeping laser tripwire grid. The cluster is pinned
   to the viewport and steered between section keys by the stage director; the camera is dollied per key through
   scroll.camOffset / camLook (reset on unmount). The ledger rail runs down the mission files in the DOM.
   The "impossible" layer on top:
   - LaserVault: a corridor of laser gates the visitor DIVES through by scrolling (beams cross over the copy through
     the DOM overlay while moving; a gate bursts past the camera on every beat); the cursor trips the beams
   - HoloDossiers: the emblem projects each mission file into mid-air as a materialising hologram
   - Batons: arcs jump to the cursor; a click on the open vault makes both batons discharge at that point
   - Sparks: one physics pool (gravity, drag, floor bounce) for every impact
   - camera DIVE: scroll speed pushes the camera into the corridor (and a burst punches it forward)
   Light budget: exactly four point lights (cluster key + rim, two baton tips), all always mounted and visible —
   intensities fade instead — so the light count never changes mid-scroll (that would recompile every lit shader). */

export default function ExperienceScene({ tier = 'high' }) {
  const { gl, scene, camera } = useThree()
  const reduced = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])

  // priority -1: the stage director runs before every other frame callback (the page parts and the shared
  // CameraRig), so they all read this frame's stage — negative priorities do not take over R3F's render loop.
  useFrame((state, dt) => {
    const { width, height } = state.size
    updateStage(width < 960 || width / Math.max(1, height) < 0.85)
    // DIVE: scroll speed (stage.vel, from the vault) pushes the camera into the corridor; a burst punches it
    const x = initXp()
    const ba = age(x.burst)
    const punch = !reduced && ba >= 0 && ba < 1.2 ? Math.sin(Math.min(1, ba / 0.85) * Math.PI) * (x.burstPower || 1) : 0
    const want = reduced ? 0 : Math.min(1, stage.vel * 1.2) * 0.85 + punch * 0.6
    stage.dive += (want - stage.dive) * (1 - Math.pow(want > stage.dive ? 0.02 : 0.12, Math.min(dt, 0.5)))
    stage.cam.z -= stage.dive * (stage.mobile ? 0.9 : 1.6)
    stage.look.z -= stage.dive * 1.2
    scroll.camOffset = stage.cam
    scroll.camLook = stage.look
  }, -1)

  useEffect(() => {
    initXp()
    // Pre-compile every program of this page (including parts that only appear later in the scroll, e.g. the
    // ledger nodes) while the route transition still covers the screen, so no shader compiles mid-scroll.
    try {
      gl.compile(scene, camera)
    } catch {
      /* compile is only a warm-up */
    }
    return () => {
      scroll.camOffset = { x: 0, y: 0, z: 0 }
      scroll.camLook = { x: 0, y: 0, z: 0 }
      stage.dive = 0
      // only on a real route change (StrictMode's dev re-mount must keep the DOM page's live signal object)
      if (scroll.page !== 'experience') clearXp()
    }
  }, [gl, scene, camera])

  return (
    <group>
      <LaserVault tier={tier} reduced={reduced} />
      <Cluster reduced={reduced} />
      <TripwireFloor tier={tier} />
      {tier !== 'low' && <Smoke />}
      <LedgerRail tier={tier} />
      <HoloDossiers tier={tier} reduced={reduced} />
      <Sparks tier={tier} reduced={reduced} />
    </group>
  )
}
