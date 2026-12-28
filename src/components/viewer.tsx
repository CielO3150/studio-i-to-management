// 添付ファイルの中身を、ダウンロードせずに画面の中で見る。必要な部品は、その種類のファイルを開いたときだけ読み込む。
import { Download, FileQuestion, Loader2, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { download, fmtSize } from '../lib/files'
import { readText } from '../lib/survey'
import { colName, readCsv, readXlsx, type Sheet } from '../lib/xlsx'
import { openPage, type ViewFile } from './pane'
import { Button, cx, IconButton } from './ui'

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
}
const TEXT = /^(txt|md|markdown|json|xml|ya?ml|log|ini|cfg|toml|html?|css|jsx?|tsx?|cs|cpp|c|h|py|lua|gd|shader|hlsl|glsl|sql|srt|vtt|bat|sh)$/
const OLD: Record<string, string> = { doc: 'Word（.docx）', xls: 'Excel（.xlsx）', ppt: 'PowerPoint（.pptx）' }
const extOf = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase() ?? ''

type Shown = { data: Blob; view: ReactNode | ((zoom: number) => ReactNode) }

export default function FileView({ file, children }: { file: ViewFile; children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null)
  const [error, setError] = useState('')
  const [turn, setTurn] = useState(0)
  const [zoom, setZoom] = useState(1)
  const ext = extOf(file.name)
  useEffect(() => {
    let live = true
    setError(''); setShown(null)
    file.load().then(async (data) => { const view = await viewOf(ext, data); if (live) setShown({ data, view }) })
      .catch((e: Error) => live && setError(e.message))
    return () => { live = false }
  }, [file, ext, turn])
  const scalable = typeof shown?.view === 'function'
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line px-2">
        <div className="min-w-0 flex-1 px-2 leading-tight" title={file.name}>
          <div className="truncate text-sm font-medium">{file.name}</div>
          {shown && <div className="text-xs text-sub tabular-nums">{fmtSize(shown.data.size)}</div>}
        </div>
        {scalable && <>
          <IconButton icon={ZoomOut} label="縮小" disabled={zoom <= 0.5} onClick={() => setZoom(Math.max(0.5, zoom - 0.25))} />
          <button type="button" title="幅に合わせる" className="w-11 text-center text-xs text-sub tabular-nums" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <IconButton icon={ZoomIn} label="拡大" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom + 0.25))} />
        </>}
        <IconButton icon={Download} label="ダウンロード" disabled={!shown} onClick={() => shown && download(file.name, shown.data)} />
        {children}
      </div>
      <div className="relative min-h-0 flex-1 bg-muted">
        {error ? <Message text={error}><Button onClick={() => setTurn(turn + 1)}>もう一度読み込む</Button></Message>
          : !shown ? <Busy />
          : typeof shown.view === 'function' ? shown.view(zoom)
          : shown.view ?? <Unreadable ext={ext} onDownload={() => download(file.name, shown.data)} />}
      </div>
    </>
  )
}

const Busy = () => <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sub"><Loader2 size={18} className="animate-spin" />読み込んでいます</div>
const Message = ({ text, children }: { text: string; children: ReactNode }) => (
  <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"><FileQuestion size={28} className="text-sub" /><p>{text}</p>{children}</div>
)
const Unreadable = ({ ext, onDownload, broken }: { ext: string; onDownload: () => void; broken?: boolean }) => (
  <Message text={broken ? 'このファイルを表示できませんでした。パスワードが付いているか、壊れている可能性があります。' : OLD[ext] ? `古い形式（.${ext}）のため、画面の中では表示できません。${OLD[ext]}で保存し直すと見られます。` : 'この種類のファイルは、画面の中では表示できません。'}>
    <Button icon={Download} onClick={onDownload}>ダウンロード</Button>
  </Message>
)

