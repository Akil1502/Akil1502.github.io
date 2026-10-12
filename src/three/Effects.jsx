import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { EffectComposer, Bloom } from '@react-three/postprocessing'
import { BlendFunction, EffectPass, NoiseEffect, VignetteEffect } from 'postprocessing'
import { VelocityEffect } from '../fx/VelocityEffect'

// Cinematic grade in two passes:
//   1. bloom for the glows;
//   2. the velocity / shock / warp distortion (src/fx/VelocityEffect.js — also carries the resting chromatic
//      aberration), then vignette + film grain on top of the distorted image (grain never streaks).
// The second pass is built imperatively so it always runs after bloom; at rest the distortion takes an early-out
// path, so the only standing cost over a single merged pass is one full-screen copy.
export default function Effects({ tier = 'high' }) {
  const camera = useThree((s) => s.camera)
  const [grade, setGrade] = useState(null)
  const isLow = tier === 'low'
  const isHigh = tier === 'high'

  useEffect(() => {
    if (isLow) return
    const velocity = new VelocityEffect({ taps: isHigh ? 7 : 5, restCA: isHigh ? 0.0016 : 0 })
    const vignette = new VignetteEffect({ offset: 0.22, darkness: 0.8 })
    const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY })
    noise.blendMode.opacity.value = isHigh ? 0.06 : 0.04
    const pass = new EffectPass(camera, velocity, vignette, noise)
    setGrade(pass)
    return () => {
      setGrade(null)
      pass.dispose()
      velocity.dispose()
      vignette.dispose()
      noise.dispose()
    }
  }, [camera, isLow, isHigh])

  if (isLow) return null
  return (
    <EffectComposer multisampling={0}>
      <Bloom luminanceThreshold={0.5} luminanceSmoothing={0.25} intensity={isHigh ? 1.0 : 0.7} mipmapBlur radius={0.65} />
      {grade ? <primitive object={grade} dispose={null} /> : null}
    </EffectComposer>
  )
}
