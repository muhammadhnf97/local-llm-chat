import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useParams } from 'react-router'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { getChatChatChatUuidGet, listModelsModelsGet } from '../client'
import type { ChatDetail, Message, ModelInfo } from '../client'
import { Bug, Check, ChevronLeft, Copy, ImagePlus, PanelLeft, Wrench, X } from 'lucide-react'
import ModelSelect from '../components/ModelSelect'

const MAX_IMAGE_BYTES = 1024 * 1024
const MAX_IMAGE_DIM = 1600

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.onerror = rej
    r.readAsDataURL(blob)
  })
}

async function fileToDataUrl(f: File): Promise<string> {
  if (f.size <= MAX_IMAGE_BYTES) return blobToDataUrl(f)
  const bitmap = await createImageBitmap(f)
  let scale = Math.min(
    1,
    MAX_IMAGE_DIM / Math.max(bitmap.width, bitmap.height)
  )
  for (let i = 0; i < 10; i++) {
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h)
    const blob = await new Promise<Blob | null>((res) =>
      canvas.toBlob(res, 'image/jpeg', 0.82)
    )
    if (blob && blob.size <= MAX_IMAGE_BYTES) return blobToDataUrl(blob)
    scale *= 0.75
  }
  return blobToDataUrl(f) // fallback: original (shouldn't happen)
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(iso).toLocaleDateString()
}

function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return `${n}`
}

interface DebugInfo {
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
  raw_tail: { question: string; answer: string }[]
  rag: {
    vector_candidates: number
    keyword_candidates: number
    merged: number
    shown: number
    exchanges: { question: string; answer: string }[]
  }
  question: string
  usage?: { prompt: number; completion: number; total: number } | null
}

