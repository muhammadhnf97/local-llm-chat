import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  deletePersonaPersonasPersonaIdDelete,
  listPersonasPersonasGet,
} from '../client'
import type { ModelInfo, PersonaOut } from '../client'
import PersonaAvatar from './PersonaAvatar'
import PersonaEditForm from './PersonaEditForm'

export default function PersonaLibrary({
  models,
  onChanged,
  onCreated,
}: {
  models: ModelInfo[]
  onChanged?: () => void
  onCreated?: (p: PersonaOut) => void
}) {
  const [all, setAll] = useState<PersonaOut[]>([])
  const [editing, setEditing] = useState<PersonaOut | 'new' | null>(null)

  async function load() {
    const { data } = await listPersonasPersonasGet()
    if (data) setAll(data)
  }

  useEffect(() => {
    let cancelled = false
    listPersonasPersonasGet().then(({ data }) => {
      if (!cancelled && data) setAll(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSaved(created: PersonaOut | null) {
    await load()
    if (created) onCreated?.(created)
    else onChanged?.()
    setEditing(null)
  }

  async function removePersona(p: PersonaOut) {
    if (!confirm(`Delete persona "${p.name}"?`)) return
    await deletePersonaPersonasPersonaIdDelete({
      path: { persona_id: p.id },
    })
    if (editing !== 'new' && editing?.id === p.id) setEditing(null)
    await load()
    onChanged?.()
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <button
          onClick={() => setEditing('new')}
          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50"
        >
          <Plus size={12} /> New persona
        </button>
      </div>

      {editing && (
        <PersonaEditForm
          key={editing === 'new' ? 'new' : editing.id}
          editing={editing}
          models={models}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
          onDelete={removePersona}
        />
      )}

      {all.length > 0 && (
        <div className="flex flex-col gap-3">
          {all.map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-zinc-200 p-3"
            >
              <div className="flex items-center gap-2">
                <PersonaAvatar
                  name={p.name}
                  url={p.avatar_url}
                  className="h-6 w-6 text-[10px]"
                />
                <span className="truncate text-xs font-medium text-zinc-800">
                  {p.name}
                  {p.is_builtin && (
                    <span className="ml-1.5 rounded bg-zinc-100 px-1.5 py-px text-[9px] uppercase tracking-wide text-zinc-400">
                      built-in
                    </span>
                  )}
                </span>
                {p.model && (
                  <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-px text-[9px] uppercase tracking-wide text-zinc-400">
                    {p.model}
                  </span>
                )}
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => setEditing(p)}
                    className="cursor-pointer rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
                    title="Edit persona"
                  >
                    <Pencil size={13} />
                  </button>
                  {!p.is_builtin && (
                    <button
                      onClick={() => removePersona(p)}
                      className="cursor-pointer rounded-lg p-1 text-zinc-400 hover:bg-red-50 hover:text-red-500"
                      title="Delete persona"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              {p.description && (
                <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-zinc-500">
                  {p.description}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
