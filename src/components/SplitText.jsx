import { Children, Fragment, cloneElement, isValidElement, useLayoutEffect, useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { registerLivingType } from '../fx/livingType'
import { isTransitioning, onTransition } from '../transition/controller'

gsap.registerPlugin(ScrollTrigger)

// Living 3D type. Splits text into lines (array of strings / elements) → words → characters and animates them:
//  - enter: characters assemble out of depth (z, rotateX/Y, scattered) into the line, staggered;
//  - fast scroll: lines skew / stretch with the scroll velocity; leaving through the top, characters peel off in
//    3D (both driven by src/fx/livingType.js and eased back to flat at rest, so the text is readable when still).
// <SplitText as="h2" lines={['Enterprise', <span className="hl">Systems</span>]} mode="lines" />
// <SplitText as="p" text="..." mode="words" />
// Wrapper elements inside `lines` (e.g. <span className="hl">) are kept; only their text is split.
// A11y: textContent is unchanged (spaces stay real text, lines are separated by ' '); headings also get an
// aria-label with the plain text and the per-character spans are hidden from assistive tech.
const HEADING = /^h[1-6]$/i
const rnd = (i, k) => {
  const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453
  return s - Math.floor(s)
}

function plainText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(plainText).join('')
  if (isValidElement(node)) return plainText(node.props.children)
  return ''
}

function countChars(node) {
  if (node == null || typeof node === 'boolean') return 0
  if (typeof node === 'string' || typeof node === 'number') return Array.from(String(node).replace(/\s+/g, '')).length
  if (Array.isArray(node)) return node.reduce((n, c) => n + countChars(c), 0)
  if (isValidElement(node)) return countChars(node.props.children)
  return 0
}

function splitString(str, ctx) {
  return str.split(/(\s+)/).map((part, i) => {
    if (!part) return null
    if (/^\s+$/.test(part)) return <Fragment key={i}>{part}</Fragment>
    return (
      <span key={i} className="st-word">
        {Array.from(part).map((ch, j) => {
          const n = ctx.n++
          const style = {
            '--pd': ((n / Math.max(1, ctx.total)) * 0.55).toFixed(3),
            '--pr': ((rnd(n, 1) - 0.5) * 50).toFixed(1),
            '--pz': (140 + rnd(n, 2) * 260).toFixed(0),
          }
          return (
            <span key={j} className="st-char st-u" data-i={n} style={style}>
              {ch}
            </span>
          )
        })}
      </span>
    )
  })
}

function splitNode(node, ctx) {
  if (node == null || typeof node === 'boolean') return node
  if (typeof node === 'string' || typeof node === 'number') return splitString(String(node), ctx)
  if (Array.isArray(node)) return node.map((c, i) => <Fragment key={i}>{splitNode(c, ctx)}</Fragment>)
  if (isValidElement(node)) {
    const kids = node.props.children
    if (kids == null) return node
    return cloneElement(node, undefined, ...Children.toArray(splitNode(kids, ctx)))
  }
  return node
}

// background-clip:text (gradient) words lose their fill when characters move on their own layers: hand the
// gradient down to every character of such a container.
function handDownClipText(root) {
  const holders = [root, ...root.querySelectorAll('*:not(.st-line):not(.st-item):not(.st-word):not(.st-u)')]
  for (const h of holders) {
    const cs = getComputedStyle(h)
    const clip = cs.webkitBackgroundClip || cs.backgroundClip
    if (clip !== 'text' || !cs.backgroundImage || cs.backgroundImage === 'none') continue
    const img = cs.backgroundImage
    h.querySelectorAll('.st-u').forEach((c) => {
      c.style.backgroundImage = img
      c.style.backgroundSize = '100% 100%'
      c.style.webkitBackgroundClip = 'text'
      c.style.backgroundClip = 'text'
      c.style.webkitTextFillColor = 'transparent'
    })
    h.style.backgroundImage = 'none'
  }
}

