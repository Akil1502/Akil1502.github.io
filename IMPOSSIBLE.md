# IMPOSSIBLE.md — the "out of this world" upgrade

The client looked at the live site (https://akil1502.github.io/) and said:
**"I'm not satisfied with these results — make it look impossible, with more animations and 3D effects. It should be
out-of-the-world level design."**

The site already has: seven hero-themed pages (see HEROES.md), one persistent R3F canvas, Lenis smooth scroll,
GSAP ScrollTrigger choreography, a DOM flip-strip page transition, HUD frame, co-pilot reticle, bloom/CA/grain post.
What it lacks is the "how is this even running in a browser?" factor. This upgrade adds it — without breaking
readability, the résumé content, mobile, or 60 fps on an integrated GPU.

## Principles
1. **Big, physical, continuous.** Prefer a few huge set pieces the visitor *drives* with scroll and cursor over many
   small decorative tweens. Everything should react: scroll speed, cursor position, clicks, hovers.
2. **The world is 3D all the way through.** Depth everywhere: parallax layers, objects passing in front of and behind
   text, camera moves (via `scroll.camOffset` / `scroll.camLook`), things flying at the camera.
3. **Consequences.** Impacts shake the camera (`window.__portfolioImpulse(v)`), light floods, debris flies, glass
   cracks, the post-processing distorts. One beat at a time, then calm.
4. **Readable.** Every résumé fact stays real DOM text and is fully legible when it is at rest.
5. **Budget.** ≤ 2 ms extra GPU on desktop per effect; tier `low` (phones) keeps the idea with fewer particles and no
   heavy post; `prefers-reduced-motion` gets calm versions. Zero console errors. No new npm packages.
6. **Original art only** (HEROES.md guard-rails: no logos, film images or quotes; no invented résumé numbers).

## Global layer (shared files, one owner)
- **G1 · Shatter-portal transition.** Replace the flat flip strips with a 3D event: the screen *shatters* into
  ~30–40 glass shards (CSS 3D, clip-path polygons, perspective) that fly toward the camera and spin, while the next
  hero's colour floods in behind; the section name (HOME / ABOUT / … — keep the current title card logic and font)
  assembles from shards in 3D space with a shockwave ring; reveal = the title shards blast outward past the camera.
  In parallel the WebGL canvas fires a radial shockwave + flash. Must stay ≤ ~1.6 s and keep the controller API
  (`registerOverlay({ cover, reveal })`).
- **G2 · Velocity post-FX.** A custom `postprocessing` Effect added to `src/three/Effects.jsx`: scroll-velocity driven
  directional motion streaks + chromatic split + a hint of barrel warp; plus a **shock ripple** (screen-space
  ring distortion) whenever `scroll.impulse` spikes. Off on tier low; subtle at rest (zero distortion when still).
- **G3 · Cursor force field.** The global ember particles (`src/three/primitives/Particles.jsx`) are pushed away from
  the cursor (projected into the particle plane) with a swirl, and a faint light trail in the page accent follows
  the cursor in 3D. Touch: a ripple where the finger lands.
- **G4 · Living type.** Upgrade `src/components/SplitText.jsx` (keep its API and a11y separators) so headings are
  3D: on enter, characters assemble from depth (z, rotateX/Y) instead of only slamming; while scrolling fast,
  headings skew/stretch with scroll velocity; leaving the viewport, characters peel away in 3D. Provide a reusable
  hook (`src/fx/useMagneticTilt.js` or similar) that gives any card 3D tilt + glare + parallax depth on hover.

## Page set pieces (one owner per page, `src/pages/<id>/**` only)
- **Home · Iron Man** — *Suit-up gantry*: on load and again in the identity beat, armour pieces (pauldrons, pecs,
  ab plates — reuse/adapt the chest's own plate geometry) fly in from all around the screen, some passing in front
  of the camera, and lock onto the chest with sparks + impulse; a repulsor blast on click shoots a beam across the
  screen that bends the background; HUD rings that wrap around the chest in 3D (not flat).
- **About · Captain America** — *Shield storm*: the shield ricochets in true 3D depth (toward/away from camera),
  leaving a light trail, slicing through the timeline; at the "What I stand for" beat it splits the screen with a
  vertical sweep; star-field warp speed during fast scroll.
- **Skills · Thor** — *Storm summoning*: a vortex of storm clouds opens above as you scroll; the hammer spins up and
  a lightning bolt splits the whole page in half (bolt crosses the DOM with a screen flash); runestones levitate
  in a spiral with lightning arcs jumping between them on hover; rain reacts to the cursor.
- **Experience · Black Widow** — *Laser vault fly-through*: the camera dives through a corridor of sweeping red
  laser grids as you scroll (beams cross over the content); mission files materialise in mid-air as holographic
  dossiers that decrypt; batons crackle with arcs that jump to the cursor.
- **Projects · Hulk** — *Smash*: each project lands with the whole ground shattering, rock debris flying AT the
  camera (some chunks pass in front of the text and out of frame), dust shockwaves, gamma light pulsing through
  cracks; scroll fast → the ground heaves.
- **Certifications · Doctor Strange** — *Mirror dimension*: the background folds and kaleidoscopes as you scroll
  (shader), the city-like grid bends around the content, spell circles fly in from depth to frame each
  certification, sling-ring sparks orbit the cursor.
- **Contact · Avengers** — *Assemble*: portals tear open all around the screen edges (orange spark rings in depth),
  each hero token flies out of its portal toward the camera and lands in formation with an impact; final
  "LET'S ASSEMBLE" is a 3D extruded title that the camera pushes through.

## Verification (every owner)
Dev server: http://127.0.0.1:5180 (already running; never start/kill servers).
`node scripts/shoot.mjs http://127.0.0.1:5180 desktop <pageIds> 6` and `… mobile …` → `shots/`; for the home page
`node scripts/shoot-cp.mjs <label>` shoots the Home beats. Read the PNGs critically, iterate ≥ 3 rounds. Software
WebGL is slow: a black frame right after a jump is usually a shader compile — re-shoot before debugging. Finish with
`npx vite build --outDir dist-check-<id> --emptyOutDir` passing, then delete the folder. Never run git.
