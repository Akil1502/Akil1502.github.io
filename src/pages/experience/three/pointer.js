import { useEffect } from 'react'

/* Raw (unsmoothed) pointer for the vault's cursor physics: the batons' arcs must land exactly under the cursor and
   the laser tripwires must break where the cursor crosses them, so this does not use the smoothed scroll.mouse.
   One shared set of window listeners, installed while at least one 3D part uses it (ref-counted, removed on unmount).
     px/py     client px                 nx/ny   NDC (-1..1, y up)
     moved     performance.now()/1000 of the last mouse move (touch pointers never "hover")
     down      stamp of the last press on empty space. The DOM layer is pointer-events:none except links, buttons
               and [data-interactive] cards, so a press that reaches the CANVAS is a press on the open vault (or
               on plain copy), never on something the visitor meant to use or select.
     dx/dy     NDC of that press                                                                                  */

export const ptr = { px: -1e4, py: -1e4, nx: 0, ny: 0, moved: 0, inside: false, down: 0, dx: 0, dy: 0, touch: false }

const now = () => performance.now() / 1000

function toNdc(e) {
  const w = window.innerWidth || 1
  const h = window.innerHeight || 1
  return [(e.clientX / w) * 2 - 1, -((e.clientY / h) * 2 - 1)]
}

function onMove(e) {
  ptr.px = e.clientX
  ptr.py = e.clientY
  const [nx, ny] = toNdc(e)
  ptr.nx = nx
  ptr.ny = ny
  ptr.touch = e.pointerType === 'touch'
  if (!ptr.touch) {
    ptr.moved = now()
    ptr.inside = true
  }
}
function press(e) {
  const [nx, ny] = toNdc(e)
  ptr.dx = nx
  ptr.dy = ny
  ptr.px = e.clientX
  ptr.py = e.clientY
  ptr.nx = nx
  ptr.ny = ny
  ptr.down = now()
}
// touch: only a TAP counts (a swipe that starts on the canvas is a scroll, not a press)
const tap = { t: 0, x: 0, y: 0 }
function onDown(e) {
  if (e.button !== undefined && e.button > 0) return
  if (!e.target || e.target.tagName !== 'CANVAS') return
  if (e.pointerType === 'touch') {
    tap.t = now()
    tap.x = e.clientX
    tap.y = e.clientY
    return
  }
  press(e)
}
function onUp(e) {
  if (e.pointerType !== 'touch' || !tap.t) return
  const quick = now() - tap.t < 0.3 && Math.abs(e.clientX - tap.x) < 12 && Math.abs(e.clientY - tap.y) < 12
  tap.t = 0
  if (quick) press(e)
}
function onOut(e) {
  if (!e.relatedTarget) ptr.inside = false
}

let users = 0
function attach() {
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  window.addEventListener('pointerup', onUp, { passive: true })
  document.addEventListener('pointerout', onOut, { passive: true })
}
function detach() {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerdown', onDown)
  window.removeEventListener('pointerup', onUp)
  document.removeEventListener('pointerout', onOut)
  ptr.inside = false
  ptr.moved = 0
  ptr.down = 0
}

export function usePointer() {
  useEffect(() => {
    if (users++ === 0) attach()
    return () => {
      if (--users === 0) detach()
    }
  }, [])
  return ptr
}

// Seconds since the mouse last moved (Infinity for touch / never).
export function idleFor() {
  return ptr.moved ? now() - ptr.moved : Infinity
}
