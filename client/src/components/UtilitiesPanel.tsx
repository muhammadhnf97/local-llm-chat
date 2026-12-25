import type { ChatDetail } from '../client'
import TopicsCard from './TopicsCard'

export default function UtilitiesPanel({
  chat,
  images,
  onImageClick,
  onNavigate,
}: {
  chat: ChatDetail | null
  images: string[]
  onImageClick: (src: string) => void
  onNavigate?: () => void
}) {
  const hasSegments = (chat?.segments.length ?? 0) > 0
  return (
    <>
      {hasSegments && (
        <div className="max-h-96 shrink-0">
          <TopicsCard chat={chat} onNavigate={onNavigate} />
        </div>
      )}
      {images.length > 0 && (
        <div className="flex max-h-96 shrink-0 flex-col gap-2 overflow-y-auto border-t border-zinc-200/60 px-4 pb-4 pt-3">
          <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Media
          </h4>
          <div className="grid grid-cols-3 gap-2">
            {images.map((src, i) => (
              <img
                key={i}
                src={src}
                alt=""
                onClick={() => onImageClick(src)}
                className="aspect-square w-full cursor-zoom-in rounded-lg object-cover ring-1 ring-zinc-200"
              />
            ))}
          </div>
        </div>
      )}
    </>
  )
}
