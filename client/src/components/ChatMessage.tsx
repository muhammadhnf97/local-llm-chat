import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { Message } from '../client'
import type { DebugInfo } from './DebugPanel'
import DebugDetails from './DebugPanel'

export default function ChatMessage({
  msg,
  index,
  isLast,
  thinking,
  sending,
  thinkingModel,
  debug,
  onImageClick,
}: {
  msg: Message
  index: number
  isLast: boolean
  thinking: string
  sending: boolean
  thinkingModel: string
  debug: DebugInfo | null
  onImageClick: (src: string) => void
}) {
  const isUser = msg.role === 'user'
  const isThinking = msg.role === 'assistant' && !msg.content
  return (
    <div
      id={isUser ? `ex-${Math.floor(index / 2)}` : undefined}
      className={`flex flex-col gap-2 ${isUser ? 'scroll-mt-20' : ''}`}
    >
      <div
        className={`flex items-start gap-2.5 ${isThinking ? 'thinking-fade' : ''} ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
      >
        <div
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
            isUser ? 'bg-teal-soft text-white' : 'bg-zinc-300 text-zinc-700'
          }`}
        >
          {isUser ? 'U' : 'P'}
        </div>
        <div
          className={`max-w-[80%] rounded-2xl px-4 py-3 text-[15px] leading-7 ${
            isUser ? 'bg-teal-soft text-white' : 'bg-zinc-100 text-zinc-900'
          }`}
        >
          {msg.role === 'assistant' && !msg.content ? (
            <span className="text-zinc-500">
              {thinkingModel} is
              thinking
              <span className="typing-dot">.</span>
              <span className="typing-dot">.</span>
              <span className="typing-dot">.</span>
            </span>
          ) : isUser ? (
            <span className="whitespace-pre-wrap">{msg.content}</span>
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
      </div>
      {isUser && msg.images && msg.images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-2 pr-10">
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
          className="ml-10 rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-500"
        >
          <summary className="cursor-pointer select-none font-medium">
            thinking…
          </summary>
          <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap">
            {thinking}
          </p>
        </details>
      )}
      {isUser && debug && <DebugDetails debug={debug} />}
    </div>
  )
}
