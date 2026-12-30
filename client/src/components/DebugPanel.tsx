import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'

export interface DebugInfo {
  system_prompt: string
  summaries: {
    label: string
    text: string
    similarity: number
    injected: boolean
    reason: string
  }[]
  orientation_match: boolean
  threshold: number
  raw_tail: { question: string; answer: string; persona?: string | null }[]
  rag: {
    vector_candidates: number
    keyword_candidates: number
    merged: number
    shown: number
    exchanges: { question: string; answer: string; persona?: string | null }[]
  }
  web: {
    url: string
    title: string | null
    chars: number
    fetched: boolean
    error?: string | null
    carryover?: boolean
    reason?: string
    similarity?: number
  }[]
  question: string
  usage?: { prompt: number; completion: number; total: number } | null
}

type Exchange = { question: string; answer: string; persona?: string | null }

function formatExchange(e: Exchange): string {
  return `Q(user): ${e.question}\nA(${e.persona ?? 'assistant'}): ${e.answer}`
}

function debugToText(d: DebugInfo): string {
  const ex = formatExchange
  return [
    '=== system prompt ===',
    d.system_prompt,
    '',
    `=== summaries — ${d.summaries.filter((s) => s.injected).length}/${d.summaries.length} injected ===`,
    ...(d.orientation_match ? ['orientation match'] : []),
    `threshold: ${d.threshold}`,
    ...d.summaries.flatMap((s) => [
      `--- ${s.label} — ${s.injected ? `INJECTED (${s.reason})` : `skipped (${s.reason})`} — sim ${s.similarity} ---`,
      s.text,
      '',
    ]),
    '',
    `=== raw tail — ${d.raw_tail.length} exchanges ===`,
    d.raw_tail.map(ex).join('\n\n'),
    '',
    `=== relevant earlier exchanges — ${d.rag.shown} of ${d.rag.merged} candidates ===`,
    d.rag.exchanges.map(ex).join('\n\n'),
    ...(d.web.length
      ? [
          '',
          `=== web content — ${d.web.filter((w) => w.fetched).length}/${d.web.length} pages fetched ===`,
          ...d.web.map((w) =>
            w.fetched
              ? `--- ${w.url}${w.title ? ` — ${w.title}` : ''} (${w.chars} chars)${w.carryover ? ` — carryover: ${w.reason}, sim ${w.similarity}` : ''} ---`
              : `--- ${w.url} — FETCH FAILED: ${w.error} ---`,
          ),
        ]
      : []),
    '',
    '=== question ===',
    d.question,
    '',
    '=== token usage ===',
    d.usage
      ? `prompt: ${d.usage.prompt} · completion: ${d.usage.completion} · total: ${d.usage.total}`
      : 'pending',
  ].join('\n')
}

function DebugSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div>
      <p className="font-semibold uppercase tracking-wide text-amber-700">
        {title}
      </p>
      <div className="mt-1 max-h-64 overflow-auto">{children}</div>
    </div>
  )
}

export default function DebugDetails({ debug }: { debug: DebugInfo }) {
  const [copied, setCopied] = useState(false)
  return (
    <details className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs">
      <summary className="flex cursor-pointer select-none items-center justify-between font-medium text-amber-800">
        <span>
          debug — {debug.raw_tail.length} tail · {debug.rag.shown} rag ·{' '}
          {debug.summaries.filter((s) => s.injected).length}/
          {debug.summaries.length} summaries
        </span>
        <button
          onClick={async (e) => {
            e.preventDefault()
            e.stopPropagation()
            await navigator.clipboard.writeText(debugToText(debug))
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-amber-700 hover:bg-amber-100"
          title="Copy debug info"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'copied' : 'copy'}
        </button>
      </summary>
      <div className="mt-2 space-y-3">
        <DebugSection title="system prompt">
          <pre className="whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700">
            {debug.system_prompt}
          </pre>
        </DebugSection>

        <DebugSection
          title={`summaries — ${debug.summaries.filter((s) => s.injected).length}/${debug.summaries.length} injected${debug.orientation_match ? ' · orientation' : ''}`}
        >
          <p className="text-zinc-500">threshold {debug.threshold}</p>
          {debug.summaries.map((s, j) => (
            <div key={j} className="mt-2">
              <p
                className={`font-medium ${
                  s.injected ? 'text-emerald-700' : 'text-zinc-400'
                }`}
              >
                {s.label} —{' '}
                {s.injected
                  ? `INJECTED (${s.reason})`
                  : `skipped (${s.reason})`}{' '}
                · sim {s.similarity}
              </p>
              <pre className="mt-0.5 whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700">
                {s.text}
              </pre>
            </div>
          ))}
        </DebugSection>

        <DebugSection
          title={`raw tail — ${debug.raw_tail.length} exchanges (id > watermark, ≤1200 chars each)`}
        >
          {debug.raw_tail.map((ex, j) => (
            <pre
              key={j}
              className="mt-1 whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700"
            >
              {formatExchange(ex)}
            </pre>
          ))}
        </DebugSection>

        <DebugSection
          title={`relevant earlier exchanges — ${debug.rag.shown} of ${debug.rag.merged} candidates (vec ${debug.rag.vector_candidates} + bm25 ${debug.rag.keyword_candidates}, ≤800 chars each)`}
        >
          {debug.rag.exchanges.map((ex, j) => (
            <pre
              key={j}
              className="mt-1 whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700"
            >
              {formatExchange(ex)}
            </pre>
          ))}
        </DebugSection>

        {debug.web.length > 0 && (
          <DebugSection
            title={`web content — ${debug.web.filter((w) => w.fetched).length}/${debug.web.length} pages fetched`}
          >
            {debug.web.map((w, j) => (
              <p key={j} className="mt-1 font-mono text-[11px] leading-relaxed">
                {w.fetched ? (
                  <span className="text-emerald-700">
                    {w.url}
                    {w.title ? ` — ${w.title}` : ''} · {w.chars} chars injected
                    {w.carryover && (
                      <span className="text-zinc-500">
                        {' '}
                        · carryover: {w.reason}
                        {w.similarity != null && `, sim ${w.similarity}`}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-red-600">
                    {w.url} — fetch failed: {w.error}
                  </span>
                )}
              </p>
            ))}
          </DebugSection>
        )}

        <DebugSection title="question">
          <pre className="whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700">
            {debug.question}
          </pre>
        </DebugSection>

        <DebugSection title="token usage">
          {debug.usage ? (
            <p className="font-mono text-[11px] text-zinc-700">
              prompt: {debug.usage.prompt.toLocaleString()} · completion:{' '}
              {debug.usage.completion.toLocaleString()} · total:{' '}
              {debug.usage.total.toLocaleString()}
            </p>
          ) : (
            <p className="text-zinc-400">
              measuring… (available after response finishes)
            </p>
          )}
        </DebugSection>
      </div>
    </details>
  )
}
