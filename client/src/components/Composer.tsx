import type { RefObject } from 'react'
import { ImagePlus, Square, X } from 'lucide-react'
import type { ModelInfo } from '../client'
import ModelSelect from './ModelSelect'
import PersonaSelect from './PersonaSelect'

export type PendingImage = { name: string; preview: string }

/** The input bar: persona/model chips, image attachments, textarea,
 *  and the stop button while streaming. */
export default function Composer({
  input,
  onInputChange,
  onSend,
  sending,
  onStop,
  textareaRef,
  fileInputRef,
  pendingImages,
  onRemoveImage,
  onAddImages,
  chatUuid,
  personaReady,
  lockedPersonaId,
  pendingPersonaId,
  onPersonaChange,
  selectedModel,
  models,
  onModelChange,
  think,
  onThinkChange,
  visionSupported,
}: {
  input: string
  onInputChange: (v: string) => void
  onSend: () => void
  sending: boolean
  onStop: () => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
  fileInputRef: RefObject<HTMLInputElement | null>
  pendingImages: PendingImage[]
  onRemoveImage: (index: number) => void
  onAddImages: (files: FileList | File[]) => void
  chatUuid?: string
  personaReady: boolean
  lockedPersonaId: number | null
  pendingPersonaId: number | null
  onPersonaChange: (id: number) => void
  selectedModel: string
  models: ModelInfo[]
  onModelChange: (name: string) => void
  think: boolean
  onThinkChange: (v: boolean) => void
  visionSupported: boolean
}) {
  return (
    <div className="px-4 pb-4">
      <div className="mx-auto max-w-3xl rounded-2xl bg-white p-2 shadow-sm">
        {pendingImages.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1 pt-1 pb-1.5">
            {pendingImages.map((img, i) => (
              <div key={i} className="relative">
                <img
                  src={img.preview}
                  alt={img.name}
                  className="h-14 w-14 rounded-lg object-cover ring-1 ring-zinc-200"
                />
                <button
                  onClick={() => onRemoveImage(i)}
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-zinc-800 p-0.5 text-white hover:bg-zinc-600"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            onAddImages(e.target.files ?? [])
            e.target.value = ''
          }}
        />
        <div className="flex flex-wrap items-end gap-2">
          {(!chatUuid || personaReady) && (
            <PersonaSelect
              chatUuid={chatUuid}
              value={chatUuid ? lockedPersonaId : pendingPersonaId}
              onChange={onPersonaChange}
              chatModel={selectedModel}
            />
          )}
          <ModelSelect
            models={models}
            value={selectedModel}
            onChange={onModelChange}
            think={think}
            onThinkChange={onThinkChange}
          />
          {visionSupported && models.length > 0 && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="order-3 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 md:order-4"
              title="Attach image"
            >
              <ImagePlus size={16} />
            </button>
          )}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSend()
              }
            }}
            placeholder="What's on your mind?"
            rows={1}
            className="no-scrollbar order-4 min-w-0 flex-1 basis-full resize-none rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none placeholder:text-teal-deep/40 focus:border-teal-soft md:order-3 md:basis-0"
          />
          {sending && (
            <button
              type="button"
              onClick={onStop}
              className="order-5 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-500 hover:bg-rose-100"
              title="Stop generating — nothing will be saved"
            >
              <Square size={14} fill="currentColor" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
