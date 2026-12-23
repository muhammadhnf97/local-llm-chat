import { useEffect, useState } from 'react'
import {
  listModelsModelsGet,
  syncModelsEndpointModelsSyncPost,
  updateModelModelsNamePatch,
} from '../client'
import type { ModelInfo, ModelUpdate } from '../client'
import { CAPS_LABELS, visibleCaps } from '../lib/modelCaps'
import { Pencil, RefreshCw, Star, X } from 'lucide-react'

export default function SettingsModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [promptEdit, setPromptEdit] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listModelsModelsGet().then(({ data }) => {
      if (!cancelled) setModels(data ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [open])

  async function sync() {
    setSyncing(true)
    setSyncError(null)
    const { data, error } = await syncModelsEndpointModelsSyncPost()
    if (data) {
      setModels(data)
    } else {
      setSyncError(error ? 'cannot reach Ollama' : 'sync failed')
    }
    setSyncing(false)
  }

  async function patch(name: string, body: ModelUpdate) {
    const { data } = await updateModelModelsNamePatch({
      path: { name },
      body,
    })
    if (data) {
      setModels((prev) =>
        prev ? prev.map((m) => (m.name === name ? data : m)) : prev
      )
    }
  }

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-teal-deep">Settings</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Models
            </h3>
            <button
              onClick={sync}
              disabled={syncing}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50 disabled:opacity-50"
            >
              <RefreshCw
                size={12}
                className={syncing ? 'animate-spin' : ''}
              />
              {syncing ? 'Checking…' : 'Check Ollama'}
            </button>
          </div>

          {syncError && (
            <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
              {syncError}
            </p>
          )}

          {models === null && (
            <p className="py-6 text-center text-sm text-zinc-400">
              Loading…
            </p>
          )}
          {models?.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-400">
              No models found — pull one with{' '}
              <code className="rounded bg-zinc-100 px-1">ollama pull</code>
            </p>
          )}

          <div className="flex flex-col gap-3">
            {models?.map((m) => {
              const caps = visibleCaps(m.capabilities)
              return (
                <div
                  key={m.name}
                  className="rounded-xl border border-zinc-200 p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-medium text-zinc-800">
                      {m.name}
                    </span>
                    <span className="ml-auto flex gap-1">
                      {caps.map((c) => (
                        <span
                          key={c}
                          className="rounded bg-zinc-100 px-1.5 py-px text-[9px] uppercase tracking-wide text-zinc-400"
                        >
                          {CAPS_LABELS[c]}
                        </span>
                      ))}
                    </span>
                  </div>

                  {promptEdit === m.name && (
                    <textarea
                      key={`${m.name}:${m.prompt ?? ''}`}
                      defaultValue={m.prompt ?? ''}
                      placeholder="Extra instructions for this model — stacks on top of the global prompt"
                      rows={3}
                      autoFocus
                      onBlur={(e) => {
                        const v = e.target.value
                        if (v !== (m.prompt ?? '')) {
                          patch(m.name, { prompt: v || null })
                        }
                      }}
                      className="no-scrollbar mt-2 w-full resize-none rounded-lg border border-teal-soft/50 bg-zinc-50 px-2.5 py-1.5 text-xs outline-none placeholder:text-zinc-400 focus:border-teal-soft"
                    />
                  )}

                  <div className="mt-2 flex items-center gap-4 text-xs">
                    <button
                      onClick={() =>
                        setPromptEdit((cur) =>
                          cur === m.name ? null : m.name
                        )
                      }
                      className={`flex items-center gap-1 ${
                        m.prompt
                          ? 'text-teal-deep'
                          : 'text-zinc-400 hover:text-zinc-600'
                      }`}
                      title={
                        m.prompt ? 'Custom prompt set — click to edit' : 'Set a custom prompt'
                      }
                    >
                      <Pencil size={12} />
                      prompt{m.prompt ? ' •' : ''}
                    </button>
                    <button
                      onClick={() =>
                        !m.is_default &&
                        patch(m.name, { is_default: true })
                      }
                      className={`flex items-center gap-1 ${
                        m.is_default
                          ? 'text-amber-500'
                          : 'text-zinc-400 hover:text-amber-500'
                      }`}
                      title="Set as default model"
                    >
                      <Star
                        size={13}
                        fill={m.is_default ? 'currentColor' : 'none'}
                      />
                      {m.is_default ? 'default' : 'set default'}
                    </button>
                    <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-zinc-500">
                      <input
                        type="checkbox"
                        checked={m.enabled}
                        onChange={(e) =>
                          patch(m.name, { enabled: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-teal-soft"
                      />
                      enabled
                    </label>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
