import ShieldRig from './three/ShieldRig'
import WarpField from './three/WarpField'
import { Haze, StarField } from './three/Atmosphere'
import { prefersReduced } from './parts'

// ABOUT · CAPTAIN AMERICA — 3D stage: drifting haze, a warp tunnel of star streaks (scroll speed = warp
// speed), tumbling stars, and the shield rig (the shield and its storm of echoes, the light trail, travelling
// stage lights, the poster ray burst and the SHIELD THROW impact kit).
export default function AboutScene({ tier = 'high', ready }) {
  const reduced = prefersReduced()
  return (
    <>
      <Haze tier={tier} />
      <WarpField tier={tier} reduced={reduced} />
      <StarField tier={tier} />
      <ShieldRig tier={tier} ready={ready} />
    </>
  )
}
