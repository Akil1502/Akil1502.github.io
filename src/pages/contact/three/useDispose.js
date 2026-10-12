import { useEffect } from 'react'

// Frees GPU resources created imperatively (useMemo geometries / materials) when the owning component unmounts.
// Accepts objects with dispose(), arrays of them, or plain records whose values are either.
function free(it) {
  if (!it) return
  if (typeof it.dispose === 'function') it.dispose()
  else if (Array.isArray(it)) it.forEach(free)
  else if (typeof it === 'object') Object.values(it).forEach(free)
}
export function useDispose(...items) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => items.forEach(free), items)
}
