import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { getChatChatChatUuidGet, listModelsModelsGet } from '../client'
import type { ChatDetail, Message, ModelInfo } from '../client'
import {
  Bug,
  ChevronLeft,
  PanelLeft,
  Wrench,
  X,
} from 'lucide-react'
import CastMenu from '../components/CastMenu'
import Composer from '../components/Composer'
import ChatMessage from '../components/ChatMessage'
import type { DebugInfo } from '../components/DebugPanel'
import UtilitiesPanel from '../components/UtilitiesPanel'
import { fileToDataUrl } from '../lib/images'
import { formatTokens, timeAgo } from '../lib/format'
import { readSSE } from '../lib/sse'

export default function ChatPage({
  onOpenSidebar,
}: {
  onOpenSidebar: () => void
}) {
  const { uuid } = useParams<{ uuid: string }>()
  const navigate = useNavigate()
  const [chat, setChat] = useState<ChatDetail | null>(null)
  const [pendingPersonaId, setPendingPersonaId] = useState<
    number | null
  >(null)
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
  const [utilsOpen, setUtilsOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [debugMode, setDebugMode] = useState(
    () => localStorage.getItem('piclabel-debug') === '1'
  )
  const [debugInfo, setDebugInfo] = useState<
    ({ index: number } & DebugInfo) | null
  >(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const stickToBottom = useRef(true)
  const smoothScroll = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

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
        setHasMore(data.has_more ?? false)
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

  async function loadOlder() {
    if (!uuid || loadingOlder) return
    const cursor = messages.find((m) => m.id != null)?.id
    if (cursor == null) return
    setLoadingOlder(true)
    const { data } = await getChatChatChatUuidGet({
      path: { chat_uuid: uuid },
      query: { before_id: cursor },
    })
    if (data) {
      setMessages((cur) => [...data.messages, ...cur])
      setHasMore(data.has_more ?? false)
    }
    setLoadingOlder(false)
  }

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

  const chatImages = [
    ...new Set(
      messages.flatMap((m) => [
        ...(m.images ?? []),
        ...(m.web_images?.map((wi) => wi.url) ?? []),
      ])
    ),
  ]
  const chatUrls = [
    ...new Set(
      messages
        .filter((m) => m.role === 'user')
        .flatMap((m) => m.content.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])
        .map((u) => u.replace(/[.,;:!?…]+$/, ''))
    ),
  ]
  const hasMedia = chatImages.length > 0
  const hasSegments = (chat?.segments.length ?? 0) > 0
  const hasUtilities = hasMedia || hasSegments || chatUrls.length > 0

  function addImageFiles(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('image/')) continue
      fileToDataUrl(f).then((url) =>
        setPendingImages((p) => [...p, { name: f.name, preview: url }])
      )
    }
  }

  function stop() {
    abortRef.current?.abort()
  }

  async function send() {
    const query =
      input.trim() || (pendingImages.length ? '(see attached image)' : '')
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

    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
        body: JSON.stringify({
          query,
          chat_id: uuid ?? null,
          debug: debugMode,
          think: thinkEnabled && thinkSupported,
          model: selectedModel || null,
          persona_id: !uuid ? pendingPersonaId : null,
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

      let newChatId: string | null = null
      let streamDone = false

      await readSSE(res.body, (data) => {
        if (data.debug) {
          setDebugInfo({ index: userIndex, ...data.debug })
        } else if (data.debug_usage) {
          setDebugInfo((d) => (d ? { ...d, usage: data.debug_usage } : d))
        } else if (data.thinking) {
          setThinking((t) => t + data.thinking)
        } else if (data.token) {
          setMessages((m) => {
            const copy = [...m]
            copy[copy.length - 1] = {
              ...copy[copy.length - 1],
              content: copy[copy.length - 1].content + data.token,
            }
            return copy
          })
        } else if (data.tool_fetch) {
          setMessages((m) => {
            const copy = [...m]
            const last = copy[copy.length - 1] as typeof copy[number] & {
              tool_fetches?: { url: string }[]
            }
            last.tool_fetches = [
              ...(last.tool_fetches ?? []),
              { url: data.tool_fetch.url },
            ]
            return copy
          })
        } else if (data.web_images) {
          setMessages((m) => {
            const copy = [...m]
            copy[copy.length - 1] = {
              ...copy[copy.length - 1],
              web_images: data.web_images,
            }
            return copy
          })
        } else if (data.chat_id) {
          newChatId = data.chat_id
        }
        if (data.persona) {
          setMessages((m) => {
            const copy = [...m]
            copy[copy.length - 1] = {
              ...copy[copy.length - 1],
              persona_name: data.persona,
              persona_avatar_url: data.persona_avatar ?? null,
            }
            return copy
          })
        }
        if (data.done) streamDone = true
      })

      if (!streamDone) {
        throw new Error('stream ended without a done event')
      }

      if (newChatId && !uuid) {
        navigate(`/chat/${newChatId}`, { replace: true })
        // auto-title generates server-side in the background — refresh the
        // sidebar after it has had time to land
        setTimeout(
          () => window.dispatchEvent(new Event('piclabel:chats-changed')),
          5000
        )
      } else {
        refreshMeta()
      }
    } catch {
      // nothing was persisted server-side — roll back both bubbles
      const stopped = ctrl.signal.aborted
      setMessages((m) => m.slice(0, -2))
      setInput(query)
      if (sentImages.length) {
        setPendingImages(
          sentImages.map((preview) => ({ name: 'image', preview }))
        )
      }
      setError(
        stopped
          ? 'Stopped — your message was not saved.'
          : 'Failed to send — the model may be unreachable. Your message was not saved.'
      )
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
            {uuid && chat?.persona && <CastMenu persona={chat.persona} />}
            <h2 className="truncate text-sm font-medium text-teal-deep">
              {chat?.title || (uuid ? '…' : 'New chat')}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {hasUtilities && (
              <button
                onClick={() => setUtilsOpen((v) => !v)}
                className={`rounded-lg p-1.5 lg:hidden ${
                  utilsOpen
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
              title={
                debugMode
                  ? 'Debug mode on — click to hide'
                  : 'Debug mode off — click to show LLM prompt'
              }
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
          {hasUtilities && !utilsHidden && (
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
              <UtilitiesPanel
                chat={chat}
                images={chatImages}
                links={chatUrls}
                onImageClick={setLightbox}
              />
            </aside>
          )}
          {hasUtilities && utilsHidden && (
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
              className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-6"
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
                {hasMore && (
                  <button
                    type="button"
                    onClick={loadOlder}
                    disabled={loadingOlder}
                    className="mx-auto rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs text-zinc-500 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {loadingOlder ? 'Loading…' : 'Load earlier messages'}
                  </button>
                )}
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
                {messages.map((msg, i) => (
                  <ChatMessage
                    key={i}
                    msg={msg}
                    index={i}
                    isLast={i === messages.length - 1}
                    thinking={thinking}
                    sending={sending}
                    thinkingModel={
                      (selectedModel || 'model').split('/').pop() ?? 'model'
                    }
                    personaName={msg.persona_name}
                    debug={
                      isUserDebugIndex(debugInfo, i) ? debugInfo : null
                    }
                    onImageClick={setLightbox}
                  />
                ))}
                <div ref={bottomRef} />
              </div>
            </div>

            <Composer
              input={input}
              onInputChange={setInput}
              onSend={send}
              sending={sending}
              onStop={stop}
              textareaRef={textareaRef}
              fileInputRef={fileInputRef}
              pendingImages={pendingImages}
              onRemoveImage={(i) =>
                setPendingImages((p) => p.filter((_, j) => j !== i))
              }
              onAddImages={addImageFiles}
              chatUuid={uuid}
              personaReady={!!chat}
              lockedPersonaId={chat?.persona?.id ?? null}
              pendingPersonaId={pendingPersonaId}
              onPersonaChange={setPendingPersonaId}
              selectedModel={selectedModel}
              models={models}
              onModelChange={setSelectedModel}
              think={thinkEnabled}
              onThinkChange={setThinkEnabled}
              visionSupported={visionSupported}
            />
          </div>
        </div>
      </div>

      {hasUtilities && utilsOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden"
          onClick={() => setUtilsOpen(false)}
        />
      )}
      {hasUtilities && (
        <div
          className={`fixed inset-y-0 right-0 z-50 flex w-80 flex-col bg-white shadow-xl transition-transform duration-200 lg:hidden ${
            utilsOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between px-4 pb-2 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Utilities
            </h3>
            <button
              onClick={() => setUtilsOpen(false)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <UtilitiesPanel
              chat={chat}
              images={chatImages}
              links={chatUrls}
              onImageClick={setLightbox}
              onNavigate={() => setUtilsOpen(false)}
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

function isUserDebugIndex(
  debugInfo: ({ index: number } & DebugInfo) | null,
  i: number
): boolean {
  return !!debugInfo && debugInfo.index === i
}
