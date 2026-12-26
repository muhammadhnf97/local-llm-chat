import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Check, ImagePlus, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  createPersonaPersonasPost,
  deletePersonaPersonasPersonaIdDelete,
  listPersonasPersonasGet,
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
  const [form, setForm] = useState(EMPTY_FORM)
  const [avatarData, setAvatarData] = useState<
    string | null | undefined
  >(undefined) // undefined=keep, null=clear, string=data-URL
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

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

  function startEdit(p: PersonaOut) {
    setEditing(p)
    setAvatarData(undefined)
    setForm({
      name: p.name,
      prompt: p.prompt,
      description: p.description ?? '',
      model: p.model ?? '',
    })
  }

  function startNew() {
    setEditing('new')
    setAvatarData(undefined)
    setForm(EMPTY_FORM)
  }

  async function pickAvatar(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !f.type.startsWith('image/')) return
    setAvatarData(await fileToDataUrl(f))
  }

  const avatarPreview =
    avatarData === undefined
      ? editing !== 'new' && editing
        ? editing.avatar_url
        : null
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
    if (editing === 'new') {
      const { data } = await createPersonaPersonasPost({ body })
      if (data) {
        await load()
        onCreated?.(data)
      }
    } else if (editing) {
      await updatePersonaPersonasPersonaIdPatch({
        path: { persona_id: editing.id },
        body,
      })
      await load()
      onChanged?.()
    }
    setEditing(null)
    setBusy(false)
  }

  async function removePersona(p: PersonaOut) {
    if (!confirm(`Delete persona "${p.name}"?`)) return
    await deletePersonaPersonasPersonaIdDelete({
      path: { persona_id: p.id },
    })
    await load()
    onChanged?.()
  }

  const inputCls =
    'w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs outline-none focus:border-teal-soft'

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <button
          onClick={startNew}
          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50"
        >
          <Plus size={12} /> New persona
        </button>
      </div>

      {editing && (
        <div className="mt-1 flex flex-col gap-1.5 rounded-xl border border-teal-soft/40 bg-teal-soft/5 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              {editing === 'new' ? 'New persona' : `Edit ${editing.name}`}
            </span>
            <button
              onClick={() => setEditing(null)}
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
          {editing !== 'new' && editing.is_builtin && (
            <p className="text-[10px] text-zinc-400">
              Built-in persona — cannot be deleted.
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={
                busy || !form.name.trim() || !form.prompt.trim()
              }
              className="flex cursor-pointer items-center gap-1 rounded-lg bg-teal-soft px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              <Check size={12} />{' '}
              {editing === 'new' ? 'Create' : 'Save'}
            </button>
            {editing !== 'new' && !editing.is_builtin && (
              <button
                onClick={() => removePersona(editing)}
                className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-red-500 hover:bg-red-50"
              >
                <Trash2 size={12} /> Delete
              </button>
            )}
          </div>
        </div>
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
                    onClick={() => startEdit(p)}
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
