// Tiny mutable bus between the Skills DOM (SkillsPage) and its 3D storm (SkillsScene). Read in rAF / useFrame
// loops only, never through React state.
//   storm.hover    DOM -> 3D  stone index (0..12) under the pointer / focus, -1 when none
//   storm.feature  DOM -> 3D  stone the page is currently "about" (last skill card scrolled in); setFeature()
//                             also notifies DOM listeners (the rune-lock readout)
//   storm.queue    DOM -> 3D  pending LIGHTNING STRIKES { target, power } (target: stone index, -1 = sky -> hammer)
//   storm.flash    3D -> DOM  callback(power) fired by every strike that lands: the DOM white flash
//   storm.charge   3D -> DOM  0..1 hammer charge (drives the HUD charge readout)
//   storm.screen   3D -> DOM  projected screen px of the hammer head / grip (HUD callouts), the vortex eye
//                             (ex, ey) + current beat value
//   storm.heroP    DOM -> 3D  0..1 progress through the pinned hero run (spin-up -> THE SPLIT -> aftermath)
//   storm.split    DOM -> 3D  0..1 how far the two halves of the page have been blown apart
//   storm.splitSeq DOM -> 3D  bumps on every page-splitting strike (the scene answers with flash, shock, debris)
//   storm.weldSeq  DOM -> 3D  bumps when the halves weld back together (scrolling back up)
//   storm.hover3d  3D -> DOM  stone under the pointer in the 3D spiral (-1 none); mirrors into storm.hover
export const storm = {
  hover: -1,
  feature: -1,
  queue: [],
  flash: null,
  charge: 0,
  lastStrike: -1,
  screen: null,
  heroP: 0,
  split: 0,
  splitSeq: 0,
  splitLoud: false,
  weldSeq: 0,
  hover3d: -1,
}

// hero run thresholds (HeroSplit cuts the page at SPLIT_AT, welds it back below WELD_AT)
export const SPLIT_AT = 0.5
export const WELD_AT = 0.38

const listeners = new Set()

export function onFeature(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function setFeature(i) {
  if (storm.feature === i) return
  storm.feature = i
  listeners.forEach((fn) => fn(i))
}

export function setHover(i) {
  storm.hover = i
  listeners.forEach((fn) => fn(i >= 0 ? i : storm.feature))
}

// (`at` lets the scene drop strikes that waited too long: a jump past ten cards must not keep the sky strobing
// for seconds after the cards are gone)
export function callStrike(target, power = 1) {
  if (storm.queue.length < 24) storm.queue.push({ target, power, at: performance.now() })
}

export function resetStorm() {
  storm.hover = -1
  storm.feature = -1
  storm.queue.length = 0
  storm.charge = 0
  storm.lastStrike = -1
  storm.heroP = 0
  storm.split = 0
  storm.hover3d = -1
}
