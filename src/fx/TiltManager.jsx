import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { attachTilt, TILT_PRESETS } from './useMagneticTilt'

// Declarative card tilt: any element in the page with `data-tilt` gets the magnetic 3D hover (attachTilt), no ref
// plumbing needed. data-tilt="" | "soft" | "strong" picks a preset; data-tilt-glare="0" drops the glare layer;
// children with data-tilt-depth float above the card. Lazy sections are picked up as they mount.
export default function TiltManager() {
  const { pathname } = useLocation()
  useEffect(() => {
    const layer = document.querySelector('.dom-layer')
    if (!layer) return
    const attached = new Map()
    const scan = () => {
      for (const [el, off] of attached) {
        if (el.isConnected) continue
        off()
        attached.delete(el)
      }
      layer.querySelectorAll('[data-tilt]').forEach((el) => {
        if (attached.has(el)) return
        const opts = { ...(TILT_PRESETS[el.dataset.tilt] || TILT_PRESETS.default) }
        if (el.dataset.tiltGlare != null) opts.glare = parseFloat(el.dataset.tiltGlare) || 0
        attached.set(el, attachTilt(el, opts))
      })
    }
    scan()
    let t = 0
    // only added elements can bring new cards (text-only rewrites — live counters — are ignored)
    const mo = new MutationObserver((records) => {
      if (t || !records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1))) return
      t = setTimeout(() => ((t = 0), scan()), 300)
    })
    mo.observe(layer, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      clearTimeout(t)
      attached.forEach((off) => off())
      attached.clear()
    }
  }, [pathname])
  return null
}
