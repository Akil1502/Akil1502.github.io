// Raw (unsmoothed) pointer for the Thor storm: the rain's force field and the runestone hover need the exact
// cursor, not the parallax-smoothed scroll.mouse. Listeners are reference-counted: attachPointer() returns detach.
//   pointer.x / y     client px          pointer.nx / ny   NDC (-1..1, y up)
//   pointer.active    a mouse is over the window, or a finger is down (touch: the field lives under the finger)
//   pointer.onCanvas  the pointer is over open sky (no DOM control under it), so it may hover 3D things
export const pointer = { x: -9999, y: -9999, nx: 9, ny: 9, active: false, down: false, onCanvas: false }

let users = 0

function onMove(e) {
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.nx = (e.clientX / window.innerWidth) * 2 - 1
  pointer.ny = -((e.clientY / window.innerHeight) * 2 - 1)
  pointer.active = e.pointerType !== 'touch' || pointer.down
  pointer.onCanvas = e.target instanceof HTMLCanvasElement
}
function onDown(e) {
  pointer.down = true
  onMove(e)
}
function onUp(e) {
  pointer.down = false
  if (e.pointerType === 'touch') pointer.active = false
}
function onOut(e) {
  if (!e.relatedTarget) pointer.active = false
}
function onBlur() {
  pointer.active = false
  pointer.down = false
}

export function attachPointer() {
  if (typeof window === 'undefined') return () => {}
  if (users++ === 0) {
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, { passive: true })
    window.addEventListener('pointerup', onUp, { passive: true })
    window.addEventListener('pointercancel', onUp, { passive: true })
    document.addEventListener('pointerout', onOut, { passive: true })
    window.addEventListener('blur', onBlur)
  }
  return () => {
    if (--users > 0) return
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerdown', onDown)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    document.removeEventListener('pointerout', onOut)
    window.removeEventListener('blur', onBlur)
    pointer.active = false
    pointer.down = false
    pointer.nx = pointer.ny = 9
    pointer.x = pointer.y = -9999
  }
}
