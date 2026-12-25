import { useEffect, useState } from 'react'
import { Check, User } from 'lucide-react'
import {
  listPersonasPersonasGet,
  setChatPersonaChatChatUuidPersonaPatch,
} from '../client'
import type { ChatPersonaInfo, PersonaOut } from '../client'
import PersonaAvatar from './PersonaAvatar'

export default function PersonaPicker({
  chatUuid,
  current,
  onChanged,
}: {
  chatUuid: string
  current: ChatPersonaInfo | null
  onChanged: () => void
}) {
  const [all, setAll] = useState<PersonaOut[]>([])

  useEffect(() => {
    let cancelled = false
    listPersonasPersonasGet().then(({ data }) => {
      if (!cancelled && data) setAll(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function select(personaId: number | null) {
    await setChatPersonaChatChatUuidPersonaPatch({
      path: { chat_uuid: chatUuid },
      body: { persona_id: personaId },
    })
    onChanged()
  }

  return (
    <div className="flex flex-col gap-2">
      <h4 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        <User size={11} /> Persona
      </h4>

      <div className="flex flex-col gap-0.5">
        {all.map((p) => {
          const active = current?.id === p.id
          return (
            <button
              key={p.id}
              onClick={() => !active && select(p.id)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs ${
                active ? 'bg-teal-soft/10 ring-1 ring-teal-soft/40' : 'hover:bg-zinc-50'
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
              {active && (
                <Check size={12} className="shrink-0 text-teal-deep" />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
