import { useEffect, useState } from 'react'
import {
  listModelsModelsGet,
  ollamaStatusOllamaStatusGet,
  readSettingsSettingsGet,
} from '../client'
import type { ModelInfo, OllamaStatus, SettingsOut } from '../client'
import PersonaLibrary from './PersonaLibrary'
import ModelsTab from './ModelsTab'
import OptimizationTab from './OptimizationTab'
import { X } from 'lucide-react'

export default function SettingsModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [tab, setTab] = useState<'models' | 'personas' | 'optimization'>(
    'models'
  )
  const [prefs, setPrefs] = useState<SettingsOut | null>(null)
  const [ollama, setOllama] = useState<OllamaStatus | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listModelsModelsGet().then(({ data }) => {
      if (!cancelled) setModels(data ?? [])
    })
    ollamaStatusOllamaStatusGet().then(({ data }) => {
      if (!cancelled && data) setOllama(data)
    })
    readSettingsSettingsGet().then(({ data }) => {
      if (!cancelled && data) setPrefs(data)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  // never unmounts — hidden instead of unmounted so in-flight model
  // pulls keep streaming and search state survives close/reopen
  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 ${open ? '' : 'hidden'}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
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
          {(['models', 'personas', 'optimization'] as const).map((t) => (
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

        <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          {tab === 'models' && (
            <ModelsTab
              models={models}
              setModels={setModels}
              ollama={ollama}
              setOllama={setOllama}
            />
          )}

          {tab === 'personas' && (
            <>
              <p className="mb-3 text-[11px] text-zinc-400">
                Named assistants with their own prompt, routing hint, and
                optional model. Chosen when a chat is created — locked once
                the conversation starts.
              </p>
              <div className="max-h-[55vh] overflow-y-auto">
                <PersonaLibrary models={models ?? []} />
              </div>
            </>
          )}

          {tab === 'optimization' && (
            <OptimizationTab prefs={prefs} setPrefs={setPrefs} />
          )}
        </div>
      </div>
    </div>
  )
}
