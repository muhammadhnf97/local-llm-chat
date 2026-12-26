import { useEffect, useRef, useState } from 'react'
import {
  listModelsModelsGet,
  lookupModelModelsLookupGet,
  searchModelsModelsSearchGet,
  ollamaStatusOllamaStatusGet,
  syncModelsEndpointModelsSyncPost,
  updateModelModelsNamePatch,
} from '../client'
import type {
  ModelInfo,
  ModelLookup,
  ModelUpdate,
  OllamaStatus,
} from '../client'
import { CAPS_LABELS, visibleCaps } from '../lib/modelCaps'
import PersonaLibrary from './PersonaLibrary'
import { Download, RefreshCw, Star, X } from 'lucide-react'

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
  const [tab, setTab] = useState<'models' | 'personas'>('models')
  const [ollama, setOllama] = useState<OllamaStatus | null>(null)
  const [pulls, setPulls] = useState<
    Record<string, { pct: number; status: string; error?: string }>
  >({})
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ModelLookup[]>([])
  const queryRef = useRef('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listModelsModelsGet().then(({ data }) => {
      if (!cancelled) setModels(data ?? [])
    })
    ollamaStatusOllamaStatusGet().then(({ data }) => {
      if (!cancelled && data) setOllama(data)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  // debounced registry search — exact lookup when tagged (qwen3:4b),
  // substring family search otherwise. Stale responses are dropped.
  useEffect(() => {
    const q = query.trim()
    queryRef.current = q
    if (q.length < 2) return
    const t = setTimeout(() => {
      const req = q.includes(':')
        ? lookupModelModelsLookupGet({ query: { q } }).then(
            ({ data }) => (data && data.exists ? [data] : [])
          )
        : searchModelsModelsSearchGet({ query: { q } }).then(
            ({ data }) => data ?? []
          )
      req.then((list) => {
        if (queryRef.current === q) setResults(list.filter((e) => e.name))
      })
    }, 600)
    return () => clearTimeout(t)
  }, [query])

  async function sync() {
    setSyncing(true)
    setSyncError(null)
    const { data, error } = await syncModelsEndpointModelsSyncPost()
    if (data) {
      setModels(data)
    } else {
      setSyncError(error ? 'cannot reach Ollama' : 'sync failed')
    }
    ollamaStatusOllamaStatusGet().then(({ data: st }) => {
      if (st) setOllama(st)
    })
    setSyncing(false)
  }

  async function pullModel(name: string, sizeLabel: string) {
    if (pulls[name]) return
    const ok = confirm(
      `Download ${name} (${sizeLabel})?\n\n` +
        'This uses bandwidth and disk space, and may slow down ' +
        'responses while downloading.'
    )
    if (!ok) return
    setPulls((p) => ({
      ...p,
      [name]: { pct: 0, status: 'starting…' },
    }))
    try {
      const res = await fetch('/api/models/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name }),
      })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''
        for (const event of events) {
          if (!event.startsWith('data:')) continue
          const data = JSON.parse(event.slice(5))
          if (data.error) {
            setPulls((p) => ({
              ...p,
              [name]: { pct: 0, status: 'failed', error: data.error },
            }))
          } else {
            const pct =
              data.total && data.completed
                ? Math.round((data.completed / data.total) * 100)
                : data.status === 'done'
                  ? 100
                  : 0
            setPulls((p) => ({
              ...p,
              [name]: {
                pct,
                status: data.status ?? '',
              },
            }))
          }
        }
      }
    } catch {
      setPulls((p) => ({
        ...p,
        [name]: { pct: 0, status: 'failed', error: 'network error' },
      }))
    }
    // whether done or failed, refresh so installed state is accurate
    const { data } = await listModelsModelsGet()
    if (data) setModels(data)
    setPulls((p) => {
      const copy = { ...p }
      delete copy[name]
      return copy
    })
  }

  const FIT_STYLES: Record<string, { label: string; cls: string }> = {
    comfortable: {
      label: 'fits comfortably',
      cls: 'bg-emerald-50 text-emerald-600',
    },
    tight: {
      label: 'tight — close other apps',
      cls: 'bg-amber-50 text-amber-600',
    },
    wont_fit: {
      label: "won't fit",
      cls: 'bg-red-50 text-red-500',
    },
  }

  function humanSize(bytes: number): string {
    if (!bytes) return 'unknown size'
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
    return `${Math.round(bytes / 1e6)} MB`
  }

  function installOllama() {
    if (!ollama) return
    const ok = confirm(
      'Download the official Ollama installer from ollama.com?\n\n' +
        'After the download finishes, open it and follow the installer, ' +
        'then come back and press "Check Ollama".'
    )
    if (ok) window.open(ollama.download_url, '_blank')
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

        <div className="flex gap-1 border-b border-zinc-100 px-5 pt-2">
          {(['models', 'personas'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`cursor-pointer rounded-t-lg px-3 py-1.5 text-xs font-medium capitalize ${
                tab === t
                  ? 'bg-zinc-100 text-teal-deep'
                  : 'text-zinc-400 hover:text-zinc-600'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'models' && (
          <>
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

          {ollama?.running && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              Ollama — Running
              {ollama.version && (
                <span className="text-zinc-400">v{ollama.version}</span>
              )}
            </div>
          )}
          {ollama && !ollama.installed && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
              <p className="font-medium">Ollama is not installed</p>
              <p className="mt-0.5 text-amber-700">
                piclabel needs Ollama to run local models.
              </p>
              <button
                onClick={installOllama}
                className="mt-2 flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-soft px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                <Download size={12} /> Download Ollama
              </button>
            </div>
          )}
          {ollama && ollama.installed && !ollama.running && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Ollama is installed but not running — open the Ollama app,
              then press "Check Ollama".
            </div>
          )}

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

                  <div className="mt-2 flex items-center gap-4 text-xs">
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

          {ollama?.running && (
            <div className="mt-5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Install models
              </h3>
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (e.target.value.trim().length < 2) setResults([])
                }}
                placeholder="Search the ollama registry — e.g. qwen3:8b"
                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs outline-none focus:border-teal-soft"
              />
              {results
                .filter(
                  (r) =>
                    r.name &&
                    !models?.some(
                      (m) =>
                        m.name === r.name ||
                        m.name === `${r.name}:latest` ||
                        (`${m.name}:latest` === r.name)
                    )
                )
                .map((r) => {
                  const name = r.name!
                  const pull = pulls[name]
                  return (
                    <div
                      key={name}
                      className="mt-2 rounded-xl border border-zinc-200 px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-zinc-800">
                          {name}
                        </span>
                        <span className="shrink-0 text-[10px] text-zinc-400">
                          {humanSize(r.size_bytes ?? 0)}
                        </span>
                        {r.fit && FIT_STYLES[r.fit] && (
                          <span
                            className={`shrink-0 rounded px-1.5 py-px text-[9px] ${FIT_STYLES[r.fit].cls}`}
                          >
                            {FIT_STYLES[r.fit].label}
                          </span>
                        )}
                        {!pull ? (
                          <button
                            onClick={() =>
                              pullModel(name, humanSize(r.size_bytes ?? 0))
                            }
                            className="ml-auto flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-50"
                          >
                            <Download size={11} /> install
                          </button>
                        ) : (
                          <span className="ml-auto text-[11px] text-zinc-500">
                            {pull.error ? 'failed' : `${pull.pct}%`}
                          </span>
                        )}
                      </div>
                      {pull && !pull.error && (
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-100">
                          <div
                            className="h-full rounded-full bg-teal-soft transition-all"
                            style={{ width: `${pull.pct}%` }}
                          />
                        </div>
                      )}
                      {pull?.error && (
                        <p className="mt-1 text-[10px] text-red-500">
                          {pull.error}
                        </p>
                      )}
                    </div>
                  )
                })}
            </div>
          )}
          </>
          )}

                    {tab === 'personas' && (
          <>
          <p className="mb-3 text-[11px] text-zinc-400">
            Named assistants with their own prompt, routing hint, and
            optional model. Pick one per chat from the avatar menu in the
            header.
          </p>
          <PersonaLibrary models={models ?? []} />
          </>
          )}
        </div>
      </div>
    </div>
  )
}
