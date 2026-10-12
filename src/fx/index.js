// Global FX layer — public helpers for pages.
//   useMagneticTilt / <Tilt>  3D hover tilt + glare + parallax depth for any card
//   data-tilt (TiltManager)   the same, declaratively: <article data-tilt> / data-tilt="soft|strong"
//   fireShock / fireShockAt   screen-space shock ripple (post-FX ring + ember burst) — also window.__portfolioShock
//   fx                        shared FX state (pointer, warp, flash) — read-only for pages
export { useMagneticTilt, attachTilt } from './useMagneticTilt'
export { default as Tilt } from './Tilt'
export { fx, fireShock, fireShockAt } from './fxState'
