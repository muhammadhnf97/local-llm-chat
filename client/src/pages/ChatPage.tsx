import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { getChatChatChatUuidGet } from '../client'
import type { ChatDetail, Message } from '../client'
import { ArrowUp, Bug, Check, Copy, PanelLeft, X } from 'lucide-react'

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
  summary: {
    injected: boolean
    reason: string
    similarity: number | null
    threshold: number
    orientation_match: boolean
    text: string | null
    counter_instruction?: boolean
  }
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
    `=== summary — ${
      d.summary.injected ? `INJECTED (${d.summary.reason})` : `skipped (${d.summary.reason})`
    } ===`,
    `similarity: ${d.summary.similarity ?? 'n/a'} vs threshold ${d.summary.threshold}` +
      (d.summary.orientation_match ? ' · orientation match' : '') +
      (d.summary.counter_instruction ? ' · counter-instruction' : ''),
    d.summary.text ?? '',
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
  const bottomRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const smoothScroll = useRef(false)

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

  async function send() {
    const query = input.trim()
    if (!query || sending) return
    setInput('')
    setSending(true)
    const userIndex = messages.length
    stickToBottom.current = true
    smoothScroll.current = true
    setMessages((m) => [
      ...m,
      { role: 'user', content: query },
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
      <div className="relative flex-1 min-h-0">
        <header className="absolute inset-x-0 top-0 z-10 flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={onOpenSidebar}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-200/70 md:hidden"
              title="Open sidebar"
            >
              <PanelLeft size={18} />
            </button>
            <h2 className="truncate text-sm font-medium text-zinc-800">
              {chat?.title || (uuid ? '…' : 'New chat')}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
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

        <div
          className="chat-bg h-full overflow-y-auto px-6 pb-6 pt-16"
          onScroll={(e) => {
            const el = e.currentTarget
            stickToBottom.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 80
          }}
        >
          {loading && (
            <p className="text-sm text-zinc-400">Loading history…</p>
          )}
          {!loading && messages.length === 0 && (
            <div className="flex h-full items-center justify-center">
              <div className="text-center">
                <h2 className="text-lg font-medium text-zinc-700">
                  {uuid ? 'Empty conversation' : 'New chat'}
                </h2>
                <p className="mt-1 text-sm text-zinc-400">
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
                <div key={i} className="flex flex-col gap-2">
                  <div
                    className={`flex items-start gap-2.5 ${isThinking ? 'thinking-fade' : ''} ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                  >
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                      isUser ? 'bg-zinc-900 text-white' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {isUser ? 'U' : 'P'}
                  </div>
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                      isUser ? 'bg-zinc-900 text-white' : 'bg-zinc-200 text-zinc-900'
                    }`}
                  >
                    {msg.role === 'assistant' && !msg.content ? (
                      <span className="text-zinc-500">
                        qwen is thinking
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
                  {isUser && debugInfo?.index === i && (
                    <details className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs">
                      <summary className="flex cursor-pointer select-none items-center justify-between font-medium text-amber-800">
                        <span>
                          debug — {debugInfo.raw_tail.length} tail ·{' '}
                          {debugInfo.rag.shown} rag · summary{' '}
                          {debugInfo.summary.injected ? 'injected' : 'skipped'}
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
                          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-700">
                            {debugInfo.system_prompt}
                          </pre>
                        </DebugSection>

                        <DebugSection
                          title={`summary — ${
                            debugInfo.summary.injected
                              ? `INJECTED (${debugInfo.summary.reason})`
                              : `skipped (${debugInfo.summary.reason})`
                          }`}
                        >
                          <p className="text-zinc-500">
                            similarity:{' '}
                            {debugInfo.summary.similarity ?? 'n/a'} vs
                            threshold {debugInfo.summary.threshold}
                            {debugInfo.summary.orientation_match &&
                              ' · orientation match'}
                            {debugInfo.summary.counter_instruction &&
                              ' · counter-instruction added'}
                          </p>
                          {debugInfo.summary.text && (
                            <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-700">
                              {debugInfo.summary.text}
                            </pre>
                          )}
                        </DebugSection>

                        <DebugSection
                          title={`raw tail — ${debugInfo.raw_tail.length} exchanges (id > watermark, ≤1200 chars each)`}
                        >
                          {debugInfo.raw_tail.map((ex, j) => (
                            <pre
                              key={j}
                              className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-700"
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
                              className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-700"
                            >
                              {`Q: ${ex.question}\nA: ${ex.answer}`}
                            </pre>
                          ))}
                        </DebugSection>

                        <DebugSection title="question">
                          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-700">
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
      </div>

      <div className="border-t border-zinc-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder="Message PicLabel…"
            rows={1}
            className="flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none placeholder:text-zinc-400 focus:border-zinc-400"
          />
          <button
            onClick={send}
            disabled={sending || !input.trim()}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-white transition-colors hover:bg-zinc-700 disabled:opacity-40"
          >
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
