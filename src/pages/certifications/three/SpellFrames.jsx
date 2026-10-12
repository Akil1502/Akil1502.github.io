import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import Mandala from './Mandala'
import { useAnchor } from '../../../three/anchor'
import { cert, CERT_COUNT, castWave, isAnthropic } from '../store'
import { certifications } from '../../../data/resume'

/*
 * SPELL CIRCLES FROM DEPTH — every certification is framed by two spell circles that are *cast* at it from the far
 * end of the mirror-dimension tunnel:
 *   - a great halo (outer rings + rune band only, so nothing glows behind the text) that spirals out of the vanishing
 *     point, overshoots toward the camera, lands with an impact (shake + a light wave down the city) and tilts back
 *     into an orbit around the card
 *   - a smaller counter-rotating ring that locks around the card's round portal window a beat later
 * Once a card has been read and scrolls up past ~60% of the screen, its circles detach and fly up past the camera
 * (scroll-driven, so they come back when scrolling up). Launch is triggered by the DOM (cert.portals[i].open > 0).
 */
const Z_FAR = -46
const Z_BIG = -1.1
const Z_SMALL = -0.4
const FLY = 0.9
const C1 = 1.4
const C3 = C1 + 1

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const backOut = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 + C3 * Math.pow(x - 1, 3) + C1 * Math.pow(x - 1, 2))

