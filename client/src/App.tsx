import { useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import Sidebar from './components/Sidebar'
import ChatPage from './pages/ChatPage'

function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const closeSidebar = () => setSidebarOpen(false)

  return (
    <div className="h-screen bg-zinc-50 text-zinc-900">
      <div className="relative mx-auto flex h-full max-w-7xl">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/30 md:hidden"
            onClick={closeSidebar}
          />
        )}

        <Sidebar open={sidebarOpen} onClose={closeSidebar} />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Routes>
            <Route
              path="/"
              element={<ChatPage onOpenSidebar={() => setSidebarOpen(true)} />}
            />
            <Route
              path="/chat/:uuid"
              element={<ChatPage onOpenSidebar={() => setSidebarOpen(true)} />}
            />
          </Routes>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Layout />
    </BrowserRouter>
  )
}
