const PALETTE = [
  'bg-teal-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-violet-500',
  'bg-sky-500',
  'bg-emerald-500',
  'bg-orange-500',
  'bg-pink-500',
]

/** Deterministic avatar color per persona name — same name, same color
 *  in the header stack and chat bubbles. */
export function personaColor(name: string): string {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function personaInitial(name: string): string {
  return name.charAt(0).toUpperCase()
}
