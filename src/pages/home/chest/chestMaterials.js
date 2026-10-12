// Materials for the armoured chest. All armour materials share one patch (and therefore one shader program per
// material class): the radial nanotech reveal (discard + hot forming edge), the diagnostic scan band and the
// exploded-view offset (aExp) — so the whole suit is a handful of draw calls. The under-suit adds the cyan seam glow
// (energy pulsing outward from the reactor through every panel gap) and the circuitry traces for the exploded view.
import * as THREE from 'three'
import { armorUniforms } from '../three/armor.js'
import { chestDelayGLSL, NANO_D, NANO_F, REACTOR, ASM_D, ASM_F, ASM_END } from './chestField.js'

export const chestUniforms = {
  uExplode: { value: 0 },
  uPower: { value: 0 }, // seam glow (lamp strike × hover/blink flare)
  uRim: { value: 1 }, // silhouette rim (follows the stage's light level)
  uAsm: { value: ASM_END }, // SUIT-UP GANTRY progress (0 = every plate off-screen … 1 = all locked … ASM_END = cooled)
  uRattle: { value: 0 }, // scroll-speed rattle of the plates
  uCursor: { value: new THREE.Vector3(0, 0, 9) }, // cursor ray at the chest (armour space): plates near it lift away
  uPush: { value: 0 },
  uUnderGlow: { value: 0 }, // the under-suit's circuitry runs live while the gantry bolts the plates on
}

// SUIT-UP GANTRY flight (vertex stage). Every armour piece carries aFly (xyz = world-space start vector, w = launch
// order, −1 = static under-suit / socket) and aPiv (xyz = pivot, w = spin seed, +2 = start vector is relative to the
// camera). In flight a piece spins down while it swoops from its start to a staging point out along its explode vector
// (ease-out; camera-born pieces ease in-out so they linger in front of the lens), holds, then slams home (ease-in).
// Before launch its vertices collapse outside the clip volume (no fragments at all). Rigid: offsets are taken at the
// pivot. Past ASM_END the whole thing is one uniform branch.
const f3 = (v) => v.toFixed(4)
const flyGLSL = /* glsl */ `
attribute vec4 aFly;
attribute vec4 aPiv;
uniform float uAsm;
varying float vStatic;
varying float vHeat;
mat3 flyRotAxis(vec3 a, float ang) {
  float s = sin(ang); float c = cos(ang); float oc = 1.0 - c;
  return mat3(oc*a.x*a.x + c, oc*a.x*a.y + a.z*s, oc*a.z*a.x - a.y*s,
              oc*a.x*a.y - a.z*s, oc*a.y*a.y + c, oc*a.y*a.z + a.x*s,
              oc*a.z*a.x + a.y*s, oc*a.y*a.z - a.x*s, oc*a.z*a.z + c);
}
struct Fly { float on; float ea; float stage; float heat; mat3 R; };
Fly chestFly() {
  Fly f;
  f.on = 0.0; f.ea = 1.0; f.stage = 0.0; f.heat = 0.0; f.R = mat3(1.0);
  if (aFly.w < 0.0 || uAsm >= ${f3(ASM_END)}) return f;
  float fk = (uAsm - aFly.w * ${f3(ASM_D)}) / ${f3(ASM_F)};
  float k = clamp(fk, 0.0, 1.0);
  float ka = clamp(k / 0.7, 0.0, 1.0);
  bool camP = aPiv.w >= 2.0;
  float seed = fract(aPiv.w);
  f.on = 1.0;
  f.ea = camP ? ka * ka * (3.0 - 2.0 * ka) : 1.0 - pow(1.0 - ka, 3.0);
  float kb = clamp((k - 0.76) / 0.24, 0.0, 1.0);
  f.stage = 1.0 - kb * kb * kb;
  float om = 1.0 - f.ea;
  vec3 ax = normalize(vec3(sin(seed * 37.0), cos(seed * 53.0), sin(seed * 91.0 + 1.3)) + 0.001);
  f.R = flyRotAxis(ax, om * om * (camP ? 1.6 : 3.0 + seed * 6.0));
  float since = (fk - 1.0) * ${f3(ASM_F)};
  f.heat = om * 0.3 + (since >= 0.0 ? exp(-since * 14.0) * 1.7 : 0.0);
  return f;
}
vec3 chestFlyOffset(Fly f) {
  if (f.on < 0.5 || f.ea >= 1.0) return vec3(0.0);
  vec3 pivW = (modelMatrix * vec4(aPiv.xyz, 1.0)).xyz;
  vec3 path = (aPiv.w >= 2.0 ? cameraPosition : pivW) + aFly.xyz - pivW;
  vec3 bow = normalize(cross(path, vec3(0.0, 0.0, 1.0)) + vec3(0.0, 0.001, 0.0));
  float side = fract(aPiv.w) > 0.5 ? 1.0 : -1.0;
  // far pieces swoop in on a bowed path; camera-born ones fly almost straight, so they cross the frame (not leave it)
  float bowK = aPiv.w >= 2.0 ? 0.025 : 0.16;
  return path * (1.0 - f.ea) + bow * side * length(path) * bowK * sin(3.14159 * f.ea);
}
bool chestUnlaunched() { return aFly.w >= 0.0 && uAsm <= aFly.w * ${f3(ASM_D)}; }
`

