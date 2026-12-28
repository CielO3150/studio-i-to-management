// URL や添付ファイルを押したときに、画面の右側へ並べて開く。
import { ArrowLeft, ArrowRight, ExternalLink, Loader2, Maximize2, Minimize2, Monitor, RotateCw, X } from 'lucide-react'
import { createElement, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { fitWidth } from '../lib/fit'
import { inWindow, PopOut } from './popout'
import { Button, cx, IconButton, Loading } from './ui'

const FileView = lazy(() => import('./viewer'))

/** 画面の中で見るファイル。中身は開いたときに読み込む。 */
export interface ViewFile { name: string; load: () => Promise<Blob>; /** 別の窓で開くときのURL。保存前のファイルにはない */ link?: string }
type Page = { at: number; url: string; file?: undefined } | { at: number; file: ViewFile }
let page: Page | null = null
const listeners = new Set<() => void>()
const show = (p: Page | null) => { page = p; listeners.forEach((f) => f()) }
const usePage = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => page)

const desk = () => Boolean(window.studioDesktop)
const WIDE = 1024
/** 並べて開けるときは開いて true を返す。開けないときは、いつものブラウザに任せる。 */
export function openPage(url: string, from?: Element) {
  // 入力中の小さな画面(ダイアログ)の後ろには開かない。Web版では暗号化されていない http のページを表示できない。
  if (from?.closest('dialog') || (!desk() && (innerWidth < WIDE || !url.startsWith('https:')))) return false
  show({ url, at: Date.now() })
  return true
}
export const openFile = (file: ViewFile) => show({ file, at: Date.now() })
const openBrowser = (url: string) => void window.open(url, '_blank', 'noopener,noreferrer')

