import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { Message } from '../client'
import type { DebugInfo } from './DebugPanel'
import DebugDetails from './DebugPanel'
import PersonaAvatar from './PersonaAvatar'

export default function ChatMessage({
  msg,
  index,
  isLast,
  thinking,
  sending,
  thinkingModel,
  personaName,
  debug,
  onImageClick,
}: {
  msg: Message
  index: number
  isLast: boolean
  thinking: string
  sending: boolean
  thinkingModel: string
  personaName?: string | null
  debug: DebugInfo | null
  onImageClick: (src: string) => void
}) {
  const isUser = msg.role === 'user'
  const isThinking = msg.role === 'assistant' && !msg.content
  return (
    <div
      id={isUser ? `ex-${Math.floor(index / 2)}` : undefined}
      className={`flex gap-2.5 ${isUser ? 'flex-row-reverse scroll-mt-20' : ''} ${isThinking ? 'thinking-fade' : ''}`}
    >
      {isUser ? (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center self-start rounded-full bg-teal-soft text-sm font-semibold text-white">
          U
        </div>
      ) : (
        <PersonaAvatar
          name={personaName ?? 'assistant'}
          url={msg.persona_avatar_url}
          className="h-10 w-10 text-sm"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div
          className={`w-fit max-w-[80%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-6 ${
            isUser
              ? 'self-end bg-teal-soft text-white'
              : 'bg-zinc-100 text-zinc-900'
          }`}
        >
          <p
            className={`text-[15px] font-bold uppercase tracking-wide ${
              isUser ? 'text-white/80' : 'text-teal-deep'
            }`}
          >
            {isUser ? 'You' : personaName ?? 'assistant'}
          </p>
          {msg.role === 'assistant' && !msg.content ? (
            <span className="text-zinc-500">
              {personaName ?? thinkingModel} is
              thinking
              <span className="typing-dot">.</span>
              <span className="typing-dot">.</span>
              <span className="typing-dot">.</span>
            </span>
          ) : isUser ? (
            <span className="whitespace-pre-wrap wrap-break-word">{msg.content}</span>
          ) : (
            <div className="md">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeHighlight]}
              >
                {msg.content}
              </ReactMarkdown>
            </div>
          )}
        </div>
        {isUser && msg.images && msg.images.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {msg.images.map((src, j) => (
              <img
                key={j}
                src={src}
                alt=""
                onClick={() => onImageClick(src)}
                className="h-44 w-auto max-w-[220px] cursor-zoom-in rounded-2xl object-contain"
              />
            ))}
          </div>
        )}
        {isLast && msg.role === 'assistant' && thinking && (
          <details
            open={sending}
            className="rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-500"
          >
            <summary className="cursor-pointer select-none font-medium">
              thinking…
            </summary>
            <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap">
              {thinking}
            </p>
          </details>
        )}
        {!isUser &&
          (msg as { tool_fetches?: { url: string }[] }).tool_fetches && (
            <div className="flex flex-col gap-0.5">
              {(msg as { tool_fetches?: { url: string }[] }).tool_fetches!.map(
                (tf, i) => (
                  <span
                    key={i}
                    className="font-mono text-[10px] text-zinc-400"
                  >
                    ⌄ fetched {tf.url}
                  </span>
                )
              )}
            </div>
          )}
        {!isUser && msg.web_images && msg.web_images.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap gap-1.5">
            {msg.web_images.map((wi, i) => (
              <div
                key={i}
                className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50/60 py-1 pl-1 pr-2.5"
              >
                <img
                  src={wi.url}
                  alt={wi.alt}
                  title={wi.alt}
                  loading="lazy"
                  onClick={() => onImageClick(wi.url)}
                  onError={(e) => {
                    ;(e.target as HTMLImageElement).style.display = 'none'
                  }}
                  className="h-8 max-w-16 cursor-zoom-in rounded border border-zinc-100 bg-white object-contain p-0.5"
                />
                <span className="max-w-36 text-[11px] leading-tight text-zinc-600">
                  {wi.alt}
                </span>
              </div>
            ))}
          </div>
        )}
        {isUser && debug && <DebugDetails debug={debug} />}
      </div>
    </div>
  )
}
