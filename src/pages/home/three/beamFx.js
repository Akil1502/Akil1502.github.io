import * as THREE from 'three'

// The repulsor beam's footprint on screen, shared by every background shader that bends around it (the hangar wall,
// the smoke). Coordinates are aspect-corrected NDC (x · aspect, y) so the lens is round on screen. Unibeam writes them
// every frame while a shot is alive; resetBeamFx() on unmount.
export const beamFx = {
  uBeamA: { value: new THREE.Vector2(0, 0) }, // muzzle
  uBeamB: { value: new THREE.Vector2(0, 0) }, // current beam head
  uBeamK: { value: 0 }, // lens strength + beam light (0 = no shot)
  uBeamWave: { value: 0 }, // travelling shock ring amplitude
  uBeamAge: { value: 9 }, // seconds since the shot
  uAspect: { value: 1 },
}

export function resetBeamFx() {
  beamFx.uBeamK.value = 0
  beamFx.uBeamWave.value = 0
  beamFx.uBeamAge.value = 9
}

// beamBend(p): p in aspect-corrected NDC. xy = displacement (same units) to add to the background pattern lookup —
// the background is shoved away from the beam (a gravitational-lens bulge) and a ring of distortion travels outward
// from it; z = how much beam light falls on that spot.
export const beamBendGLSL = /* glsl */ `
uniform vec2 uBeamA; uniform vec2 uBeamB; uniform float uBeamK; uniform float uBeamWave; uniform float uBeamAge; uniform float uAspect;
vec3 beamBend(vec2 p) {
  if (uBeamK + uBeamWave < 0.002) return vec3(0.0);
  vec2 ab = uBeamB - uBeamA;
  float h = clamp(dot(p - uBeamA, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
  vec2 q = p - (uBeamA + ab * h);
  float d = length(q);
  vec2 n = q / max(d, 1e-4);
  float lens = uBeamK * 0.16 * exp(-d * d * 9.0) * smoothstep(0.0, 0.05, d);
  float r = 0.04 + uBeamAge * 1.5;
  float ring = exp(-pow((d - r) * 6.0, 2.0));
  float wave = uBeamWave * 0.09 * ring;
  float light = uBeamK * exp(-d * d * 45.0) + uBeamWave * 0.18 * ring;
  return vec3(-n * (lens + wave), light);
}
`