/** Web版では埋め込み用のページがあるサービスだけ、そちらを表示する */
export function embedUrl(href: string) {
  const u = new URL(href)
  const host = u.hostname.replace(/^(www|m)\./, '')
  const video = host === 'youtu.be' ? u.pathname.slice(1) : host === 'youtube.com' ? (u.searchParams.get('v') ?? /^\/(?:shorts|live|embed)\/([\w-]+)/.exec(u.pathname)?.[1]) : null
  if (video && /^[\w-]{6,20}$/.test(video)) return `https://www.youtube-nocookie.com/embed/${video}`
  const doc = /^(\/(?:document|spreadsheets|presentation)\/d\/[\w-]+|\/file\/d\/[\w-]+)/.exec(u.pathname)
  if (doc && ['docs.google.com', 'drive.google.com'].includes(host)) return `${u.origin}${doc[1]}/preview`
  if (host === 'figma.com' && /^\/(file|design|proto|board)\//.test(u.pathname)) return `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(href)}`
  return href
}

/** Googleドキュメントは紙の幅が決まっているため、それより狭い場所では縮めて全体を見せる */
const paperWidth = (href: string) => (/^https:\/\/docs\.google\.com\/document\//.test(href) ? 880 : 0)
const PC_WIDTH = 1280
/** PDFは、一覧の欄を閉じて、幅に合わせて開く */
const pageUrl = (href: string) => (/\.pdf(\?[^#]*)?$/i.test(href) ? `${href}#navpanes=0&view=FitH` : href)

const KEY = 'studio-pane-width'
const MIN = 320
const MAIN_MIN = 400
const RAIL = inWindow ? 0 : 64
const fit = (w: number) => Math.max(MIN, Math.min(w, innerWidth - RAIL - MAIN_MIN))

/** 画面の右側に開いているページ。children は左側に残る、いつもの画面。 */
export function PaneLayout({ children }: { children: (pad: number) => ReactNode }) {
  const p = usePage()
  const [width, setWidth] = useState(() => Number(localStorage.getItem(KEY)) || Math.round((innerWidth - RAIL) / 2))
  const [big, setBig] = useState(false)
  const [drag, setDrag] = useState(false)
  const [, redraw] = useState(0)
  useEffect(() => {
    const f = () => redraw((n) => n + 1)
    addEventListener('resize', f)
    return () => removeEventListener('resize', f)
  }, [])
  // ログアウトしたら閉じる
  useEffect(() => () => show(null), [])
  const narrow = innerWidth < WIDE
  // スマートフォンでは画面全体に重ねるため、別の画面へ移ったら閉じる
  const { pathname } = useLocation()
  const [at, setAt] = useState(pathname)
  useEffect(() => { if (at !== pathname) { setAt(pathname); if (innerWidth < WIDE) show(null) } }, [at, pathname])
  const w = fit(width)
  const save = (v: number) => { const n = fit(v); setWidth(n); localStorage.setItem(KEY, String(n)) }
  const move = (e: PointerEvent) => { if (drag) save(innerWidth - e.clientX) }
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: 40, ArrowRight: -40 }[e.key]
    if (step) { e.preventDefault(); save(w + step) }
  }
  const link = p?.file ? p.file.link : p && `/view?${new URLSearchParams({ url: p.url })}`
  const size = <>
    {link && <PopOut small path={link} tab={Boolean(p?.file) || desk()} onOpen={() => show(null)} />}
    {!narrow && <IconButton icon={big ? Minimize2 : Maximize2} label={big ? '元の大きさに戻す' : '大きく表示'} onClick={() => setBig(!big)} />}
    <IconButton icon={X} label={p?.file ? 'ファイルを閉じる' : 'ページを閉じる'} onClick={() => show(null)} />
  </>
  return (
    <>
      {children(p && !narrow ? w : 0)}
      {p && (
        <aside aria-label={p.file ? '開いているファイル' : '開いているページ'} style={big || narrow ? undefined : { width: w }}
          className={cx('no-print fixed inset-y-0 right-0 z-30 flex flex-col border-l border-line bg-surface', narrow ? 'left-0 z-40!' : big && (inWindow ? 'left-0' : 'left-16'))}>
          {!big && !narrow && (
            <div role="separator" aria-orientation="vertical" aria-label="左右の幅を調整" aria-valuemin={MIN} aria-valuemax={fit(9999)} aria-valuenow={w} tabIndex={0} onKeyDown={key}
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag(true) }} onPointerMove={move}
              onPointerUp={() => setDrag(false)} onPointerCancel={() => setDrag(false)} onDoubleClick={() => save((innerWidth - RAIL) / 2)}
              className={cx('group absolute inset-y-0 -left-1.5 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center')}>
              <span className={cx('h-12 w-1.5 rounded-full border border-line bg-surface group-hover:bg-accent-line', drag && 'bg-accent-ink!')} />
            </div>
          )}
          {p.file
            ? <Suspense fallback={<Loading />}><FileView key={p.at} file={p.file}>{size}</FileView></Suspense>
            : <Viewer key={desk() ? 'desk' : p.at} url={p.url} at={p.at}>{size}</Viewer>}
          {/* ドラッグ中に、ページ側へカーソルの動きを取られないようにする */}
          {drag && <div className="absolute inset-0" />}
        </aside>
      )}
    </>
  )
}

interface WebviewTag extends HTMLElement {
  goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean; loadURL(url: string): Promise<void>
  setZoomFactor(factor: number): void; executeJavaScript(code: string): Promise<unknown>
}
export function Viewer({ url, at, children }: { url: string; at: number; children: ReactNode }) {
  const view = useRef<WebviewTag>(null)
  const ready = useRef(false)
  const [first] = useState(pageUrl(url))
  const [now, setNow] = useState({ url, title: '', back: false, forward: false })
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  const [pc, setPc] = useState(false)

  useEffect(() => {
    const v = view.current
    if (!v) return
    const sync = (patch: Partial<typeof now> = {}) => setNow((n) => ({ ...n, ...patch, back: ready.current && v.canGoBack(), forward: ready.current && v.canGoForward() }))
    const on: [string, (e: Event) => void][] = [
      ['dom-ready', () => { ready.current = true; sync() }],
      ['did-start-loading', () => { setLoading(true); setFailed(false) }],
      ['did-stop-loading', () => { setLoading(false); sync() }],
      ['did-navigate', (e) => sync({ url: (e as Event & { url: string }).url, title: '' })],
      ['did-navigate-in-page', (e) => { const x = e as Event & { url: string; isMainFrame: boolean }; if (x.isMainFrame) sync({ url: x.url }) }],
      ['page-title-updated', (e) => sync({ title: (e as Event & { title: string }).title })],
      // -3 は、別のページへ移るために中断しただけのとき
      ['did-fail-load', (e) => { const x = e as Event & { errorCode: number; isMainFrame: boolean }; if (x.isMainFrame && x.errorCode !== -3) setFailed(true) }],
    ]
    on.forEach(([k, f]) => v.addEventListener(k, f))
    const stop = fitWidth(v)
    return () => { stop(); on.forEach(([k, f]) => v.removeEventListener(k, f)) }
  }, [])
  // 開いたまま別の URL を押したとき
  useEffect(() => {
    if (!desk() || !ready.current) return
    void view.current?.loadURL(pageUrl(url)).catch(() => {})
  }, [url, at])

  const host = URL.canParse(now.url) ? new URL(now.url).hostname : now.url
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line px-2">
        {desk() && <>
          <IconButton icon={ArrowLeft} label="前のページ" disabled={!now.back} onClick={() => view.current?.goBack()} />
          <IconButton icon={ArrowRight} label="次のページ" disabled={!now.forward} onClick={() => view.current?.goForward()} />
        </>}
        <IconButton icon={RotateCw} label="ページを読み込み直す" onClick={() => { if (desk()) view.current?.reload(); else { setLoading(true); setTurn(turn + 1) } }} />
        <div className="min-w-0 flex-1 px-2 leading-tight" title={now.url}>
          <div className="truncate text-sm font-medium">{now.title || host}</div>
          {now.title && <div className="truncate text-xs text-sub">{host}</div>}
        </div>
        {loading && <Loader2 size={16} className="mr-1 shrink-0 animate-spin text-sub" aria-label="読み込み中" />}
        {!desk() && <IconButton icon={Monitor} label={pc ? '枠に合わせた幅で表示' : 'PC向けの幅で表示'} aria-pressed={pc} onClick={() => setPc(!pc)} />}
        <IconButton icon={ExternalLink} label="ブラウザで開く" onClick={() => openBrowser(now.url)} />
        {children}
      </div>
      <div className="relative min-h-0 flex-1 bg-[#fff]">
        {desk()
          ? createElement('webview', { ref: view, src: first, partition: 'persist:pages', allowpopups: 'true', style: { position: 'absolute', inset: 0, display: 'flex', width: '100%', height: '100%' } })
          : <Scaled min={pc ? PC_WIDTH : paperWidth(url)}>{(style) => <iframe key={turn} title="開いているページ" src={embedUrl(url)} onLoad={() => setLoading(false)} style={style} className="absolute top-0 left-0 border-0" referrerPolicy="strict-origin" allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" />}</Scaled>}
        {failed && (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface p-6 text-center">
            <p>ページを読み込めませんでした。</p>
            <div className="flex flex-wrap justify-center gap-2"><Button onClick={() => view.current?.reload()}>もう一度読み込む</Button><Button icon={ExternalLink} onClick={() => openBrowser(now.url)}>ブラウザで開く</Button></div>
          </div>
        )}
      </div>
      {!desk() && <p className="flex shrink-0 flex-wrap items-center gap-x-3 border-t border-line px-3 py-1.5 text-xs text-sub">ほかのサイトへの表示を許可していないページは、ここに出ません。<button type="button" className="link underline" onClick={() => openBrowser(url)}>ブラウザで開く</button></p>}
    </>
  )
}

/** 中身を min より狭くせず、入り切らない分は縮めて全体を見せる */
function Scaled({ min, children }: { min: number; children: (style: CSSProperties) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const scale = width && width < min ? width / min : 1
  return <div ref={box} className="absolute inset-0 overflow-hidden">{children({ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: '0 0' })}</div>
}
