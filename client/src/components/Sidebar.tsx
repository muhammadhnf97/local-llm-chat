import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { NavLink, useLocation, useNavigate } from 'react-router'
import {
  deleteChatChatChatUuidDelete,
  listChatsChatsGet,
  updateChatChatChatUuidPatch,
} from '../client'
import type { ChatSummary } from '../client'
import { MessageSquare, MoreHorizontal, Pencil, Settings, SquarePen, Trash2 } from 'lucide-react'
import SettingsModal from './SettingsModal'

const MENU_HEIGHT = 88 // approx px for rename+delete menu

export default function Sidebar({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [menu, setMenu] = useState<{ id: string; top: number; left: number } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    async function load() {
      const { data } = await listChatsChatsGet()
      setChats(data ?? [])
      setLoading(false)
    }
    load()
  }, [location.key])

  useEffect(() => {
    async function reload() {
      const { data } = await listChatsChatsGet()
      if (data) setChats(data)
    }
    window.addEventListener('piclabel:chats-changed', reload)
    return () =>
      window.removeEventListener('piclabel:chats-changed', reload)
  }, [])

  async function saveRename(chatId: string) {
    const title = editTitle.trim()
    setEditingId(null)
    if (!title) return
    await updateChatChatChatUuidPatch({
      path: { chat_uuid: chatId },
      body: { title },
    })
    setChats((prev) =>
      prev.map((c) => (c.chat_id === chatId ? { ...c, title } : c))
    )
  }

  async function removeChat(chatId: string) {
    setMenu(null)
    if (!confirm('Delete this conversation?')) return
    await deleteChatChatChatUuidDelete({ path: { chat_uuid: chatId } })
    setChats((prev) => prev.filter((c) => c.chat_id !== chatId))
    if (location.pathname === `/chat/${chatId}`) {
      navigate('/')
      onClose()
    }
  }

  function openMenu(chatId: string, e: React.MouseEvent<HTMLButtonElement>) {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    const rect = e.currentTarget.getBoundingClientRect()
    const opensUp = rect.bottom + MENU_HEIGHT + 8 > window.innerHeight
    setMenu({
      id: chatId,
      top: opensUp ? rect.top - MENU_HEIGHT - 4 : rect.bottom + 4,
      left: rect.right - 128, // menu width 128px (w-32)
    })
  }

  function scheduleClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setMenu(null), 150)
  }

  function cancelClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current)
  }

  const menuChat = menu ? chats.find((c) => c.chat_id === menu.id) : null

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-zinc-200/60 bg-white transition-transform duration-200 md:z-20 md:translate-x-0 ${
        open ? 'translate-x-0' : '-translate-x-full'
      }`}
    >
      <div className="flex items-start justify-between px-5 py-4">
        <div>
          <h1 className="text-sm font-semibold tracking-tight text-teal-deep">PicLabel</h1>
          <p className="mt-0.5 text-xs text-zinc-500">Local LLM chats</p>
        </div>
        <button
          onClick={() => setSettingsOpen(true)}
          className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
          title="Settings"
        >
          <Settings size={16} />
        </button>
      </div>

      <div className="p-2">
        <NavLink
          to="/"
          end
          onClick={onClose}
          className={({ isActive }) =>
            `mb-2 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'border-teal-deep bg-teal-soft text-white'
                : 'border-zinc-200 text-zinc-700 hover:bg-zinc-100'
            }`
          }
        >
          <SquarePen size={15} />
          New chat
        </NavLink>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {loading && (
          <p className="px-3 py-4 text-sm text-zinc-400">Loading…</p>
        )}
        {!loading && chats.length === 0 && (
          <p className="px-3 py-4 text-sm text-zinc-400">No chats yet</p>
        )}

        {chats.map((chat) => (
          <div
            key={chat.chat_id}
            className="group relative mb-0.5 flex items-center rounded-lg transition-colors hover:bg-zinc-100"
          >
            {editingId === chat.chat_id ? (
              <input
                autoFocus
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                onBlur={() => saveRename(chat.chat_id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveRename(chat.chat_id)
                  if (e.key === 'Escape') setEditingId(null)
                }}
                className="mx-1 my-1 flex-1 rounded-md border border-zinc-300 px-2 py-1 text-sm outline-none focus:border-zinc-500"
              />
            ) : (
              <NavLink
                to={`/chat/${chat.chat_id}`}
                onClick={onClose}
                className={({ isActive }) =>
                  `min-w-0 flex-1 rounded-lg py-2 pl-3 pr-9 ${
                    isActive ? 'bg-teal-soft/15 text-teal-deep' : ''
                  }`
                }
              >
                <div className="flex items-center gap-1.5 truncate text-sm font-medium">
                  <MessageSquare size={13} className="shrink-0 opacity-60" />
                  <span className="truncate">{chat.title || 'Untitled'}</span>
                </div>
              </NavLink>
            )}

            {editingId !== chat.chat_id && (
              <button
                onMouseEnter={(e) => openMenu(chat.chat_id, e)}
                onMouseLeave={scheduleClose}
                className={`absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 transition-colors ${
                  menu?.id === chat.chat_id
                    ? 'bg-zinc-200 text-zinc-700'
                    : 'text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700'
                }`}
                title="Options"
              >
                <MoreHorizontal size={15} />
              </button>
            )}
          </div>
        ))}
      </div>

      {menu && menuChat &&
        createPortal(
          <>
            <div
              className="fixed z-50 w-32 overflow-hidden rounded-lg border border-zinc-200 bg-white py-1 shadow-lg"
              style={{ top: menu.top, left: menu.left }}
              onMouseEnter={cancelClose}
              onMouseLeave={scheduleClose}
            >
              <button
                onClick={() => {
                  setMenu(null)
                  setEditingId(menuChat.chat_id)
                  setEditTitle(menuChat.title)
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-zinc-700 hover:bg-zinc-100"
              >
                <Pencil size={13} />
                Rename
              </button>
              <button
                onClick={() => removeChat(menuChat.chat_id)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
              >
                <Trash2 size={13} />
                Delete
              </button>
            </div>
          </>,
          document.body
        )}

      {createPortal(
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
        />,
        document.body
      )}
    </aside>
  )
}
