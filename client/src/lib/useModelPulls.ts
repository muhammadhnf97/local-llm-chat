import { useRef, useState } from 'react'
import { readSSE } from './sse'

export type PullState = {
  layers: Record<string, { completed: number; total: number }>
  status: string
  error?: string
}

export function aggregatePct(layers: PullState['layers']): {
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

/** Model download bookkeeping: streams ollama pull progress as SSE,
 *  accumulates per-layer bytes (monotonic), supports cancellation.
 *  onSettled fires after every completion, failure, or cancel so the
 *  caller can refresh the installed-model list. */
export function useModelPulls(onSettled: () => void) {
  const [pulls, setPulls] = useState<Record<string, PullState>>({})
  const ctrls = useRef<Record<string, AbortController>>({})

  function cancelPull(name: string) {
    ctrls.current[name]?.abort()
  }

  async function startPull(name: string, sizeLabel: string) {
    if (pulls[name]) return
    const ok = confirm(
      `Download ${name} (${sizeLabel})?\n\n` +
        'This uses bandwidth and disk space, and may slow down ' +
        'responses while downloading.'
    )
    if (!ok) return
    const ctrl = new AbortController()
    ctrls.current[name] = ctrl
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
      await readSSE(res.body, (data) => {
        if (data.error) {
          setPulls((p) => ({
            ...p,
            [name]: { ...p[name], status: 'failed', error: data.error },
          }))
          return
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
      })
    } catch {
      if (!ctrl.signal.aborted) {
        setPulls((p) => ({
          ...p,
          [name]: { ...p[name], status: 'failed', error: 'network error' },
        }))
      }
    }
    delete ctrls.current[name]
    // whether done, failed, or cancelled, refresh installed state
    onSettled()
    setPulls((p) => {
      const copy = { ...p }
      delete copy[name]
      return copy
    })
  }

  return { pulls, startPull, cancelPull }
}