function FrameSlot({ i, tier, reduced }) {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const card = useAnchor(`[data-anchor="cert-spell-${i}"]`, 0, { depth: 0, follow: 1 })
  const win = useAnchor(`[data-anchor="cert-portal-${i}"]`, 0, { depth: 0, follow: 1 })
  const bigG = useRef()
  const big = useRef()
  const smallG = useRef()
  const small = useRef()
  const S = useMemo(() => ({ launched: false, t: 0, landed: false, hov: 0 }), [])
  const side = i % 2 ? 1 : -1 // odd cards sit on the right
  const green = !isAnthropic(certifications[i].issuer)
  const withSmall = tier !== 'low'

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05)
    const A = card.current
    const Wn = win.current
    const P = cert.portals[i]
    if (!S.launched && P.open > 0.01) {
      S.launched = true
      S.t = reduced ? 10 : 0
    }
    const on = S.launched && A.ok
    if (bigG.current) bigG.current.visible = false
    if (smallG.current) smallG.current.visible = false
    if (!on) return
    S.t += dt
    S.hov += ((cert.hover === i ? 1 : 0) - S.hov) * (1 - Math.pow(0.01, dt))
    const camZ = camera.position.z
    const cx = camera.position.x
    const cy = camera.position.y
    const mobile = size.width < 960
    // 0 = card centre at the bottom edge of the screen, 1 = at the top edge
    const yN = 1 - A.screenY / size.height
    const depart = reduced ? 0 : smooth(0.74, 1.35, yN)
    // a departing circle flips edge-on and fades as it rushes up past the camera (never parks over the next card)
    const leave = 1 - smooth(0.12, 0.7, depart)

    // ---- the great halo ----
    const k1 = clamp01(S.t / FLY)
    const e1 = backOut(k1)
    if (!S.landed && k1 > 0.55 && e1 >= 1) {
      S.landed = true
      if (!reduced) {
        window.__portfolioImpulse?.(0.28)
        castWave(0.95)
        cert.flashOrange = Math.max(cert.flashOrange, 0.65)
      }
    }
    if (bigG.current && big.current) {
      const g = bigG.current
      const kz = (camZ - Z_BIG) / camZ
      const rx = cx + (A.x - cx) * kz
      const ry = cy + (A.y - cy) * kz
      // spiral out of the vanishing point along the tunnel
      const sw = (1 - e1) * 1.7 * side
      const fx = rx * 0.06
      const fy = ry * 0.06
      const px = fx + (rx - fx) * e1
      const py = fy + (ry - fy) * e1
      const cs = Math.cos(sw)
      const sn = Math.sin(sw)
      const z = Z_FAR + (Z_BIG - Z_FAR) * e1 + depart * 9
      g.position.set(px * cs - py * sn, px * sn + py * cs, z)
      const rWorld = (A.w * (mobile ? 0.6 : 0.56) + A.h * 0.05) * kz
      g.scale.setScalar(rWorld * (1 + S.hov * 0.04))
      const tilt = smooth(0.45, 1, k1)
      g.rotation.set(-1.02 * tilt - depart * 0.5, side * 0.32 * tilt, 0)
      big.current.userData.speed = (0.16 + (1 - k1) * 6 + depart * 2.2 + S.hov * 0.5) * -side
      const fadeIn = smooth(Z_FAR, Z_FAR + 12, z)
      const fadeOut = 1 - smooth(3.5, 8.6, z)
      const inten = (0.32 + (1 - k1) * 0.55 + S.hov * 0.22 + cert.flashOrange * 0.2) * fadeIn * fadeOut * leave
      const u = big.current.material.uniforms
      u.uInner.value = 0.05 // nothing bright behind the card copy
      u.uIntensity.value = inten
      u.uReveal.value = 0.3 + 0.7 * smooth(0, 0.7, k1)
      g.visible = inten > 0.004 && z < 9.2
    }

    // ---- the window ring ----
    if (withSmall && smallG.current && small.current && Wn.ok) {
      const g = smallG.current
      const k2 = clamp01((S.t - 0.16) / FLY)
      const e2 = backOut(k2)
      const kz = (camZ - Z_SMALL) / camZ
      const rx = cx + (Wn.x - cx) * kz
      const ry = cy + (Wn.y - cy) * kz
      const sw = -(1 - e2) * 2.2 * side
      const fx = rx * 0.05
      const fy = ry * 0.05
      const px = fx + (rx - fx) * e2
      const py = fy + (ry - fy) * e2
      const cs = Math.cos(sw)
      const sn = Math.sin(sw)
      const z = Z_FAR + (Z_SMALL - Z_FAR) * e2 + depart * 8
      g.position.set(px * cs - py * sn, px * sn + py * cs, z)
      g.scale.setScalar(Wn.h * 0.5 * 1.42 * kz * (1 + S.hov * 0.08))
      g.rotation.set(depart * 1.2, -side * 0.18, 0)
      small.current.userData.speed = (0.3 + (1 - k2) * 7 + S.hov * 1.4) * side
      const fadeIn = smooth(Z_FAR, Z_FAR + 12, z)
      const fadeOut = 1 - smooth(3.5, 8.6, z)
      const inten = k2 <= 0 ? 0 : (0.3 + (1 - k2) * 0.6 + S.hov * 0.35 + cert.flashOrange * 0.15) * fadeIn * fadeOut * leave
      const u = small.current.material.uniforms
      u.uInner.value = 0
      u.uIntensity.value = inten
      u.uReveal.value = 0.25 + 0.75 * smooth(0, 0.8, k2)
      g.visible = inten > 0.004 && z < 9.2
    }
  })

  return (
    <>
      <group ref={bigG} visible={false}>
        <Mandala ref={big} radius={1} seed={30 + i * 5} cells={64 + i * 6} detail={0} speed={0.16} intensity={0} reveal={0} />
      </group>
      {withSmall ? (
        <group ref={smallG} visible={false}>
          <Mandala ref={small} radius={1} color={green ? '#38f29a' : '#ffa63d'} hot={green ? '#e6fff2' : '#fff1c9'} seed={50 + i * 7} cells={40 + i * 4} detail={0} speed={0.3} intensity={0} reveal={0} />
        </group>
      ) : null}
    </>
  )
}

export default function SpellFrames({ tier = 'high' }) {
  const reduced = useMemo(() => (typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false), [])
  return (
    <>
      {Array.from({ length: CERT_COUNT }, (_, i) => (
        <FrameSlot key={i} i={i} tier={tier} reduced={reduced} />
      ))}
    </>
  )
}
