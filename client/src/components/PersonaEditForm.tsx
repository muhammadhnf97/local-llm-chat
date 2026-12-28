import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Check, ImagePlus, Trash2, X } from 'lucide-react'
import {
  createPersonaPersonasPost,
  updatePersonaPersonasPersonaIdPatch,
} from '../client'
import type { ModelInfo, PersonaOut } from '../client'
import { fileToDataUrl } from '../lib/images'
import PersonaAvatar from './PersonaAvatar'

const EMPTY_FORM = {
  name: '',
  prompt: '',
  description: '',
  model: '',
}

const inputCls =
  'w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs outline-none focus:border-teal-soft'

/** Edit/create form for one persona. Owns the draft state — mount it
 *  with a `key` per editing target so each session starts clean. */
export default function PersonaEditForm({
  editing,
  models,
  onClose,
  onSaved,
  onDelete,
}: {
  editing: PersonaOut | 'new'
  models: ModelInfo[]
  onClose: () => void
  onSaved: (created: PersonaOut | null) => void
  onDelete: (p: PersonaOut) => void
}) {
  const isNew = editing === 'new'
  const [form, setForm] = useState(
    isNew
      ? EMPTY_FORM
      : {
          name: editing.name,
          prompt: editing.prompt,
          description: editing.description ?? '',
          model: editing.model ?? '',
        }
  )
  // undefined = keep existing, null = clear, string = new data-URL
  const [avatarData, setAvatarData] = useState<
    string | null | undefined
  >(undefined)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  async function pickAvatar(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !f.type.startsWith('image/')) return
    setAvatarData(await fileToDataUrl(f))
  }

  const avatarPreview =
    avatarData === undefined
      ? isNew
        ? null
        : editing.avatar_url
      : avatarData

  async function save() {
    if (!form.name.trim() || !form.prompt.trim() || busy) return
    setBusy(true)
    const body = {
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      description: form.description.trim() || null,
      model: form.model || null,
      ...(avatarData !== undefined
        ? { avatar: avatarData === null ? '' : avatarData }
        : {}),
    }
    if (isNew) {
      const { data } = await createPersonaPersonasPost({ body })
      if (data) onSaved(data)
    } else {
      await updatePersonaPersonasPersonaIdPatch({
        path: { persona_id: editing.id },
        body,
      })
      onSaved(null)
    }
    setBusy(false)
  }

  return (
    <div className="mt-1 flex flex-col gap-1.5 rounded-xl border border-teal-soft/40 bg-teal-soft/5 p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          {isNew ? 'New persona' : `Edit ${editing.name}`}
        </span>
        <button
          onClick={onClose}
          className="text-zinc-400 hover:text-zinc-600"
        >
          <X size={12} />
        </button>
      </div>
      <div className="flex items-center gap-2.5">
        <PersonaAvatar
          name={form.name || 'persona'}
          url={avatarPreview}
          className="h-10 w-10 text-sm"
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={pickAvatar}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-50"
        >
          <ImagePlus size={11} /> Upload photo
        </button>
        {avatarPreview && (
          <button
            type="button"
            onClick={() => setAvatarData(null)}
            className="cursor-pointer text-[11px] text-zinc-400 hover:text-red-500"
          >
            Remove
          </button>
        )}
      </div>
      <input
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        placeholder="Name"
        className={inputCls}
      />
      <input
        value={form.description}
        onChange={(e) =>
          setForm({ ...form, description: e.target.value })
        }
        placeholder="Routing hint — what is this for? (e.g. checks English grammar)"
        className={inputCls}
      />
      <textarea
        value={form.prompt}
        onChange={(e) => setForm({ ...form, prompt: e.target.value })}
        placeholder="System prompt — role, rules, output format…"
        rows={4}
        className={`${inputCls} resize-y font-mono`}
      />
      <select
        value={form.model}
        onChange={(e) => setForm({ ...form, model: e.target.value })}
        className={inputCls}
      >
        <option value="">Default model</option>
        {models.map((m) => (
          <option key={m.name} value={m.name}>
            {m.name}
          </option>
        ))}
      </select>
      {!isNew && editing.is_builtin && (
        <p className="text-[10px] text-zinc-400">
          Built-in persona — cannot be deleted.
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          onClick={save}
          disabled={busy || !form.name.trim() || !form.prompt.trim()}
          className="flex cursor-pointer items-center gap-1 rounded-lg bg-teal-soft px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
        >
          <Check size={12} /> {isNew ? 'Create' : 'Save'}
        </button>
        {!isNew && !editing.is_builtin && (
          <button
            onClick={() => onDelete(editing)}
            className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-red-500 hover:bg-red-50"
          >
            <Trash2 size={12} /> Delete
          </button>
        )}
      </div>
    </div>
  )
}
