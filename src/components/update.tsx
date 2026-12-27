// 新しいバージョンの確認と案内。Windows版はソフトの入れ替え、Web版は画面の読み込み直しで更新する。
import { useEffect, useState, type ReactNode } from 'react'
import { useMe } from '../auth'
import { Button } from './ui'

export const UPDATE_ERROR = {
  offline: '通信できないため、更新を確認できませんでした。接続を確認してください。つながると自動で確認し直します。',
  missing: '更新の配布ページを開けませんでした。配布用のリポジトリが公開されていないか、まだ公開されたバージョンがありません。代表者に知らせてください。',
  broken: 'ダウンロードした更新が壊れていたため、使いませんでした。もう一度確認してください。',
  other: '更新を確認できませんでした。時間をおいて、もう一度お試しください。',
}

export function useDesktopUpdate() {
  const [u, setU] = useState<UpdateState>({ state: 'idle' })
  useEffect(() => window.studioDesktop?.onUpdate(setU), [])
  return u
}

const EVERY = 10 * 60e3
const mainScript = (d: Document) => d.querySelector('script[type=module][src]')?.getAttribute('src')
/** Web版で、開いている間に新しい画面が公開されたかどうか。画面のファイル名は、中身が変わると変わる。 */
export function useWebUpdate() {
  const [found, setFound] = useState(false)
  useEffect(() => {
    if (window.studioDesktop || import.meta.env.DEV || found) return
    let last = Date.now()
    const check = async () => {
      last = Date.now()
      const res = await fetch('/', { cache: 'no-store' }).catch(() => null)
      if (!res?.ok) return
      const next = mainScript(new DOMParser().parseFromString(await res.text(), 'text/html'))
      if (next && next !== mainScript(document)) setFound(true)
    }
    const timer = setInterval(() => { if (!document.hidden) void check() }, EVERY)
    const back = () => { if (!document.hidden && Date.now() - last > 60e3) void check() }
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [found])
  return found
}

const Bar = ({ children }: { children: ReactNode }) => (
  <div role="status" className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-accent-line bg-accent-soft px-4 py-2 text-sm">{children}</div>
)
export function UpdateBar() {
  const u = useDesktopUpdate()
  const web = useWebUpdate()
  const { admin } = useMe()
  if (web) return <Bar>I-TO の新しいバージョンが公開されました。<Button small variant="primary" onClick={() => location.reload()}>読み込み直して更新</Button></Bar>
  if (u.state === 'downloading') return <Bar>新しいバージョン {u.version} をダウンロードしています。<span className="tabular-nums">{u.percent ?? 0}%</span></Bar>
  if (u.state === 'ready') return <Bar>新しいバージョン {u.version} の準備ができました。ソフトを閉じたときにも自動で更新します。<Button small variant="primary" onClick={() => void window.studioDesktop!.installUpdate()}>再起動して更新</Button></Bar>
  // 配布先の設定を直せる代表者にだけ、更新が届かない状態を知らせる
  if (u.state === 'error' && u.reason === 'missing' && admin) return <Bar>{UPDATE_ERROR.missing.replace('代表者に知らせてください。', '')}<Button small onClick={() => void window.studioDesktop!.openDownloadPage()}>配布ページを開く</Button></Bar>
  return null
}