function debugToText(d: DebugInfo): string {
  const ex = (e: { question: string; answer: string }) =>
    `Q: ${e.question}\nA: ${e.answer}`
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

function TopicsCard({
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
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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

function UtilitiesSections({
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

export default function ChatPage({
  onOpenSidebar,
}: {
  onOpenSidebar: () => void
}) {
  const { uuid } = useParams<{ uuid: string }>()
  const navigate = useNavigate()
  const [chat, setChat] = useState<ChatDetail | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [thinkEnabled, setThinkEnabled] = useState(false)
  const [thinking, setThinking] = useState('')
  const [models, setModels] = useState<ModelInfo[]>([])
  const [selectedModel, setSelectedModel] = useState(
    () => localStorage.getItem('piclabel-model') ?? ''
  )
  const [pendingImages, setPendingImages] = useState<
    { name: string; preview: string }[]
  >([])
  const [dragOver, setDragOver] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [utilsHidden, setUtilsHidden] = useState(false)
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [debugMode, setDebugMode] = useState(
    () => localStorage.getItem('piclabel-debug') === '1'
  )
  const [debugInfo, setDebugInfo] = useState<
    ({ index: number } & DebugInfo) | null
  >(null)
  const [copiedDebug, setCopiedDebug] = useState(false)
  const [topicsOpen, setTopicsOpen] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const stickToBottom = useRef(true)
  const smoothScroll = useRef(false)

  useEffect(() => {
    listModelsModelsGet().then(({ data }) => {
      if (!data) return
      setModels(data)
      setSelectedModel((cur) => {
        if (cur && data.some((m) => m.name === cur)) return cur
        const def = data.find((m) => m.is_default) ?? data[0]
        return def?.name ?? ''
      })
    })
  }, [])

  useEffect(() => {
    localStorage.setItem('piclabel-model', selectedModel)
  }, [selectedModel])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 84)}px`
  }, [input])

  useEffect(() => {
    async function load() {
      if (!uuid) {
        setChat(null)
        setMessages([])
        return
      }
      setLoading(true)
      setError(null)
      const { data } = await getChatChatChatUuidGet({
        path: { chat_uuid: uuid },
      })
      if (data) {
        setChat(data)
        setMessages(data.messages)
      } else {
        setChat(null)
        setMessages([])
        setError("This conversation doesn't exist or was deleted.")
      }
      setLoading(false)
    }
    load()
  }, [uuid])

  useEffect(() => {
    if (stickToBottom.current) {
      bottomRef.current?.scrollIntoView({
        behavior: smoothScroll.current ? 'smooth' : 'auto',
      })
      smoothScroll.current = false
    }
  }, [messages])

  async function refreshMeta() {
    if (!uuid) return
    const { data } = await getChatChatChatUuidGet({
      path: { chat_uuid: uuid },
    })
    if (data) setChat(data)
  }

  const thinkSupported =
    models.find((m) => m.name === selectedModel)?.capabilities.includes(
      'thinking'
    ) ?? true

  const visionSupported =
    models.find((m) => m.name === selectedModel)?.capabilities.includes(
      'vision'
    ) ?? false

  const chatImages = [...new Set(messages.flatMap((m) => m.images ?? []))]
  const hasMedia = chatImages.length > 0
  const hasSegments = (chat?.segments.length ?? 0) > 0
  const hasUtilities = hasMedia || hasSegments

  function addImageFiles(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('image/')) continue
      fileToDataUrl(f).then((url) =>
        setPendingImages((p) => [...p, { name: f.name, preview: url }])
      )
    }
  }

  async function send() {
    const query =
      input.trim() ||
      (pendingImages.length ? '(see attached image)' : '')
    if (!query || sending) return
    const sentImages = visionSupported
      ? pendingImages.map((i) => i.preview)
      : []
    setInput('')
    setPendingImages([])
    setThinking('')
    setSending(true)
    const userIndex = messages.length
    stickToBottom.current = true
    smoothScroll.current = true
    setMessages((m) => [
      ...m,
      {
        role: 'user',
        content: query,
        images: sentImages.length ? sentImages : undefined,
      },
      { role: 'assistant', content: '' },
    ])

    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          chat_id: uuid ?? null,
          debug: debugMode,
          think: thinkEnabled && thinkSupported,
          model: selectedModel || null,
          images: sentImages.length ? sentImages : null,
        }),
      })
      if (res.status === 404) {
        setMessages((m) => m.slice(0, -2))
        setInput(query)
        setError("This conversation doesn't exist or was deleted.")
        return
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let newChatId: string | null = null
      let streamDone = false

      while (!streamDone) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const event of events) {
          if (!event.startsWith('data:')) continue
          const data = JSON.parse(event.slice(5))
          if (data.debug) {
            setDebugInfo({ index: userIndex, ...data.debug })
          } else if (data.debug_usage) {
            setDebugInfo((d) =>
              d ? { ...d, usage: data.debug_usage } : d
            )
          } else if (data.thinking) {
            setThinking((t) => t + data.thinking)
          } else if (data.token) {
            setMessages((m) => {
              const copy = [...m]
              copy[copy.length - 1] = {
                role: 'assistant',
                content: copy[copy.length - 1].content + data.token,
              }
              return copy
            })
          } else if (data.chat_id) {
            newChatId = data.chat_id
          }
          if (data.done) streamDone = true
        }
      }
      await reader.cancel().catch(() => {})

      if (newChatId && !uuid) {
        navigate(`/chat/${newChatId}`, { replace: true })
      } else {
        refreshMeta()
      }
    } catch {
      setMessages((m) => m.slice(0, -1))
      setInput(query)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 min-h-0 flex-col">
        <header className="z-10 flex shrink-0 items-center justify-between border-b border-zinc-200/60 bg-white px-4 py-3 md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={onOpenSidebar}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/70 md:hidden"
              title="Open sidebar"
            >
              <PanelLeft size={18} />
            </button>
            <h2 className="truncate text-sm font-medium text-teal-deep">
              {chat?.title || (uuid ? '…' : 'New chat')}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {hasUtilities && (
            <button
              onClick={() => setTopicsOpen((v) => !v)}
              className={`rounded-lg p-1.5 lg:hidden ${
                topicsOpen
                  ? 'bg-teal-soft/20 text-teal-deep'
                  : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600'
              }`}
              title="Utilities"
            >
              <Wrench size={16} />
            </button>
            )}
            <button
              onClick={() => {
                const next = !debugMode
                setDebugMode(next)
                localStorage.setItem('piclabel-debug', next ? '1' : '0')
              }}
              className={`rounded-lg p-1.5 ${
                debugMode
                  ? 'bg-amber-100 text-amber-700'
                  : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600'
              }`}
              title={debugMode ? 'Debug mode on — click to hide' : 'Debug mode off — click to show LLM prompt'}
            >
              <Bug size={16} />
            </button>
            {chat && (
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <span>{chat.message_count} msgs</span>
                <span>·</span>
                <span>{formatTokens(chat.tokens)} tok</span>
                <span>·</span>
                <span>{timeAgo(chat.updated_at)}</span>
              </div>
            )}
          </div>
        </header>

        <div className="chat-bg flex min-h-0 flex-1">
        {(hasMedia || hasSegments) && !utilsHidden && (
        <aside className="hidden w-80 shrink-0 flex-col overflow-hidden border-r border-zinc-200/60 bg-white lg:flex">
          <div className="flex items-center justify-between px-4 pb-1 pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Utilities
            </h3>
            <button
              onClick={() => setUtilsHidden(true)}
              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
              title="Hide utilities panel"
            >
              <ChevronLeft size={14} />
            </button>
          </div>
          <UtilitiesSections
            chat={chat}
            images={chatImages}
            onImageClick={setLightbox}
          />
        </aside>
        )}
        {(hasMedia || hasSegments) && utilsHidden && (
        <button
          onClick={() => setUtilsHidden(false)}
          className="hidden w-9 shrink-0 cursor-pointer flex-col items-center gap-2 border-r border-zinc-200/60 bg-white py-3 text-zinc-400 transition-colors hover:text-teal-deep lg:flex"
          title="Show utilities panel"
        >
          <Wrench size={15} />
          <span className="text-[10px] font-medium uppercase tracking-wider [writing-mode:vertical-rl]">
            Utilities
          </span>
        </button>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
        <div
          className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto px-6 pb-6"
          onScroll={(e) => {
            const el = e.currentTarget
            stickToBottom.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80
          }}
          onDragOver={(e) => {
            e.preventDefault()
            if (visionSupported) setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (visionSupported) addImageFiles(e.dataTransfer.files)
          }}
        >
          {dragOver && visionSupported && (
            <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-teal-soft bg-teal-soft/10 text-sm font-medium text-teal-deep">
              Drop images to attach
            </div>
          )}
          {loading && (
            <p className="text-sm text-zinc-400">Loading history…</p>
          )}
          {!loading && messages.length === 0 && (
            <div className="flex h-full items-center justify-center">
              <div className="rounded-xl bg-white/50 px-5 py-3 text-center backdrop-blur-sm">
                <h2 className="text-lg font-medium text-zinc-900">
                  {uuid ? 'Empty conversation' : 'New chat'}
                </h2>
                <p className="mt-1 text-sm text-zinc-600">
                  Ask anything — qwen is listening
                </p>
              </div>
            </div>
          )}

          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {error && (
              <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                <span>{error}</span>
                <button
                  onClick={() => setError(null)}
                  className="text-amber-600 hover:text-amber-800"
                >
                  <X size={14} />
                </button>
              </div>
            )}
            {messages.map((msg, i) => {
              const isUser = msg.role === 'user'
              const isThinking = msg.role === 'assistant' && !msg.content
              return (
                <div
                  key={i}
                  id={isUser ? `ex-${Math.floor(i / 2)}` : undefined}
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
                        {(selectedModel || 'model').split('/').pop()} is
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
                          onClick={() => setLightbox(src)}
                          className="h-44 w-auto max-w-[220px] cursor-zoom-in rounded-2xl object-contain"
                        />
                      ))}
                    </div>
                  )}
                  {i === messages.length - 1 &&
                    msg.role === 'assistant' &&
                    thinking && (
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
                  {isUser && debugInfo?.index === i && (
                    <details className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs">
                      <summary className="flex cursor-pointer select-none items-center justify-between font-medium text-amber-800">
                        <span>
                          debug — {debugInfo.raw_tail.length} tail ·{' '}
                          {debugInfo.rag.shown} rag ·{' '}
                          {debugInfo.summaries.filter((s) => s.injected).length}/
                          {debugInfo.summaries.length} summaries
                        </span>
                        <button
                          onClick={async (e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            await navigator.clipboard.writeText(
                              debugToText(debugInfo)
                            )
                            setCopiedDebug(true)
                            setTimeout(() => setCopiedDebug(false), 1500)
                          }}
                          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-amber-700 hover:bg-amber-100"
                          title="Copy debug info"
                        >
                          {copiedDebug ? <Check size={12} /> : <Copy size={12} />}
                          {copiedDebug ? 'copied' : 'copy'}
                        </button>
                      </summary>
                      <div className="mt-2 space-y-3">
                        <DebugSection title="system prompt">
                          <pre className="whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700">
                            {debugInfo.system_prompt}
                          </pre>
                        </DebugSection>

                        <DebugSection
                          title={`summaries — ${debugInfo.summaries.filter((s) => s.injected).length}/${debugInfo.summaries.length} injected${debugInfo.orientation_match ? ' · orientation' : ''}`}
                        >
                          <p className="text-zinc-500">
                            threshold {debugInfo.threshold}
                          </p>
                          {debugInfo.summaries.map((s, j) => (
                            <div key={j} className="mt-2">
                              <p
                                className={`font-medium ${
                                  s.injected
                                    ? 'text-emerald-700'
                                    : 'text-zinc-400'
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
                          title={`raw tail — ${debugInfo.raw_tail.length} exchanges (id > watermark, ≤1200 chars each)`}
                        >
                          {debugInfo.raw_tail.map((ex, j) => (
                            <pre
                              key={j}
                              className="mt-1 whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700"
                            >
                              {`Q: ${ex.question}\nA: ${ex.answer}`}
                            </pre>
                          ))}
                        </DebugSection>

                        <DebugSection
                          title={`relevant earlier exchanges — ${debugInfo.rag.shown} of ${debugInfo.rag.merged} candidates (vec ${debugInfo.rag.vector_candidates} + bm25 ${debugInfo.rag.keyword_candidates}, ≤800 chars each)`}
                        >
                          {debugInfo.rag.exchanges.map((ex, j) => (
                            <pre
                              key={j}
                              className="mt-1 whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700"
                            >
                              {`Q: ${ex.question}\nA: ${ex.answer}`}
                            </pre>
                          ))}
                        </DebugSection>

                        <DebugSection title="question">
                          <pre className="whitespace-pre-wrap wrap-break-word font-mono text-[11px] leading-relaxed text-zinc-700">
                            {debugInfo.question}
                          </pre>
                        </DebugSection>

                        <DebugSection title="token usage">
                          {debugInfo.usage ? (
                            <p className="font-mono text-[11px] text-zinc-700">
                              prompt: {debugInfo.usage.prompt.toLocaleString()}{' '}
                              · completion:{' '}
                              {debugInfo.usage.completion.toLocaleString()} ·
                              total: {debugInfo.usage.total.toLocaleString()}
                            </p>
                          ) : (
                            <p className="text-zinc-400">
                              measuring… (available after response finishes)
                            </p>
                          )}
                        </DebugSection>
                      </div>
                    </details>
                  )}
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>
        </div>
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
                    onClick={() =>
                      setPendingImages((p) => p.filter((_, j) => j !== i))
                    }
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
              addImageFiles(e.target.files ?? [])
              e.target.value = ''
            }}
          />
          <div className="flex items-end gap-2">
          <ModelSelect
            models={models}
            value={selectedModel}
            onChange={setSelectedModel}
            think={thinkEnabled}
            onThinkChange={setThinkEnabled}
          />
          <div className="flex min-w-0 flex-1 items-end gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder="What's on your mind?"
            rows={1}
            className="no-scrollbar flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none placeholder:text-teal-deep/40 focus:border-teal-soft"
          />
          {visionSupported && models.length > 0 && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700"
              title="Attach image"
            >
              <ImagePlus size={16} />
            </button>
          )}
          </div>
          </div>
        </div>
        </div>
        </div>
        </div>
      </div>

      {hasUtilities && topicsOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden"
          onClick={() => setTopicsOpen(false)}
        />
      )}
      {hasUtilities && (
      <div
        className={`fixed inset-y-0 right-0 z-50 flex w-80 flex-col bg-white shadow-xl transition-transform duration-200 lg:hidden ${
          topicsOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Utilities
          </h3>
          <button
            onClick={() => setTopicsOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
          <UtilitiesSections
            chat={chat}
            images={chatImages}
            onImageClick={setLightbox}
            onNavigate={() => setTopicsOpen(false)}
          />
        </div>
      </div>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-6"
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox}
            alt=""
            className="max-h-full max-w-full rounded-lg object-contain"
          />
        </div>
      )}
    </div>
  )
}
