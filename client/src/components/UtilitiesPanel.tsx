import type { ChatDetail } from '../client'
import TopicsCard from './TopicsCard'

const card = 'rounded-xl bg-zinc-50/80 p-3 ring-1 ring-zinc-200/70'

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
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-3">
      {hasSegments && (
        <div className={`${card} max-h-96 shrink-0 overflow-hidden`}>
          <TopicsCard chat={chat} onNavigate={onNavigate} />
        </div>
      )}
      {images.length > 0 && (
        <div
          className={`${card} flex max-h-96 shrink-0 flex-col gap-2 overflow-y-auto`}
        >
          <h4 className="px-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Media
          </h4>
          <div className="grid grid-cols-3 gap-2 px-1 pb-1">
            {images.map((src, i) => (
              <img
                key={i}
                src={src}
                alt=""
                onClick={() => onImageClick(src)}
                onError={(e) => {
                  ;(e.target as HTMLImageElement).style.display = 'none'
                }}
                className="aspect-square w-full cursor-zoom-in rounded-lg object-cover ring-1 ring-zinc-200"
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