/** 種類に合った見せ方を返す。見られない種類は null。 */
async function viewOf(ext: string, data: Blob): Promise<Shown['view']> {
  const broken = <Unreadable ext={ext} broken onDownload={() => download(`file.${ext}`, data)} />
  try {
    const type = TYPES[ext]
    if (type?.startsWith('image/')) return (zoom) => <Picture data={data} type={type} zoom={zoom} />
    if (type) return <Media data={data} type={type} />
    if (ext === 'pdf') { const doc = await openPdf(data); return (zoom) => <Pdf doc={doc} zoom={zoom} /> }
    if (/^(docx|docm|dotx)$/.test(ext)) { const el = await renderWord(data); return (zoom) => <Paper content={el} zoom={zoom} /> }
    if (/^(pptx|ppsx)$/.test(ext)) { const el = await renderSlides(data); return (zoom) => <Paper content={el} zoom={zoom} note="文字、画像、表を表示しています。アニメーションは動かず、配置が元と少し違うことがあります。" /> }
    if (/^(xlsx|xlsm)$/.test(ext)) { const sheets = readXlsx(new Uint8Array(await data.arrayBuffer())); return (zoom) => <Sheets sheets={sheets} zoom={zoom} note="グラフと図形は表示しません。" /> }
    if (/^(csv|tsv)$/.test(ext)) { const sheets = readCsv(await readText(data), ext === 'tsv' ? '\t' : ','); return (zoom) => <Sheets sheets={sheets} zoom={zoom} /> }
    if (TEXT.test(ext)) { const text = await readText(data); return (zoom) => <pre style={{ fontSize: 14 * zoom }} className="absolute inset-0 overflow-auto bg-surface p-4 font-sans leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre> }
  } catch { return broken }
  return null
}

function useBlobUrl(data: Blob, type: string) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([data], { type }))
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [data, type])
  return url
}
const FAILED = 'この端末では表示できない形式です。ダウンロードして開いてください。'
function Picture({ data, type, zoom }: { data: Blob; type: string; zoom: number }) {
  const url = useBlobUrl(data, type)
  const [bad, setBad] = useState(false)
  if (bad) return <Message text={FAILED}>{null}</Message>
  return <div className="absolute inset-0 flex overflow-auto p-3">{url && <img src={url} alt="" onError={() => setBad(true)} className={cx('m-auto', zoom === 1 ? 'max-h-full max-w-full object-contain' : 'max-w-none')} style={zoom === 1 ? undefined : { width: `${zoom * 100}%` }} />}</div>
}
function Media({ data, type }: { data: Blob; type: string }) {
  const url = useBlobUrl(data, type)
  const [bad, setBad] = useState(false)
  if (bad) return <Message text={FAILED}>{null}</Message>
  return <div className="absolute inset-0 flex items-center justify-center p-4">{url && (type.startsWith('video/')
    ? <video src={url} controls playsInline onError={() => setBad(true)} className="max-h-full max-w-full" /> : <audio src={url} controls onError={() => setBad(true)} className="w-full max-w-lg" />)}</div>
}

/** 置かれている場所の幅。動かしている途中は数えず、止まってから知らせる。 */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    let timer = 0
    const o = new ResizeObserver(([e]) => { const w = Math.floor(e.contentRect.width); clearTimeout(timer); timer = window.setTimeout(() => setWidth(w), 120) })
    setWidth(ref.current!.clientWidth)
    o.observe(ref.current!)
    return () => { clearTimeout(timer); o.disconnect() }
  }, [])
  return [ref, width] as const
}

// PDF -----------------------------------------------------------------------
async function openPdf(data: Blob) {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const doc = await pdfjs.getDocument({ data: await data.arrayBuffer(), cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', useWasm: false }).promise
  const first = (await doc.getPage(1)).getViewport({ scale: 1 })
  return { doc, ratio: first.height / first.width }
}
type PdfDoc = Awaited<ReturnType<typeof openPdf>>
function Pdf({ doc, zoom }: { doc: PdfDoc; zoom: number }) {
  const [ref, width] = useWidth()
  useEffect(() => () => void doc.doc.loadingTask.destroy(), [doc])
  const w = Math.floor((width - 24) * zoom)
  return <div ref={ref} className="absolute inset-0 overflow-auto"><div className="mx-auto flex w-max min-w-full flex-col items-center gap-3 p-3">
    {width > 0 && Array.from({ length: doc.doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} no={i + 1} width={w} />)}
  </div></div>
}
function PdfPage({ doc: { doc, ratio }, no, width }: { doc: PdfDoc; no: number; width: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [shape, setShape] = useState(ratio)
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '800px 0px' })
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  // 離れたページの絵は捨てて、使うメモリーを抑える
  useEffect(() => {
    if (!near) return
    let live = true
    let task: { cancel(): void; promise: Promise<void> } | undefined
    const canvas = document.createElement('canvas')
    void (async () => {
      const page = await doc.getPage(no)
      const base = page.getViewport({ scale: 1 })
      if (!live) return
      setShape(base.height / base.width)
      const fine = Math.min((width / base.width) * Math.min(devicePixelRatio, 2), Math.sqrt(16e6 / (base.width * base.height)))
      const viewport = page.getViewport({ scale: fine })
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height)
      canvas.style.cssText = 'display:block;width:100%;height:100%'
      task = page.render({ canvas, viewport })
      await task!.promise
      if (live) box.current?.replaceChildren(canvas)
    })().catch(() => { /* 幅を変えたときの中断 */ })
    return () => { live = false; task?.cancel() }
  }, [doc, near, no, width])
  useEffect(() => { if (!near) box.current?.replaceChildren() }, [near])
  return <div ref={box} role="img" aria-label={`${no}ページ`} style={{ width, height: width * shape }} className="shrink-0 border border-line bg-[#fff]" />
}

