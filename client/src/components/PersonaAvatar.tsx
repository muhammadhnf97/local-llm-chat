import { useState } from 'react'
import { personaColor, personaInitial } from '../lib/persona'

/** Persona avatar: uploaded image when available, else colored initial.
 *  Falls back to the initial if the image fails to load. */
export default function PersonaAvatar({
  name,
  url,
  className = 'h-10 w-10 text-sm',
}: {
  name: string
  url?: string | null
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const size = className
  if (url && !failed) {
    return (
      <img
        src={url}
        alt={name}
        onError={() => setFailed(true)}
        className={`${size} shrink-0 rounded-full object-cover`}
      />
    )
  }
  return (
    <span
      className={`flex ${size} shrink-0 items-center justify-center rounded-full font-bold text-white ${personaColor(name)}`}
    >
      {personaInitial(name)}
    </span>
  )
}