export default function SplitText({
  as: Tag = 'div',
  lines,
  text,
  mode = 'lines', // 'lines' | 'words' | 'chars'
  className = '',
  delay = 0,
  stagger,
  start = 'top 85%',
  rotate = true,
  ...rest
}) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const items = el.querySelectorAll('.st-u')
    if (!items.length) return
    if (mode === 'lines') handDownClipText(el)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return
    const unregister = registerLivingType(el, { lines: mode === 'lines' })
    const st = stagger ?? (mode === 'lines' ? 0.022 : mode === 'chars' ? 0.028 : 0.04)
    const coarse = window.matchMedia('(pointer: coarse)').matches
    const reach = coarse ? 0.55 : 1
    // Assemble from depth: every character starts somewhere in a deep cloud behind its slot (pushed back in z,
    // tumbled, scattered) and flies into place; a short stagger keeps the line reading left to right.
    gsap.set(items, {
      transformPerspective: 760,
      transformOrigin: '50% 60%',
      z: (i) => -(420 + rnd(i, 5) * 900) * reach,
      x: (i) => (rnd(i, 6) - 0.5) * 180 * reach,
      y: (i) => ((rnd(i, 7) - 0.5) * 140 + 40) * reach,
      rotationX: rotate ? (i) => (rnd(i, 8) - 0.5) * 240 : 0,
      rotationY: rotate ? (i) => (rnd(i, 9) - 0.5) * 180 : 0,
      rotationZ: rotate ? (i) => (rnd(i, 10) - 0.5) * 60 : 0,
      opacity: 0,
    })
    let tween = null
    const arm = (extra = 0) => {
      tween = gsap.to(items, {
        z: 0,
        x: 0,
        y: 0,
        rotationX: 0,
        rotationY: 0,
        rotationZ: 0,
        opacity: 1,
        duration: mode === 'words' ? 1.1 : 1.25,
        delay: delay + extra,
        stagger: { each: st, from: 'start' },
        ease: 'expo.out',
        scrollTrigger: { trigger: el, start, once: true },
        onComplete: () => gsap.set(items, { clearProps: 'transform,opacity' }),
      })
    }
    // Mounted under the page-transition overlay: hold the characters in the depth cloud until the new page is
    // measured, then let headings already in view assemble while the portal tears open onto them.
    let off = null
    if (isTransitioning()) {
      off = onTransition((phase) => {
        if (phase !== 'mounted' && phase !== 'done') return
        off()
        off = null
        arm(phase === 'mounted' ? 0.22 : 0)
      })
    } else arm()
    return () => {
      off?.()
      tween?.scrollTrigger?.kill()
      tween?.kill()
      unregister()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isHeading = typeof Tag === 'string' && HEADING.test(Tag)
  let content
  let label
  if (mode === 'lines') {
    const src = lines || [text]
    const ctx = { n: 0, total: countChars(src) }
    label = src.map(plainText).join(' ').replace(/\s+/g, ' ').trim()
    // The {' '} between block lines collapses visually but keeps words separate for screen readers and textContent.
    content = src.map((l, i) => (
      <Fragment key={i}>
        {i > 0 ? ' ' : null}
        <span className="st-line" aria-hidden={isHeading ? 'true' : undefined} style={{ display: 'block', paddingBottom: '0.08em', marginBottom: '-0.08em' }}>
          <span className="st-item" style={{ display: 'block' }}>
            {splitNode(l, ctx)}
          </span>
        </span>
      </Fragment>
    ))
  } else {
    const str = text ?? (lines || []).map(plainText).join(' ')
    label = str
    const parts = mode === 'words' ? str.split(' ') : Array.from(str)
    content = parts.map((p, i) => (
      <span key={i} aria-hidden={isHeading ? 'true' : undefined} style={{ display: 'inline-block', overflow: 'visible', whiteSpace: 'pre' }}>
        <span className="st-item st-u" style={{ display: 'inline-block', '--pd': ((i / Math.max(1, parts.length)) * 0.55).toFixed(3), '--pr': ((rnd(i, 1) - 0.5) * 50).toFixed(1), '--pz': (140 + rnd(i, 2) * 260).toFixed(0) }}>
          {p}
          {mode === 'words' && i < parts.length - 1 ? ' ' : ''}
        </span>
      </span>
    ))
  }
  const a11y = isHeading && !rest['aria-label'] && label ? { 'aria-label': label } : null
  return (
    <Tag ref={ref} className={`st-root ${className}`.trim()} style={{ perspective: '900px' }} {...a11y} {...rest}>
      {content}
    </Tag>
  )
}
