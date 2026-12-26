import type { ChatPersonaInfo } from '../client'
import PersonaAvatar from './PersonaAvatar'

/** The chat's persona, shown in the header. Read-only: personas are
 *  locked once a conversation exists, so there is nothing to pick here. */
export default function CastMenu({
  persona,
}: {
  persona: ChatPersonaInfo
}) {
  return (
    <span
      className="flex items-center gap-1.5 rounded-full bg-zinc-100 py-0.5 pl-0.5 pr-2 text-xs text-zinc-500"
      title={`${persona.name}${persona.model ? ` · ${persona.model}` : ''}`}
    >
      <PersonaAvatar
        name={persona.name}
        url={persona.avatar_url}
        className="h-5 w-5 text-[10px]"
      />
      <span className="max-w-24 truncate">{persona.name}</span>
    </span>
  )
}
