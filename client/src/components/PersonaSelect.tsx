import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { listPersonasPersonasGet } from '../client'
import type { PersonaOut } from '../client'
import PersonaAvatar from './PersonaAvatar'

/** Persona chip in the input bar.
 *
 * Personas are locked once a conversation exists — a foreign voice in the
 * raw tail is indistinguishable from the model's own. So on an existing
 * chat this is a read-only indicator; only a not-yet-created chat gets
 * the interactive picker. */
export default function PersonaSelect({
  chatUuid,
  value,
  onChange,
  chatModel,
}: {
  chatUuid?: string
  value: number | null
  onChange: (id: number) => void
  chatModel: string
}) {
  const [personas, setPersonas] = useState<PersonaOut[]>([])
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listPersonasPersonasGet().then(({ data }) => {
      if (data) setPersonas(data)
    })
  }, [])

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

  const usedModel = (p: PersonaOut) => p.model || chatModel
  const current = personas.find((p) => p.id === value)
  const locked = !!chatUuid

  if (locked) {
    return (
      <span
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-500"
        title={`Persona is locked for this conversation${
          current ? ` · ${usedModel(current)}` : ''
        }`}
      >
        {current && (
          <PersonaAvatar
            name={current.name}
            url={current.avatar_url}
            className="h-5 w-5 text-[10px]"
          />
        )}
        <span className="max-w-24 truncate">{current?.name ?? '…'}</span>
      </span>
    )
  }

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-600 outline-none focus:border-teal-soft"
        title="Choose persona for this new chat"
      >
        {current && (
          <PersonaAvatar
            name={current.name}
            url={current.avatar_url}
            className="h-5 w-5 text-[10px]"
          />
        )}
        <span className="max-w-20 truncate">
          {current?.name ?? 'persona'}
        </span>
        <ChevronDown
          size={12}
          className={`text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-1.5 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-white py-1 shadow-lg ring-1 ring-zinc-200">
          {personas.map((p) => {
            const isSelected = p.id === value
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onChange(p.id)
                  setOpen(false)
                }}
                className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left hover:bg-zinc-50"
              >
                <PersonaAvatar
                  name={p.name}
                  url={p.avatar_url}
                  className="h-6 w-6 text-xs"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 text-xs text-zinc-700">
                    <Check
                      size={12}
                      className={
                        isSelected ? 'text-teal-deep' : 'text-transparent'
                      }
                    />
                    <span className="truncate">{p.name}</span>
                  </span>
                  <span className="truncate pl-4.5 text-[10px] text-zinc-400">
                    {usedModel(p)}
                    {!p.model && ' · inherited'}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
