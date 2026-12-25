import { useEffect, useRef, useState } from 'react'
import type { ChatPersonaInfo } from '../client'
import PersonaAvatar from './PersonaAvatar'
import PersonaPicker from './PersonaPicker'

export default function CastMenu({
  chatUuid,
  persona,
  onChanged,
}: {
  chatUuid: string
  persona: ChatPersonaInfo | null
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex cursor-pointer items-center"
        title={persona ? `Persona: ${persona.name}` : 'No persona'}
      >
        <div className="flex -space-x-2">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-full bg-teal-soft text-[11px] font-bold text-white ring-2 ring-white"
            title="You"
          >
            U
          </span>
          {persona && (
            <PersonaAvatar
              name={persona.name}
              url={persona.avatar_url}
              className="h-7 w-7 text-[11px] ring-2 ring-white"
            />
          )}
        </div>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-white p-3 shadow-lg ring-1 ring-zinc-200">
          <PersonaPicker
            chatUuid={chatUuid}
            current={persona}
            onChanged={onChanged}
          />
        </div>
      )}
    </div>
  )
}
