// Shared one-shot FX schedulers for the contact director (no allocations: every pool is a ring buffer).
import { SHOCKS } from './Portals'
import { BURSTS } from './Bursts'

// Schedules a camera-facing shockwave ring (`at` may be in the future: it starts then).
export function fireShock(d, at, x, y, z, size, color, dur = 1.1) {
  const s = d.shocks[d.shockNext]
  d.shockNext = (d.shockNext + 1) % SHOCKS
  s.x = x
  s.y = y
  s.z = z
  s.size = size
  s.at = at
  s.dur = dur
  if (s.color !== color) {
    s.color = color
    s.dirty = true
  }
}

// Schedules an impact spark burst: hot streaks thrown out of the impact point, a share of them straight at the lens.
export function fireBurst(d, at, x, y, z, color, power = 1) {
  if (d.lite) return
  const b = d.bursts[d.burstNext]
  d.burstNext = (d.burstNext + 1) % BURSTS
  b.x = x
  b.y = y
  b.z = z
  b.at = at
  b.power = power
  if (b.color !== color) {
    b.color = color
    b.dirty = true
  }
}

// Floods the scene with one decaying burst of coloured light at the impact point.
export function fireFlash(d, at, x, y, z, color, amt = 1) {
  const f = d.flash
  f.x = x
  f.y = y
  f.z = z
  f.at = at
  f.amt = amt
  if (f.color !== color) {
    f.color = color
    f.dirty = true
  }
}
