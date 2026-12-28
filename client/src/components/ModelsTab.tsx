import { useEffect, useRef, useState } from 'react'
import {
  deleteModelModelsNameDelete,
  listModelsModelsGet,
  lookupModelModelsLookupGet,
  ollamaStatusOllamaStatusGet,
  searchModelsModelsSearchGet,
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
import {
  Download,
  Loader2,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react'

type PullState = {
  layers: Record<string, { completed: number; total: number }>
  status: string
  error?: string
}

const ORIGIN_STYLES: Record<
  string,
  { label: string; cls: string } | undefined
> = {
  official: undefined,
  experimental: {
    label: 'experimental',
    cls: 'bg-teal-50 text-teal-600',
  },
  community: {
    label: 'community',
    cls: 'bg-amber-50 text-amber-600',
  },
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

function aggregatePct(layers: PullState['layers']): {
  pct: number
  done: number
  total: number
} {
  let done = 0
  let total = 0
  for (const l of Object.values(layers)) {
    done += l.completed
    total += l.total
  }
  return {
    pct: total ? Math.min(99, Math.round((done / total) * 100)) : 0,
    done,
    total,
  }
}

export default function ModelsTab({
  models,
  setModels,
  ollama,
  setOllama,
}: {
  models: ModelInfo[] | null
  setModels: (m: ModelInfo[]) => void
  ollama: OllamaStatus | null
  setOllama: (o: OllamaStatus) => void
}) {
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [pulls, setPulls] = useState<Record<string, PullState>>({})
  const pullCtrls = useRef<Record<string, AbortController>>({})
  const [query, setQuery] = useState('')
  const showInstallCol =
    query.trim().length >= 2 || Object.keys(pulls).length > 0
  const [results, setResults] = useState<ModelLookup[]>([])
  const [searching, setSearching] = useState(false)
  const queryRef = useRef('')

  const sortedModels = models
    ? [...models].sort((a, b) => {
        const rank = (m: ModelInfo) =>
          m.is_default ? 0 : m.enabled ? 1 : 2
        return rank(a) - rank(b) || a.name.localeCompare(b.name)
      })
    : null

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
        if (queryRef.current === q) {
          setResults(list.filter((e) => e.name))
          setSearching(false)
        }
      })
    }, 600)
    return () => clearTimeout(t)
  }, [query])

  async function uninstall(name: string) {
    const ok = confirm(
      `Uninstall ${name}?\n\nThis deletes the model weights from your machine — you would need to download them again to use it.`
    )
    if (!ok) return
    const { error } = await deleteModelModelsNameDelete({
      path: { name },
    })
    if (error) {
      setSyncError(`uninstall failed: ${name}`)
      return
    }
    // re-fetch rather than filter locally — deleting the default model
    // promotes another one server-side, and only the server knows which
    const { data } = await listModelsModelsGet()
    if (data) setModels(data)
  }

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

  function cancelPull(name: string) {
    pullCtrls.current[name]?.abort()
  }

  async function pullModel(name: string, sizeLabel: string) {
    if (pulls[name]) return
    const ok = confirm(
      `Download ${name} (${sizeLabel})?\n\n` +
        'This uses bandwidth and disk space, and may slow down ' +
        'responses while downloading.'
    )
    if (!ok) return
    const ctrl = new AbortController()
    pullCtrls.current[name] = ctrl
    setPulls((p) => ({
      ...p,
      [name]: { layers: {}, status: 'starting…' },
    }))
    try {
      const res = await fetch('/api/models/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
        signal: ctrl.signal,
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
              [name]: { ...p[name], status: 'failed', error: data.error },
            }))
            continue
          }
          setPulls((p) => {
            const cur = p[name]
            if (!cur) return p
            const layers = { ...cur.layers }
            if (data.digest) {
              const prev = layers[data.digest] ?? {
                completed: 0,
                total: 0,
              }
              layers[data.digest] = {
                completed: Math.max(
                  prev.completed,
                  data.completed ?? prev.completed
                ),
                total: data.total ?? prev.total,
              }
            }
            return {
              ...p,
              [name]: { ...cur, layers, status: data.status ?? cur.status },
            }
          })
        }
      }
    } catch {
      if (!ctrl.signal.aborted) {
        setPulls((p) => ({
          ...p,
          [name]: { ...p[name], status: 'failed', error: 'network error' },
        }))
      }
    }
    delete pullCtrls.current[name]
    // whether done, failed, or cancelled, refresh installed state
    const { data } = await listModelsModelsGet()
    if (data) setModels(data)
    setPulls((p) => {
      const copy = { ...p }
      delete copy[name]
      return copy
    })
  }

  function pullFooter(name: string) {
    const pull = pulls[name]
    if (!pull) return null
    if (pull.error) {
      return <p className="mt-1 text-[10px] text-red-500">{pull.error}</p>
    }
    return (
      <>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-100">
          <div
            className="h-full rounded-full bg-teal-soft transition-all"
            style={{ width: `${aggregatePct(pull.layers).pct}%` }}
          />
        </div>
        <p className="mt-1 text-[10px] text-zinc-400">
          {humanSize(aggregatePct(pull.layers).done)}
          {aggregatePct(pull.layers).total > 0 &&
            ` / ${humanSize(aggregatePct(pull.layers).total)}`}
          {' · '}
          {pull.status}
        </p>
      </>
    )
  }

  function pullButton(name: string, sizeBytes: number) {
    const pull = pulls[name]
    if (!pull) {
      return (
        <button
          onClick={() => pullModel(name, humanSize(sizeBytes))}
          className="flex cursor-pointer items-center gap-1 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-50"
        >
          <Download size={11} /> install
        </button>
      )
    }
    return (
      <span className="flex items-center gap-1.5">
        {pull.error ? (
          <span className="text-[11px] text-red-500">failed</span>
        ) : (
          <>
            <span className="text-[11px] text-zinc-500">
              {aggregatePct(pull.layers).pct}%
            </span>
            <button
              onClick={() => cancelPull(name)}
              className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-500"
              title="Cancel download — partial layers resume if you retry"
            >
              <X size={12} />
            </button>
          </>
        )}
      </span>
    )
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
      setModels(
        models ? models.map((m) => (m.name === name ? data : m)) : [data]
      )
    }
  }

  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <h3 className="shrink-0 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          LLM — chat models
        </h3>
        {ollama?.running && (
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              const v = e.target.value.trim()
              if (v.length < 2) setResults([])
              setSearching(v.length >= 2)
            }}
            placeholder="Search to install — e.g. qwen3:8b"
            className="ml-auto w-52 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs outline-none focus:border-teal-soft"
          />
        )}
      </div>

      {ollama?.running && (
        <div className="mb-3 flex items-center gap-1.5 text-[11px] text-zinc-400">
          <span className="inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
          ollama running
          {ollama.version && <span>v{ollama.version}</span>}
          <button
            onClick={sync}
            disabled={syncing}
            title="Re-check Ollama and sync the model list"
            className="cursor-pointer rounded p-0.5 text-zinc-400 hover:text-zinc-600 disabled:opacity-50"
          >
            <RefreshCw size={11} className={syncing ? 'animate-spin' : ''} />
          </button>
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
          Ollama is installed but not running — open the Ollama app, then
          press "Check Ollama".
        </div>
      )}

      {syncError && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
          {syncError}
        </p>
      )}

      <div
        className={
          showInstallCol
            ? 'grid min-h-0 flex-1 grid-cols-2 gap-4'
            : 'flex min-h-0 flex-1 flex-col'
        }
      >
        <div className="flex min-h-0 flex-col">
          {models === null && (
            <p className="py-6 text-center text-sm text-zinc-400">
              Loading…
            </p>
          )}
          {models?.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-400">
              No models yet — search above to install one
            </p>
          )}

          <div className="flex max-h-[282px] flex-col gap-2 overflow-y-auto pr-1">
            {sortedModels?.map((m) => {
              const caps = visibleCaps(m.capabilities)
              return (
                <div
                  key={m.name}
                  className={`rounded-xl border p-3 ${
                    m.is_default
                      ? 'border-amber-300 bg-amber-50/40'
                      : 'border-zinc-200'
                  } ${m.enabled ? '' : 'opacity-55'}`}
                >
                  <div className="flex items-center gap-2">
                    {m.is_default && (
                      <Star
                        size={12}
                        className="shrink-0 fill-amber-400 text-amber-400"
                      />
                    )}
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
                        !m.is_default && patch(m.name, { is_default: true })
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
                    <button
                      onClick={() => uninstall(m.name)}
                      title="Uninstall — deletes the model weights"
                      className="ml-auto cursor-pointer rounded p-1 text-zinc-300 hover:bg-red-50 hover:text-red-500"
                    >
                      <Trash2 size={13} />
                    </button>
                    <label className="flex cursor-pointer items-center gap-1.5 text-zinc-500">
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

        {ollama?.running && showInstallCol && (
          <div className="flex min-h-0 flex-col">
            {searching && (
              <div className="flex items-center gap-1.5 py-2 text-[11px] text-zinc-400">
                <Loader2 size={12} className="animate-spin" />
                searching the registry…
              </div>
            )}
            <div className="mt-1 min-h-0 flex-1 overflow-y-auto">
              {results
                .filter(
                  (r) =>
                    r.name &&
                    !models?.some(
                      (m) =>
                        m.name === r.name ||
                        m.name === `${r.name}:latest` ||
                        `${m.name}:latest` === r.name
                    )
                )
                .map((r) => {
                  const name = r.name!
                  return (
                    <div
                      key={name}
                      className="mt-2 rounded-xl border border-zinc-200 px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-zinc-800">
                          {name}
                        </span>
                        <span className="ml-auto shrink-0">
                          {pullButton(name, r.size_bytes ?? 0)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        {r.origin && ORIGIN_STYLES[r.origin] && (
                          <span
                            className={`shrink-0 rounded px-1.5 py-px text-[9px] ${ORIGIN_STYLES[r.origin]!.cls}`}
                            title={
                              r.origin === 'community'
                                ? 'user-published — unaudited weights, trust the publisher'
                                : "ollama's experimental sandbox"
                            }
                          >
                            {ORIGIN_STYLES[r.origin]!.label}
                          </span>
                        )}
                        {r.fit && FIT_STYLES[r.fit] && (
                          <span
                            className={`rounded px-1.5 py-px text-[9px] ${FIT_STYLES[r.fit].cls}`}
                          >
                            {FIT_STYLES[r.fit].label}
                          </span>
                        )}
                        <span className="ml-auto text-[10px] text-zinc-400">
                          {humanSize(r.size_bytes ?? 0)}
                        </span>
                      </div>
                      {r.description && (
                        <p className="mt-1 text-[11px] leading-snug text-zinc-500">
                          {r.description}
                        </p>
                      )}
                      {pullFooter(name)}
                    </div>
                  )
                })}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
