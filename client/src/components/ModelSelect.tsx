import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { ModelInfo } from '../client'
import { CAPS_LABELS, visibleCaps } from '../lib/modelCaps'

export default function ModelSelect({
  models,
  value,
  onChange,
  think,
  onThinkChange,
}: {
  models: ModelInfo[]
  value: string
  onChange: (name: string) => void
  think: boolean
  onThinkChange: (v: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const selected = models.find((m) => m.name === value)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (models.length === 0) return null

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 w-full cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-600 outline-none focus:border-teal-soft"
        title={selected?.name}
      >
        {selected && (
          <span className="rounded-lg bg-teal-soft/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-deep">
            {selected.name.slice(0, 4)}
          </span>
        )}
        <ChevronDown
          size={12}
          className={`text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-1.5 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-white py-1 shadow-lg ring-1 ring-zinc-200">
          {models.map((m) => {
            const caps = visibleCaps(m.capabilities)
            const canThink = m.capabilities?.includes('thinking')
            const isSelected = m.name === value
            return (
              <div
                key={m.name}
                className="flex items-start gap-1 rounded-lg px-1 py-1 hover:bg-zinc-50"
              >
                <button
                  type="button"
                  onClick={() => {
                    onChange(m.name)
                    setOpen(false)
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 px-1.5 py-0.5 text-left"
                >
                  <span className="flex w-full items-center gap-1.5 text-xs text-zinc-700">
                    <Check
                      size={12}
                      className={
                        isSelected ? 'text-teal-deep' : 'text-transparent'
                      }
                    />
                    <span className="truncate">{m.name}</span>
                    {m.is_default && (
                      <span className="text-amber-500" title="default">
                        ★
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-1 pl-4.5">
                    {caps.map((c) => (
                      <span
                        key={c}
                        className="rounded bg-zinc-100 px-1 py-px text-[9px] uppercase tracking-wide text-zinc-400"
                      >
                        {CAPS_LABELS[c]}
                      </span>
                    ))}
                    {canThink && (
                      <label
                        className="ml-1 flex cursor-pointer items-center gap-1 text-[10px] text-zinc-400"
                        title="Enable thinking for this model"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected && think}
                          onChange={(e) => onThinkChange(e.target.checked)}
                          className="h-3 w-3 accent-teal-soft"
                        />
                        think
                      </label>
                    )}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