const R3 = `vec3(${REACTOR.map((v) => v.toFixed(3)).join(', ')})`

// The reactor's point light sits a hand's width in front of the chest: its irradiance on the plates round the
// socket is ~100× the key light, which bleached them white and drowned them in bloom. A soft knee on every point
// light's irradiance keeps the rim lights as they are (they sit well below the knee) and compresses only that
// near-field blow-out — the heart still lights the plates round it, but they stay red / gold and readable.
const kneeGLSL = /* glsl */ `
vec3 chestKnee(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  if (m <= 1.6) return c;
  float k = 1.6 + (m - 1.6) / (1.0 + (m - 1.6) / 1.4);
  return c * (k / m);
}`
const lightsKnee = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getPointLightInfo( pointLight, geometryPosition, directLight );',
  'getPointLightInfo( pointLight, geometryPosition, directLight );\n\t\tdirectLight.color = chestKnee( directLight.color );',
)

// shared by the lit armour and the glow parts: explode (diagnostic) + gantry staging + cursor lift + scroll rattle
const offsetGLSL = /* glsl */ `
vec3 chestOffset(Fly fly) {
  float brth = 1.0 + 0.045 * sin(uTime * 1.6 + aExp.w * 6.2832) * uExplode;
  vec3 dc = aPiv.xyz - uCursor;
  float lift = uPush * exp(-dot(dc, dc) * 4.0);
  float rat = uRattle * (0.6 + 0.4 * sin(uTime * 41.0 + aExp.w * 37.0));
  return aExp.xyz * (uExplode * brth + fly.stage * 1.35 + lift + rat);
}`
const vertPatch = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
attribute vec4 aExp;
attribute float aSeam;
uniform float uExplode;
uniform float uTime;
uniform float uRattle;
uniform vec3 uCursor;
uniform float uPush;
varying vec3 vHelm;
varying vec3 vObjN;
varying float vSeam;
${flyGLSL}
${offsetGLSL}`,
    )
    .replace(
      '#include <beginnormal_vertex>',
      `Fly fly = chestFly();
vec3 objectNormal = fly.R * vec3( normal );
#ifdef USE_TANGENT
vec3 objectTangent = fly.R * vec3( tangent.xyz );
#endif`,
    )
    .replace(
      '#include <begin_vertex>',
      `vec3 transformed = fly.R * (position - aPiv.xyz) + aPiv.xyz;
vHelm = position;
vObjN = normal;
vSeam = aSeam;
vStatic = aFly.w < 0.0 ? 1.0 : 0.0;
vHeat = fly.heat;
transformed += chestOffset(fly);`,
    )
    .replace(
      '#include <project_vertex>',
      `vec4 mvPosition = modelMatrix * vec4( transformed, 1.0 );
mvPosition.xyz += chestFlyOffset(fly);
mvPosition = viewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
if (chestUnlaunched()) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`,
    )
}