// Word と PowerPoint --------------------------------------------------------
// ファイルの中の書式がアプリの画面に影響しないよう、切り離した場所(shadow root)に表示する
const OUTSIDE = 'position:fixed;left:-20000px;top:0;visibility:hidden'
function stage() {
  const host = document.createElement('div')
  const inner = document.createElement('div')
  host.attachShadow({ mode: 'open' }).append(inner)
  return { host, inner }
}
async function renderWord(data: Blob) {
  const { renderAsync } = await import('docx-preview')
  const { host, inner } = stage()
  const css = document.createElement('style')
  css.textContent = `.docx-wrapper{background:none!important;padding:0!important;align-items:stretch!important}
    .docx-wrapper>section.docx{box-shadow:none!important;border:1px solid #dfe2e7;margin:0 0 12px!important}
    section.docx{background:#fff;color:#16191f;overflow:hidden}`
  const styles = document.createElement('div')
  await renderAsync(data, inner, styles, { renderAltChunks: false, ignoreFonts: false, renderComments: false, experimental: true })
  inner.before(styles, css)
  return host
}
async function renderSlides(data: Blob) {
  const { init } = await import('pptx-preview')
  const { host, inner } = stage()
  const css = document.createElement('style')
  css.textContent = '.pptx-preview-wrapper{height:auto!important;background:none!important;overflow:visible!important}.pptx-preview-slide-wrapper{margin:0 auto 12px!important;outline:1px solid #dfe2e7}'
  inner.before(css)
  // 文字の大きさを測りながら並べるため、画面の外に置いて組み立てる
  host.style.cssText = OUTSIDE
  document.body.append(host)
  try { await init(inner, { width: 960 }).preview(await data.arrayBuffer()) } finally { host.remove(); host.style.cssText = '' }
  return host
}
function Paper({ content, zoom, note }: { content: HTMLElement; zoom: number; note?: string }) {
  const [ref, width] = useWidth()
  const slot = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState(0)
  useEffect(() => {
    slot.current!.replaceChildren(content)
    setNatural(Math.max(slot.current!.scrollWidth, ...[...content.shadowRoot!.querySelectorAll<HTMLElement>('section, .pptx-preview-slide-wrapper')].map((e) => e.offsetWidth)))
    // 中のリンクは、アプリのほかの URL と同じように開く
    const click = (e: Event) => {
      const a = e.composedPath().find((x): x is HTMLAnchorElement => x instanceof HTMLAnchorElement)
      if (!a) return
      const href = a.getAttribute('href') ?? ''
      e.preventDefault()
      if (href.startsWith('#')) content.shadowRoot!.getElementById(href.slice(1))?.scrollIntoView()
      else if (/^https?:\/\//.test(href) && !openPage(href)) window.open(href, '_blank', 'noopener,noreferrer')
    }
    content.addEventListener('click', click)
    return () => content.removeEventListener('click', click)
  }, [content])
  const scale = natural && width ? Math.min(1, (width - 24) / natural) * zoom : 1
  return <div ref={ref} className="absolute inset-0 overflow-auto"><div className="mx-auto w-max p-3" style={{ zoom: scale }}><div ref={slot} className="w-max" /></div>
    {note && <p className="px-4 pb-4 text-center text-xs text-sub">{note}</p>}</div>
}

// Excel と CSV ---------------------------------------------------------------
function Sheets({ sheets, zoom, note }: { sheets: Sheet[]; zoom: number; note?: string }) {
  const [at, setAt] = useState(0)
  const s = sheets[at]
  if (!s) return <Message text="表示できるシートがありません。">{null}</Message>
  const head = 'sticky z-10 border border-line bg-muted px-1 text-center text-xs font-normal text-sub'
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="min-h-0 flex-1 overflow-auto bg-[#fff] text-[#16191f]">
        {!s.rows.length ? <p className="p-4 text-[#5a6270]">このシートは空です。</p> : <table style={{ zoom, width: s.widths.reduce((a, b) => a + b, 44) }} className="table-fixed border-collapse text-[13px]">
          <colgroup><col style={{ width: 44 }} />{s.widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead><tr><th className={cx(head, 'top-0 left-0 z-20!')} />{s.widths.map((_, i) => <th key={i} scope="col" className={cx(head, 'top-0')}>{colName(i)}</th>)}</tr></thead>
          <tbody>{s.rows.map((r, y) => <tr key={y} className="h-6"><th scope="row" className={cx(head, 'left-0 tabular-nums')}>{y + 1}</th>
            {r.map((c, x) => c && <td key={x} rowSpan={c.rows} colSpan={c.cols} style={c.css} title={c.text.length > 12 ? c.text : undefined} className={cx('overflow-hidden border border-[#dfe2e7] px-1.5 text-ellipsis', c.css?.whiteSpace ? 'align-top [overflow-wrap:anywhere]' : 'whitespace-nowrap', c.right && 'text-right')}>{c.text}</td>)}</tr>)}</tbody>
        </table>}
      </div>
      {(sheets.length > 1 || s.cut || note) && <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-surface px-2 py-1.5">
        {sheets.length > 1 && <div role="tablist" aria-label="シート" className="flex max-w-full gap-1 overflow-x-auto">{sheets.map((x, i) => <button key={i} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)} className={cx('rounded-md px-2.5 py-1 whitespace-nowrap', i === at ? 'bg-accent text-on-accent' : 'hover:bg-hover')}>{x.name}</button>)}</div>}
        <span className="text-xs text-sub">{s.cut && '大きな表のため、2,000行・100列までを表示しています。'}{note}</span>
      </div>}
    </div>
  )
}
