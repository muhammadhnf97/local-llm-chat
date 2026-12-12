import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { getChatChatChatUuidGet } from '../client'
import type { ChatDetail, Message } from '../client'
import { ArrowUp, PanelLeft } from 'lucide-react'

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
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    async function load() {
      if (!uuid) {
        setChat(null)
        setMessages([])
        return
      }
      setLoading(true)
      const { data } = await getChatChatChatUuidGet({
        path: { chat_uuid: uuid },
      })
      if (data) {
        setChat(data)
        setMessages(data.messages)
      }
      setLoading(false)
    }
    load()
  }, [uuid])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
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
    setMessages((m) => [
      ...m,
      { role: 'user', content: query },
      { role: 'assistant', content: '' },
    ])

    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, chat_id: uuid ?? null }),
      })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let newChatId: string | null = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const event of events) {
          if (!event.startsWith('data:')) continue
          const data = JSON.parse(event.slice(5))
          if (data.token) {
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
        }
      }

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
          {chat && (
            <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
              <span>{chat.message_count} msgs</span>
              <span>·</span>
              <span>{formatTokens(chat.tokens)} tok</span>
              <span>·</span>
              <span>{timeAgo(chat.updated_at)}</span>
            </div>
          )}
        </header>

        <div className="chat-bg h-full overflow-y-auto px-6 pb-6 pt-16">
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
            {messages.map((msg, i) => {
              const isUser = msg.role === 'user'
              return (
                <div
                  key={i}
                  className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                      isUser ? 'bg-zinc-900 text-white' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {isUser ? 'U' : 'P'}
                  </div>
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      isUser
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-200/70 text-zinc-900'
                    }`}
                  >
                    {msg.role === 'assistant' && !msg.content ? (
                      <span className="text-zinc-500">
                        qwen is thinking
                        <span className="typing-dot">.</span>
                        <span className="typing-dot">.</span>
                        <span className="typing-dot">.</span>
                      </span>
                    ) : (
                      msg.content
                    )}
                  </div>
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