function patchChest(mat, { under = false, gold = false, key }) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, armorUniforms, chestUniforms)
    vertPatch(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHelm;
varying vec3 vObjN;
varying float vSeam;
varying float vStatic;
varying float vHeat;
uniform float uReveal; uniform float uScanY; uniform float uScanAmt; uniform float uTime;
uniform float uExplode; uniform float uPower; uniform float uRim; uniform float uUnderGlow;
uniform vec3 uHot; uniform vec3 uCyan;
${gold ? 'uniform vec3 uGoldTint;' : ''}
float chestHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${kneeGLSL}
${chestDelayGLSL}`,
      )
      .replace('#include <lights_fragment_begin>', lightsKnee)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float nanoVis = uReveal - (chestDelay(vHelm) * ${NANO_D.toFixed(3)} + ${NANO_F.toFixed(3)});
// the under-suit + socket are built by the nanites; the gantry plates ignore the nanite field
if (vStatic > 0.5 && nanoVis < 0.0) discard;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float nanoEdge = (1.0 - smoothstep(0.0, 0.07, nanoVis)) * vStatic;
totalEmissiveRadiance += uHot * nanoEdge * nanoEdge * 3.2;
// gantry heat: a faint re-entry glow in flight, then the white-hot flash of the lock cooling to orange
totalEmissiveRadiance += mix(uHot, vec3(1.0, 0.86, 0.62), clamp(vHeat - 1.0, 0.0, 1.0)) * vHeat * 0.62;
float scan = exp(-pow((vHelm.y - uScanY) * 16.0, 2.0)) * uScanAmt;
totalEmissiveRadiance += uCyan * scan * 1.6;
// seam light: plate side walls (only visible inside the panel gaps) glow, pulsing outward from the reactor
float rd = length((vHelm - ${R3}) * vec3(1.0, 0.92, 0.6));
float pulse = 0.55 + 0.45 * sin(uTime * 2.3 - rd * 8.0);
totalEmissiveRadiance += uCyan * vSeam * uPower * (1.0 - 0.7 * uExplode) * pulse * (1.5 - 1.15 * smoothstep(0.15, 1.35, rd)) * 1.15;
${
  under
    ? ''
    : `// product-shot rim: a thin fresnel line that traces the silhouette — warm on the left, cool on the right, gold
// from above — so the armour separates from the dark stage whichever way it turns
float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.5);
vec3 rimC = mix(vec3(1.0, 0.32, 0.18), vec3(0.55, 0.9, 1.0), smoothstep(-0.5, 0.5, normal.x));
rimC = mix(rimC, vec3(1.0, 0.78, 0.42), smoothstep(0.2, 0.9, normal.y) * 0.6);
totalEmissiveRadiance += rimC * rimF * uRim * 0.55;`
}
${
  under
    ? `
// circuit traces (PCB style): every cell of a grid links its centre to the neighbours whose shared edge is "on"
// (hashed per edge, so a trace always continues into the next cell); dead ends get a round pad. Projected on the
// plane facing the surface; anti-aliased with fwidth.
vec2 q = (abs(vObjN.x) > abs(vObjN.z) ? vHelm.zy : vHelm.xy) * 11.0;
vec2 cc = floor(q);
vec2 f = fract(q) - 0.5;
float eR = step(0.5, chestHash(cc + vec2(0.5, 0.0)));
float eL = step(0.5, chestHash(cc - vec2(0.5, 0.0)));
float eU = step(0.5, chestHash(cc + vec2(0.0, 0.5)));
float eD = step(0.5, chestHash(cc - vec2(0.0, 0.5)));
float dT = 9.0;
dT = min(dT, mix(9.0, length(vec2(min(f.x, 0.0), f.y)), eR));
dT = min(dT, mix(9.0, length(vec2(max(f.x, 0.0), f.y)), eL));
dT = min(dT, mix(9.0, length(vec2(f.x, min(f.y, 0.0))), eU));
dT = min(dT, mix(9.0, length(vec2(f.x, max(f.y, 0.0))), eD));
float links = eR + eL + eU + eD;
float pad = links == 1.0 ? abs(length(f) - 0.13) : 9.0;
float aaT = fwidth(q.x) + fwidth(q.y);
float trace = 1.0 - smoothstep(0.045, 0.045 + aaT, min(dT, pad));
float tp = 0.55 + 0.45 * sin(uTime * 3.0 - rd * 6.0);
float forming = (1.0 - smoothstep(0.0, 0.22, nanoVis)) * vStatic;
totalEmissiveRadiance += uCyan * trace * max(max(uExplode, forming * 0.8), uUnderGlow * 0.6) * tp * 1.5;`
    : ''
}`,
      )
    if (gold) {
      shader.uniforms.uGoldTint = mat.userData.goldTint
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `{
  float gLum = dot(reflectedLight.directSpecular, vec3(0.2126, 0.7152, 0.0722));
  reflectedLight.directSpecular = mix(reflectedLight.directSpecular, gLum * uGoldTint, 0.85);
}
#include <aomap_fragment>`,
      )
    }
  }
  if (gold) {
    const c = mat.color // linear working space
    const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722
    mat.userData.goldTint = { value: new THREE.Vector3(c.r / lum, c.g / lum, c.b / lum) }
  }
  mat.customProgramCacheKey = () => key
  return mat
}

