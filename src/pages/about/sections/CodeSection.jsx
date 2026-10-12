import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { certifications } from '../../../data/resume'
import SplitText from '../../../components/SplitText'
import { TriBar, Stamp, prefersReduced } from '../parts'
import { SHIELD_EVENT, SWEEP, sweepEase, sweepTimeAt } from '../choreo'

gsap.registerPlugin(ScrollTrigger)

const anthropicCerts = certifications.filter((c) => c.issuer.startsWith('Anthropic')).map((c) => c.name)

// Principles drawn from the résumé (coding standards, collaboration, growth, AI-assisted engineering).
const ARTICLES = [
  {
    n: 'I',
    title: 'Follows coding standards',
    body: 'UI components in HTML, CSS, Bootstrap and Razor, built to the team’s coding standards — readable, reviewable, consistent.',
    tags: ['Razor', 'Bootstrap', 'Clean code'],
  },
  {
    n: 'II',
    title: 'Strong team collaborator',
    body: 'Works alongside senior engineers through sprint planning, code reviews and delivery cycles.',
    tags: ['Sprints', 'Code review', 'Delivery'],
  },
  {
    n: 'III',
    title: 'Committed to continuous growth',
    body: `From a B.Com. graduate to a Software Engineer on live enterprise portals — and still training: ${anthropicCerts.join(', ')}.`,
    tags: ['Learning', 'Certifications'],
  },
  {
    n: 'IV',
    title: 'AI-assisted engineering',
    body: 'Prompt engineering with Claude and the Windsurf IDE to speed up code review, feature delivery and day-to-day engineering workflows.',
    tags: ['Claude', 'Windsurf IDE', 'Prompting'],
  },
]

