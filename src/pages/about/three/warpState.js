// Shared warp state for the About page: written once per frame by ShieldRig (from the scroll speed),
// read by the WarpField, the StarField and the DOM WarpOverlay so the whole page agrees on "how fast".
//   k    0..1 warp amount (0 = drifting, 1 = full jump)
//   dir  +1 flying into the page (scrolling down), -1 backing out (scrolling up)
//   mx/my  smoothed cursor (-1..1), for the tunnel bend
//   t    performance.now() of the last write (a stalled scene must never freeze streaks over the page)
export const warp = { k: 0, dir: 1, mx: 0, my: 0, t: 0 }

export function resetWarp() {
  warp.k = 0
  warp.dir = 1
  warp.mx = 0
  warp.my = 0
  warp.t = 0
}