// unlit glow parts (vent slits, socket ring, neck seal): dark glass when off, hot cyan-white when powered
function makeGlowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...armorUniforms,
      ...chestUniforms,
      uLevel: { value: 0 },
      uColor: { value: new THREE.Color('#9ff4ff') },
    },
    vertexShader: /* glsl */ `
attribute vec4 aExp;
uniform float uExplode; uniform float uTime;
uniform float uRattle; uniform vec3 uCursor; uniform float uPush;
varying vec3 vHelm;
${flyGLSL}
${offsetGLSL}
void main() {
  vHelm = position;
  Fly fly = chestFly();
  vStatic = aFly.w < 0.0 ? 1.0 : 0.0;
  vHeat = fly.heat;
  vec3 p = fly.R * (position - aPiv.xyz) + aPiv.xyz + chestOffset(fly);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  wp.xyz += chestFlyOffset(fly);
  gl_Position = projectionMatrix * viewMatrix * wp;
  if (chestUnlaunched()) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uReveal; uniform float uLevel; uniform vec3 uColor;
varying vec3 vHelm;
varying float vStatic;
varying float vHeat;
${chestDelayGLSL}
void main() {
  float nv = uReveal - (chestDelay(vHelm) * ${NANO_D.toFixed(3)} + ${NANO_F.toFixed(3)});
  if (vStatic > 0.5 && nv < 0.0) discard;
  vec3 col = vec3(0.012, 0.018, 0.026) + uColor * uLevel + vec3(1.0, 0.6, 0.25) * vHeat * 0.6;
  gl_FragColor = vec4(col, 1.0);
}`,
    toneMapped: false,
  })
}

