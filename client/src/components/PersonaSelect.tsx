import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  listPersonasPersonasGet,
  setChatPersonaChatChatUuidPersonaPatch,
} from '../client'
import type { ChatPersonaInfo, PersonaOut } from '../client'
import PersonaAvatar from './PersonaAvatar'

type CurrentPersona = Pick<
  PersonaOut,
  'id' | 'name' | 'is_builtin' | 'avatar_url'
>

export default function PersonaSelect({
  chatUuid,
  persona,
  localPersona,
  onChanged,
  onLocalSelect,
}: {
  chatUuid?: string
  persona?: ChatPersonaInfo | null
  localPersona?: PersonaOut | null
  onChanged?: () => void
  onLocalSelect?: (p: PersonaOut | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState<PersonaOut[]>([])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    listPersonasPersonasGet().then(({ data }) => {
      if (!cancelled && data) setAll(data)
    })
    return () => {
      cancelled = true
    }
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

  const current: CurrentPersona | null = chatUuid
    ? (persona ?? null)
    : (localPersona ?? null)

  async function select(personaId: number | null) {
    if (chatUuid) {
      await setChatPersonaChatChatUuidPersonaPatch({
        path: { chat_uuid: chatUuid },
        body: { persona_id: personaId },
      })
      onChanged?.()
    } else {
      onLocalSelect?.(
        personaId === null ? null : (all.find((p) => p.id === personaId) ?? null)
      )
    }
    setOpen(false)
  }

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-600 outline-none focus:border-teal-soft"
        title={current ? `Persona: ${current.name}` : 'Persona'}
      >
        {current ? (
          <PersonaAvatar
            name={current.name}
            url={current.avatar_url}
            className="h-5 w-5 text-[9px]"
          />
        ) : (
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-200 text-[9px] font-bold text-zinc-500">
            ?
          </span>
        )}
        <span className="max-w-24 truncate">
          {current?.name ?? 'default'}
        </span>
        <ChevronDown
          size={12}
          className={`text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-1.5 w-56 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-white py-1 shadow-lg ring-1 ring-zinc-200">
          <button
            type="button"
            onClick={() => current?.id !== undefined && select(null)}
            className={`flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-zinc-50 ${
              !current ? 'bg-teal-soft/5' : ''
            }`}
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-200 text-[9px] font-bold text-zinc-500">
              ?
            </span>
            <span className="min-w-0 flex-1 truncate font-medium text-zinc-700">
              Default
            </span>
            <Check
              size={12}
              className={!current ? 'shrink-0 text-teal-deep' : 'shrink-0 text-transparent'}
            />
          </button>
          {all.map((p) => {
            const active = current?.id === p.id
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => !active && select(p.id)}
                className={`flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-zinc-50 ${
                  active ? 'bg-teal-soft/5' : ''
                }`}
              >
                <PersonaAvatar
                  name={p.name}
                  url={p.avatar_url}
                  className="h-5 w-5 text-[9px]"
                />
                <span className="min-w-0 flex-1 truncate font-medium text-zinc-700">
                  {p.name}
                  {p.is_builtin && (
                    <span className="ml-1 text-[9px] font-normal text-zinc-400">
                      built-in
                    </span>
                  )}
                </span>
                {p.model && (
                  <span className="shrink-0 text-[9px] text-zinc-400">
                    {p.model}
                  </span>
                )}
                <Check
                  size={12}
                  className={
                    active ? 'shrink-0 text-teal-deep' : 'shrink-0 text-transparent'
                  }
                />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