// Beat 4 — the code. A pinned stage (desktop): four articles; the SHIELD THROW ricochets card → card as
// you scroll, each strike lighting the card and stamping it CONFIRMED. Stacked on mobile.
// SPLIT SWEEP: as the stage pins, the shield slices straight down the screen (ShieldRig fires 'sweep'):
// a blade of light follows it, and the page parts along the cut — everything left of the blade slides
// down-left, everything right of it up-right — then snaps back together (SWEEP timings in choreo.js).
export default function CodeSection() {
  const root = useRef(null)
  const count = useRef(null)
  const blade = useRef(null)

  useEffect(() => {
    const el = root.current
    if (!el) return
    const ctx = gsap.context(() => {
      if (prefersReduced()) return
      gsap.fromTo(
        el.querySelectorAll('.ab-article'),
        { opacity: 0, y: 90, rotateX: -25, transformPerspective: 1000 },
        {
          opacity: 1,
          y: 0,
          rotateX: 0,
          duration: 1.1,
          stagger: 0.09,
          ease: 'expo.out',
          // trigger on the (non-sticky) section on desktop: a sticky element's measured position depends on the
          // scroll position at refresh time; on phones nothing is pinned, so the list itself is the trigger
          scrollTrigger: { trigger: window.innerWidth > 960 ? el : el.querySelector('.ab-articles'), start: window.innerWidth > 960 ? 'top 45%' : 'top 85%', once: true },
          clearProps: 'transform',
        },
      )
    }, el)
    // the split: parts of the page on either side of the cut slide apart along it, then snap back
    let cut = null
    const split = (cx) => {
      const b = blade.current
      if (!b || prefersReduced()) return
      cut?.kill()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const wide = vw > 960
      const x = Number.isFinite(cx) ? cx : vw / 2
      const parts = [el.querySelector('.ab-code-head > div'), el.querySelector('.ab-code-hud'), ...el.querySelectorAll('.ab-article')].filter(Boolean)
      const { pre, slice, hold, post } = SWEEP
      const tl = gsap.timeline({
        onStart: () => el.classList.add('is-cut'),
        onComplete: () => {
          el.classList.remove('is-cut')
          gsap.set(parts, { clearProps: '--sx,--sy,--sr' })
        },
      })
      cut = tl
      gsap.set(b, { '--bx': `${x}px` })
      // the blade: a white-hot core in a red / blue sheath, drawn top → bottom with the shield
      tl.set(b, { opacity: 1 }, pre)
      tl.fromTo(b.querySelectorAll('i'), { scaleY: 0, scaleX: 1 }, { scaleY: 1, duration: slice, ease: sweepEase }, pre)
      tl.fromTo(b.querySelector('.ab-blade-flash'), { opacity: 0 }, { keyframes: { opacity: [0, 0.55, 0.12, 0] }, duration: 0.55, ease: 'none' }, pre)
      tl.to(b.querySelectorAll('i'), { scaleX: 3.5, opacity: 0, duration: 0.55, ease: 'power2.out' }, pre + slice + hold * 0.5)
      tl.set(b, { opacity: 0 }, pre + slice + hold + 0.6)
      tl.set(b.querySelectorAll('i'), { opacity: 1, scaleX: 1, scaleY: 0 }, pre + slice + hold + 0.61)
      // every part splits the moment the blade passes its middle
      parts.forEach((p, i) => {
        const r = p.getBoundingClientRect()
        const mid = (r.top + r.height / 2) / vh
        const at = pre + slice * sweepTimeAt(Math.min(1, Math.max(0, mid)))
        const side = wide ? (r.left + r.width / 2 < x ? -1 : 1) : i % 2 ? 1 : -1
        const amt = wide ? Math.min(64, vw * 0.04) : 9
        tl.fromTo(
          p,
          { '--sx': '0px', '--sy': '0px', '--sr': '0deg' },
          { '--sx': `${side * amt}px`, '--sy': `${wide ? -side * amt * 0.32 : 0}px`, '--sr': `${wide ? side * 1.1 : 0}deg`, duration: 0.16, ease: 'power3.out' },
          at,
        )
        tl.to(p, { '--sx': '0px', '--sy': '0px', '--sr': '0deg', duration: post + 0.35, ease: 'elastic.out(1, 0.5)' }, pre + slice + hold + i * 0.02)
      })
    }
    // live ricochet counter
    const onShield = (e) => {
      const { type, key, x } = e.detail || {}
      if (type === 'sweep') {
        split(x)
        return
      }
      if ((type !== 'hit' && type !== 'mark') || !key?.startsWith('code-')) return
      requestAnimationFrame(() => {
        if (count.current) count.current.textContent = String(el.querySelectorAll('.ab-article.is-struck').length)
      })
    }
    window.addEventListener(SHIELD_EVENT, onShield)
    return () => {
      window.removeEventListener(SHIELD_EVENT, onShield)
      cut?.kill()
      ctx.revert()
    }
  }, [])

  return (
    <section ref={root} className="section ab-code" data-section="about-code" data-pin-track>
      <div className="ab-blade" ref={blade} aria-hidden="true">
        <span className="ab-blade-flash" />
        <i className="ab-blade-glow" />
        <i className="ab-blade-core" />
      </div>
      <div className="ab-code-pin" data-pin>
        <header className="ab-code-head" data-anchor="about-sweep-head">
          <div>
            <p className="ab-label mono">
              <span className="ab-label-n hero-title">03</span> The code <TriBar />
            </p>
            <SplitText
              as="h2"
              className="statement ab-title"
              aria-label="What I stand for."
              lines={[
                'What I',
                <span className="hl" key="b">
                  stand for.
                </span>,
              ]}
              start="top 80%"
            />
          </div>
          <p className="ab-code-hud mono" aria-hidden="true">
            <span>
              Ricochet <b ref={count}>0</b> / {ARTICLES.length}
            </span>
            <span className="ab-code-hud-bar">
              {ARTICLES.map((a) => (
                <i key={a.n} />
              ))}
            </span>
          </p>
        </header>

        <ol className="ab-articles" data-anchor="about-sweep">
          {ARTICLES.map((a, i) => (
            <li key={a.n} className={`ab-article ab-article--${i}`} data-hit={`code-${i}`} data-tilt>
              <div className="ab-plate" data-anchor={`about-card-${i}`} aria-hidden="true">
                <span className="ab-plate-ring" />
                <span className="ab-plate-ring ab-plate-ring--in" />
                <span className="ab-plate-flash" />
              </div>
              <span className="ab-article-n hero-title">Article {a.n}</span>
              <h3 className="ab-article-title">{a.title}</h3>
              <p className="ab-article-body">{a.body}</p>
              <ul className="ab-article-tags" aria-label="Keywords">
                {a.tags.map((t) => (
                  <li key={t} className="mono">
                    {t}
                  </li>
                ))}
              </ul>
              <Stamp className="ab-article-stamp" tone="blue">
                Confirmed
              </Stamp>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
