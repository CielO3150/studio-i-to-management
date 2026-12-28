// アンケートや資料を別の窓で開き、ほかのアプリの上に固定する。
// Windows版はもう1つの窓を開く。Web版は別のタブで開き、固定にはブラウザの「ピクチャー イン ピクチャー」の窓を使う(PCの Chrome と Edge だけ)。
import { AppWindow, ArrowLeft, Maximize2, Pin, PinOff } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AppError } from '../lib/supabase'
import { Button, cx, IconButton, useFeedback } from './ui'

const NAME = 'i-to-window'
// 窓の中で別の画面へ移ったり読み込み直したりしても、窓のままにするため、名前で覚えておく
if (new URLSearchParams(location.search).has('window')) window.name = NAME
/** 別の窓として開いた画面。左のメニューを出さず、中身だけを表示する。 */
export const inWindow = window.name === NAME

interface PipWindows { requestWindow(o: { width: number; height: number }): Promise<Window> }
const pip = () => (window as { documentPictureInPicture?: PipWindows }).documentPictureInPicture
const desk = () => window.studioDesktop
const canPin = () => Boolean(desk() ?? pip())

const withFlag = (path: string) => `${path}${path.includes('?') ? '&' : '?'}window=1`
async function openPinned(path: string) {
  const w = await pip()!.requestWindow({ width: 460, height: 720 }).catch(() => { throw new AppError('固定する窓を開けませんでした。もう一度押してください。') })
  w.document.title = 'I-TO'
  w.document.body.style.margin = '0'
  const frame = w.document.createElement('iframe')
  frame.title = 'I-TO'
  frame.src = new URL(withFlag(path), location.origin).href
  frame.allow = 'clipboard-write; fullscreen'
  frame.style.cssText = 'display:block;width:100vw;height:100vh;border:0'
  w.document.body.append(frame)
}

let title = ''
const listeners = new Set<() => void>()
export function useWindowTitle(name?: string) {
  useEffect(() => {
    if (!inWindow || !name) return
    title = name; document.title = `${name} - I-TO`
    listeners.forEach((f) => f())
    return () => { title = ''; listeners.forEach((f) => f()) }
  }, [name])
}

/** 別の窓で開くボタン。path を省くと、いま見ている画面を開く。tab を false にすると、固定して開くボタンだけを出す。 */
export function PopOut({ name, path, small, tab = true, onOpen }: { name?: string; path?: string; small?: boolean; tab?: boolean; onOpen?: () => void }) {
  const loc = useLocation()
  const { fail } = useFeedback()
  useWindowTitle(path ? undefined : name)
  if (inWindow) return null
  const at = path ?? loc.pathname
  const open = (pinned: boolean) => {
    if (desk()) desk()!.openWindow(withFlag(at), pinned).then(onOpen, fail)
    else if (pinned) openPinned(at).then(onOpen, fail)
    else { window.open(withFlag(at), '_blank', 'noopener'); onOpen?.() }
  }
  const label = desk() ? '別の窓で開く' : '別のタブで開く'
  const pin = '最前面に固定して開く'
  return small
    ? <>{tab && <IconButton icon={AppWindow} label={label} onClick={() => open(false)} />}{canPin() && <IconButton icon={Pin} label={pin} onClick={() => open(true)} />}</>
    : <>{tab && <Button icon={AppWindow} onClick={() => open(false)}>{label}</Button>}{canPin() && <Button icon={Pin} onClick={() => open(true)}>{pin}</Button>}</>
}

/** 開いている窓を、ほかのアプリの上に固定する(Windows版だけ。Web版の固定した窓は、いつも最前面にある) */
export function PinToggle() {
  const [on, setOn] = useState(false)
  useEffect(() => { void desk()?.isPinned().then(setOn) }, [])
  if (!desk()) return null
  return (
    <button type="button" aria-pressed={on} onClick={() => void desk()!.setPinned(!on).then(setOn)}
      className={cx('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium', on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface hover:bg-hover')}>
      {on ? <PinOff size={15} /> : <Pin size={15} />}{on ? '固定を外す' : '最前面に固定'}
    </button>
  )
}

export function WindowBar() {
  const nav = useNavigate()
  const loc = useLocation()
  const [first] = useState(loc.key)
  const name = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => title)
  const full = () => { window.name = ''; location.assign(loc.pathname) }
  return (
    <div className="no-print sticky top-0 z-30 flex h-12 items-center gap-1 border-b border-line bg-surface px-2">
      <IconButton icon={ArrowLeft} label="前の画面" disabled={loc.key === first} onClick={() => void nav(-1)} />
      <div className="min-w-0 flex-1 truncate px-1 text-sm font-medium">{name || 'I-TO'}</div>
      {!desk() && window.top === window && <IconButton icon={Maximize2} label="いつもの画面に戻す" onClick={full} />}
      <PinToggle />
    </div>
  )
}
