import { useEffect, useLayoutEffect, useState } from 'react'
import NextPage from '../../components/NextPage'
import HeroBeat from './sections/HeroBeat'
import Lineup from './sections/Lineup'
import Outro from './sections/Outro'
import EjectaOverlay from './sections/EjectaOverlay'
import { useLive } from './sections/fx'
import { gamma, resetGamma, requestSmash, REDUCED } from './store'
import { ej } from './three/ejectaSim'
import { scroll } from '../../three/scrollStore'
import './projects.css'

// 05 · PROJECTS — HULK. "The heavy lifting." A cracked, gamma-irradiated impact crater is the stage (see
// ProjectsScene); the DOM carries every fact. Signature move: SMASH — the statement, every project card and the
// final reading land like a ground-pound: the ground shatters into plates, light floods out of the seams, a dust
// shockwave rolls out and rock chunks fly AT the camera, bursting through the text (EjectaOverlay draws the near
// half above the DOM). Scrolling fast makes the ground heave; clicking the open ground pounds it.
// Beats: the gamma lab (charge → containment breach) → the lineup → the final reading.
export default function ProjectsPage({ ready, tier }) {
  // fresh page state before anything paints or lands (pages remount on route changes)
  useLayoutEffect(() => {
    resetGamma()
    return () => resetGamma()
  }, [])
  const live = useLive(ready)
  useEffect(() => {
    if (!live) gamma.live = false
  }, [live])
  const [reduced] = useState(REDUCED)

  // pound the open ground: a click (or tap) that lands on the 3D stage rather than on content smashes right there
  useEffect(() => {
    if (!live || reduced) return
    let last = 0
    const onClick = (e) => {
      const target = e.target
      if (!(target instanceof Element) || !target.closest('.gl-layer')) return
      const now = performance.now()
      if (now - last < 650) return
      last = now
      requestSmash({ sx: e.clientX, sy: e.clientY, power: 0.4 })
    }
    window.addEventListener('click', onClick)
    return () => window.removeEventListener('click', onClick)
  }, [live, reduced])

  // dev-only handle for the headless visual checks
  useEffect(() => {
    if (!import.meta.env.DEV) return
    window.__pj = { gamma, requestSmash, ej, scroll }
    return () => {
      delete window.__pj
    }
  }, [])

  return (
    <div className="page page-projects">
      {!reduced && <EjectaOverlay tier={tier} />}
      <HeroBeat live={live} />
      <Lineup live={live} />
      <Outro />
      <NextPage current="projects" />
      <p className="tribute-note">Fan-made tribute · not affiliated with or endorsed by Marvel or Disney · all 3D artwork original</p>
    </div>
  )
}
