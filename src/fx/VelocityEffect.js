import { Effect, EffectAttribute } from 'postprocessing'
import { Color, Uniform, Vector4 } from 'three'
import { scroll } from '../three/scrollStore'
import { fx, fxNow, fireShock, recentPointerDown } from './fxState'
import { pageById, PAGES } from '../data/heroes'

// G2 · Velocity post-FX. One convolution effect that owns every screen-space distortion of the site:
//  - scroll-velocity motion streaks (directional multi-tap blur along the scroll axis) + chromatic split
//    + a hint of barrel warp — exactly zero at rest (the shader takes a cheap early path);
//  - shock ripples: up to 4 expanding push/pull rings with a light front and a chroma split across the ring,
//    fired by fireShock() and automatically by any spike of scroll.impulse (impacts);
//  - "warp speed" radial streaks + flash for the page transition (fx.warp / fx.flash);
//  - the resting chromatic aberration the site always had (replaces the stock ChromaticAberration effect).
// It runs in the last pass AFTER bloom, so glows streak and ripple with the image.
const frag = /* glsl */ `
uniform float uVel;
uniform float uSpeed;
uniform float uWarp;
uniform float uFlash;
uniform float uRestCA;
uniform vec3 uTint;
uniform vec4 uShock[4];

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 c = uv - 0.5;
  vec2 ca = c * vec2(aspect, 1.0);
  float r2 = dot(ca, ca);

  // shock rings: a push/pull band travelling outward (derivative-of-gaussian profile) and a soft light front
  vec2 off = vec2(0.0);
  float ring = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = uShock[i];
    if (s.w > 0.001) {
      vec2 d = (uv - s.xy) * vec2(aspect, 1.0);
      float dist = length(d);
      float rad = s.z * 1.45;
      float wid = 0.045 + s.z * 0.11;
      float x = (dist - rad) / wid;
      float g = exp(-x * x);
      float life = s.w * (1.0 - smoothstep(0.1, 1.15, s.z));
      off += (d / max(dist, 1e-4)) * vec2(1.0 / aspect, 1.0) * (x * g) * life * 0.05;
      ring += g * life;
    }
  }

  float sp = uSpeed;
  float amt = sp + uWarp + ring;
  vec3 col;
  if (amt < 0.002) {
    // at rest: only the subtle radial chromatic aberration (2 extra taps on high tier, none on medium)
    if (uRestCA > 0.0) {
      vec2 o = c * uRestCA * (0.4 + r2 * 2.2);
      col = vec3(texture2D(inputBuffer, uv + o).r, inputColor.g, texture2D(inputBuffer, uv - o).b);
    } else {
      col = inputColor.rgb;
    }
  } else {
    // pincushion "speed" warp toward the edges + the ripple displacement
    float kb = sp * 0.08 + uWarp * 0.16;
    vec2 suv = 0.5 + c * (1.0 - kb * r2) + off;
    // streak vector: along the scroll axis (content moves up when scrolling down) + radial for warp speed
    vec2 streak = vec2(0.0, uVel * 0.042) + c * uWarp * 0.32;
    vec2 cad = c * (uRestCA * (0.4 + r2 * 2.2) + sp * 0.0065 + uWarp * 0.016) + (off * 0.9) + vec2(0.0, uVel * 0.003);
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < TAPS; i++) {
      float t = float(i) / float(TAPS - 1);
      float w = 1.0 - 0.82 * t;
      vec2 p = suv - streak * t;
      vec2 o = cad * (1.0 + t * 0.8);
      acc.r += texture2D(inputBuffer, p + o).r * w;
      acc.g += texture2D(inputBuffer, p).g * w;
      acc.b += texture2D(inputBuffer, p - o).b * w;
      wsum += w;
    }
    col = acc / wsum;
    // light: the shock front glows in the page accent; streaks gain a touch of energy
    col += uTint * ring * 0.16;
    col *= 1.0 + sp * 0.06 + uWarp * 0.22;
  }
  col += uTint * uFlash * (0.55 + 0.45 * clamp(1.0 - r2 * 2.0, 0.0, 1.0));
  outputColor = vec4(col, inputColor.a);
}
`

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

export class VelocityEffect extends Effect {
  constructor({ taps = 7, restCA = 0.0016 } = {}) {
    super('VelocityEffect', frag, {
      attributes: EffectAttribute.CONVOLUTION,
      defines: new Map([['TAPS', String(Math.max(2, taps | 0))]]),
      uniforms: new Map([
        ['uVel', new Uniform(0)],
        ['uSpeed', new Uniform(0)],
        ['uWarp', new Uniform(0)],
        ['uFlash', new Uniform(0)],
        ['uRestCA', new Uniform(restCA)],
        ['uTint', new Uniform(new Color(PAGES[0].theme.accent))],
        ['uShock', new Uniform([new Vector4(), new Vector4(), new Vector4(), new Vector4()])],
      ]),
    })
    this.sv = 0
    this.lastY = 0
    this.still = 0
    this.lastImpulse = 0
    this.page = null
    this.tintTarget = new Color(PAGES[0].theme.accent)
  }

  update(renderer, inputBuffer, deltaTime = 1 / 60) {
    const dt = Math.min(Math.max(deltaTime, 0), 0.05)
    const u = this.uniforms
    // scroll velocity (px / frame, smoothed by Lenis and decayed by CameraRig) → -1..1, with a dead zone so the
    // effect is exactly zero when the page is still
    // only while the page is actually moving (velocity can linger after a jump; still = exactly zero distortion)
    const y = scroll.y || 0
    if (Math.abs(y - this.lastY) > 0.5) this.still = 0
    else this.still += Math.min(deltaTime, 0.5)
    this.lastY = y
    const target = this.still > 0.15 ? 0 : clamp((scroll.velocity || 0) / 90, -1, 1)
    this.sv += (target - this.sv) * (1 - Math.exp(-Math.min(deltaTime, 0.5) * 9))
    const mag = Math.abs(this.sv)
    const speed = mag < 0.035 ? 0 : (mag - 0.035) / 0.965
    const reduced = fx.reduced
    u.get('uVel').value = reduced ? 0 : Math.sign(this.sv) * speed
    u.get('uSpeed').value = reduced ? 0 : speed

    // an impact anywhere on the site (scroll.impulse spike) sends a ripple from the click point or the centre
    const imp = scroll.impulse || 0
    if (imp > this.lastImpulse + 0.12) {
      const p = recentPointerDown(0.35)
      if (p) fireShock(p.downX / window.innerWidth, 1 - p.downY / window.innerHeight, imp)
      else fireShock(0.5, 0.5, imp)
    }
    this.lastImpulse = imp

    const now = fxNow()
    const arr = u.get('uShock').value
    for (let i = 0; i < 4; i++) {
      const s = fx.shocks[i]
      const age = now - s.t
      if (age < 0 || age > 1.2 || reduced) arr[i].set(0, 0, 0, 0)
      else arr[i].set(s.x, s.y, age, s.s)
    }

    fx.flash *= Math.exp(-dt * 5.5)
    if (fx.flash < 0.002) fx.flash = 0
    u.get('uFlash').value = reduced ? 0 : Math.min(fx.flash, 1)
    u.get('uWarp').value = reduced ? 0 : clamp(fx.warp, 0, 1.5)

    if (scroll.page !== this.page) {
      this.page = scroll.page
      this.tintTarget.set((pageById[scroll.page] || PAGES[0]).theme.accent)
    }
    u.get('uTint').value.lerp(this.tintTarget, 1 - Math.exp(-dt * 4))
  }
}