// NANOTECH swarm with a radial path: plates burst forward out of the reactor face, fan out and settle onto their
// target from the surface normal. Motion lives entirely in the vertex shader (instanced attributes).
function makeNaniteMaterial() {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0.85, roughness: 0.3, envMapIntensity: 1.5 })
  const uni = { uSource: { value: new THREE.Vector3(0, 0.32, 0) } }
  mat.userData.uni = uni
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, armorUniforms, uni)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aTarget; attribute vec3 aNormalT; attribute vec4 aRand;
uniform float uReveal; uniform vec3 uSource; uniform float uTime;
varying float vFly; varying float vHue;
mat3 rotAxis(vec3 a, float ang) {
  float s = sin(ang); float c = cos(ang); float oc = 1.0 - c;
  return mat3(oc*a.x*a.x + c, oc*a.x*a.y + a.z*s, oc*a.z*a.x - a.y*s,
              oc*a.x*a.y - a.z*s, oc*a.y*a.y + c, oc*a.y*a.z + a.x*s,
              oc*a.z*a.x + a.y*s, oc*a.y*a.z - a.x*s, oc*a.z*a.z + c);
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `float nk = (uReveal - aRand.x * ${NANO_D.toFixed(3)}) / ${NANO_F.toFixed(3)};
float kk = clamp(nk, 0.0, 1.0);
float ke = kk * kk * (3.0 - 2.0 * kk);
vec3 nN = normalize(aNormalT);
vec3 refA = abs(nN.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
vec3 tT = normalize(cross(refA, nN));
vec3 bB = cross(tT, nN);
mat3 nanoRot = mat3(tT, nN, bB) * rotAxis(normalize(aRand.yzw - 0.5 + 0.001), (1.0 - ke) * (5.0 + aRand.y * 9.0));
vec3 objectNormal = nanoRot * vec3(normal);`,
      )
      .replace(
        '#include <begin_vertex>',
        `float sc = smoothstep(0.0, 0.06, nk) * (1.0 - smoothstep(1.0, 1.1, nk));
vec3 toT = aTarget - uSource;
vec3 dT = normalize(toT + vec3(0.0, 0.0, 0.001));
// a short hop out of the reactor face, then a skim just above the body to the landing point: the swarm reads as a
// sheet of plates flowing outwards over the chest (not a cloud thrown at the camera)
vec3 P0 = uSource + (aRand.yzw - 0.5) * vec3(0.1, 0.1, 0.03);
vec3 P1 = uSource + dT * (0.14 + aRand.w * 0.16) + vec3(0.0, 0.0, 0.16 + aRand.y * 0.14);
vec3 P2 = aTarget + nN * (0.08 + aRand.w * 0.1) + dT * 0.04;
vec3 P3 = aTarget + nN * 0.006;
float it = 1.0 - ke;
vec3 path = it*it*it*P0 + 3.0*it*it*ke*P1 + 3.0*it*ke*ke*P2 + ke*ke*ke*P3;
float mid = sin(3.14159 * kk);
path += vec3(sin(uTime * 3.1 + aRand.y * 20.0), cos(uTime * 2.7 + aRand.z * 17.0), sin(uTime * 2.3 + aRand.w * 13.0)) * 0.025 * mid;
vec3 transformed = nanoRot * (position * sc * (1.0 + mid * 0.25)) + path;
vFly = mid;
vHue = aRand.z;`,
      )
    // (the same soft knee as the plates: the nanites hop out right next to the reactor's point light, which would
    // otherwise blow the fresh swarm out into a white blob)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFly; varying float vHue;\n${kneeGLSL}`)
      .replace('#include <lights_fragment_begin>', lightsKnee)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += mix(vec3(1.0, 0.55, 0.18), vec3(0.4, 0.85, 1.0), step(0.72, vHue)) * pow(vFly, 3.0) * 0.32;`,
      )
  }
  mat.customProgramCacheKey = () => 'chest-nanites'
  return mat
}

function makeChestMaterials(tier) {
  const hi = tier !== 'low'
  const Phys = hi ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial
  const cc = (c, r) => (hi ? { clearcoat: c, clearcoatRoughness: r } : {})
  // candy-apple red: a deep metallic red base under a mirror-glossy lacquer
  const red = new Phys({ color: '#a50b15', metalness: 0.7, roughness: 0.3, envMapIntensity: 1.45, ...cc(1, 0.05) })
  // polished gold
  const gold = new Phys({ color: '#d39a47', metalness: 1, roughness: 0.3, envMapIntensity: 1.08, ...cc(0.3, 0.14) })
  // dark titanium gunmetal (collarbones, lat slats, belt, gorget)
  const gun = new Phys({ color: '#4c515b', metalness: 0.94, roughness: 0.26, envMapIntensity: 1.35, ...cc(0.4, 0.18) })
  // turned chrome (socket lip, bolts)
  const chrome = new Phys({ color: '#c9ced6', metalness: 1, roughness: 0.14, envMapIntensity: 1.7, ...cc(0.2, 0.1) })
  // the under-suit: dark gunmetal, seen only in the panel gaps (its circuitry lights up in the suit-up / diagnostic)
  const under = new THREE.MeshStandardMaterial({ color: '#16181d', metalness: 0.8, roughness: 0.42, envMapIntensity: 0.7 })
  const key = hi ? 'chest-armor-hi' : 'chest-armor-lo'
  for (const m of [red, gun, chrome]) patchChest(m, { key })
  patchChest(gold, { gold: true, key: key + '-gold' })
  patchChest(under, { under: true, key: 'chest-under' })
  return { red, gold, gun, chrome, under, glow: makeGlowMaterial(), nanites: makeNaniteMaterial() }
}

// Session cache (like the shared armour materials): compiled programs survive a round trip to another page.
const cache = new Map()
export function getChestMaterials(tier) {
  const k = tier === 'low' ? 'low' : 'hi'
  if (!cache.has(k)) cache.set(k, makeChestMaterials(tier))
  return cache.get(k)
}
