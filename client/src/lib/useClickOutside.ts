import { useEffect, type RefObject } from 'react'

/** Close a dropdown when the pointer lands outside it. Listener only
 *  exists while open — no permanent document noise. */
export function useClickOutside(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void
) {
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [ref, open, close])
}
