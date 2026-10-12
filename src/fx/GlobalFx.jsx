import { useEffect } from 'react'
import { addAfterEffect, useThree } from '@react-three/fiber'
import { fx } from './fxState'
import CursorTrail from './CursorTrail'

// Lets the DOM grab the last rendered GL frame (post-processing included) without preserveDrawingBuffer:
// the copy is made in R3F's global after-render hook, while the drawing buffer is still valid.
// fx.snapshot(scale) → Promise<HTMLCanvasElement|null> (the same canvas is reused between calls).
function SnapshotBridge() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    let pending = []
    let canvas = null
    const unsub = addAfterEffect(() => {
      if (!pending.length) return
      const jobs = pending
      pending = []
      let out = null
      try {
        const src = gl.domElement
        const scale = jobs[0].scale
        const w = Math.max(2, Math.round(window.innerWidth * scale))
        const h = Math.max(2, Math.round(window.innerHeight * scale))
        if (!canvas) canvas = document.createElement('canvas')
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.drawImage(src, 0, 0, w, h)
        out = canvas
      } catch {
        out = null
      }
      jobs.forEach((j) => j.resolve(out))
    })
    fx.snapshot = (scale = 0.75) =>
      new Promise((resolve) => {
        pending.push({ scale, resolve })
        // the render loop may be stalled (hidden tab): never keep the caller waiting
        setTimeout(() => {
          const i = pending.findIndex((j) => j.resolve === resolve)
          if (i >= 0) {
            pending.splice(i, 1)
            resolve(null)
          }
        }, 120)
      })
    return () => {
      unsub()
      pending.forEach((j) => j.resolve(null))
      pending = []
      fx.snapshot = null
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
        canvas = null
      }
    }
  }, [gl])
  return null
}

// Global effects living inside the persistent canvas (mounted once by Scene.jsx).
export default function GlobalFx({ tier = 'high', color }) {
  return (
    <>
      <SnapshotBridge />
      <CursorTrail tier={tier} color={color} />
    </>
  )
}
