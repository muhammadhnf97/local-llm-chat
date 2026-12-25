import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChatDetail } from '../client'
import { timeAgo } from '../lib/format'

export default function TopicsCard({
  chat,
  onNavigate,
}: {
  chat: ChatDetail | null
  onNavigate?: () => void
}) {
  const [tip, setTip] = useState<{
    x: number
    y: number
    summary: string
    meta: string
  } | null>(null)
  return (
    <>
      <div className="no-scrollbar flex h-full flex-col gap-1 overflow-y-auto rounded-2xl p-4">
        <h3 className="px-1 pb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Topics
        </h3>
        {!chat || chat.segments.length === 0 ? (
          <p className="px-1 text-sm text-zinc-400">No topics yet</p>
        ) : (
          <div className="flex flex-col">
            {[...chat.segments].reverse().map((s, i, arr) => {
              const short =
                s.summary.length > 44
                  ? s.summary.slice(0, 44).trimEnd() + '…'
                  : s.summary
              const d = new Date(s.created_at)
              const hhmm = d
                .toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                  timeZone: 'Asia/Jakarta',
                })
                .replace(':', '.')
              return (
                <div key={s.start_id} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-teal-deep ring-4 ring-teal-soft/50" />
                    {i < arr.length - 1 && (
                      <span className="w-px flex-1 bg-teal-deep/40" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 pb-4">
                    <p className="text-[10px] tabular-nums text-zinc-500">
                      {hhmm}
                    </p>
                    <button
                      onClick={() => {
                        document
                          .getElementById(`ex-${s.start_idx}`)
                          ?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start',
                          })
                        onNavigate?.()
                      }}
                      onMouseEnter={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        setTip({
                          x: r.left,
                          y: r.bottom + 4,
                          summary: s.summary,
                          meta: `exchanges ${s.start_id}–${s.end_id} · ${timeAgo(s.created_at)}`,
                        })
                      }}
                      onMouseLeave={() => setTip(null)}
                      className="mt-0.5 block w-fit max-w-full cursor-pointer truncate rounded-full bg-white px-3 py-1.5 text-xs font-medium text-teal-deep ring-1 ring-zinc-200 shadow-sm hover:bg-zinc-50"
                    >
                      {short}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {tip &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[60] w-64 rounded-lg bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-zinc-100 shadow-lg"
            style={{ left: tip.x, top: tip.y }}
          >
            {tip.summary}
            <span className="mt-1 block text-zinc-400">{tip.meta}</span>
          </div>,
          document.body
        )}
    </>
  )
}
