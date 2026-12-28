import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { inWindow } from './components/popout'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { MeProvider, useMe, useSession } from './auth'
import { FeedbackProvider, Loading } from './components/ui'
import './index.css'
import { configured } from './lib/supabase'
import { startDisplay } from './lib/theme'
import { FirstPassword, Login } from './pages/Auth'
import { router } from './router'

const qc = new QueryClient({
  // 変更は Realtime で受け取るため、画面を移動するたびに読み直さない
  defaultOptions: { queries: { staleTime: 5 * 60e3, gcTime: 30 * 60e3, refetchOnWindowFocus: false, retry: 1 } },
})

const Gate = () => (useMe().mustChange ? <FirstPassword /> : <RouterProvider router={router} />)
function App() {
  const session = useSession()
  if (!configured) return <main className="mx-auto max-w-lg p-8"><h1 className="mb-2 text-lg font-bold">接続先が設定されていません</h1><p>環境変数 VITE_SUPABASE_URL と VITE_SUPABASE_PUBLISHABLE_KEY を設定して、ビルドし直してください。</p></main>
  if (session === undefined) return <Loading />
  if (!session) return <Login />
  return <MeProvider key={session.user.id} userId={session.user.id}><Gate /></MeProvider>
}

startDisplay()
// 起動時のアイコンを見せてから、画面に切り替える
const splash = document.getElementById('splash')!
// 別の窓では、ロゴを出さずにすぐ中身を見せる
if (inWindow) splash.remove()
setTimeout(() => {
  splash.classList.add('out')
  setTimeout(() => splash.remove(), 800)
}, 1400)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}><FeedbackProvider><App /></FeedbackProvider></QueryClientProvider>
  </StrictMode>,
)
