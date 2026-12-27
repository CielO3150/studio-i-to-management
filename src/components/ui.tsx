import { AlertTriangle, CheckCircle2, Circle, CircleDot, Clock3, Loader2, RotateCcw, Search, X, XCircle, type LucideIcon } from 'lucide-react'
import {
  createContext, Fragment, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type FormEvent, type ReactNode,
} from 'react'
import { PRIORITY, PROJECT_STATUS, PROPOSAL_STATUS, TASK_STATUS } from '../lib/labels'
import { useImageUrl } from '../lib/data'
import { AppError } from '../lib/supabase'
import type { Priority, ProjectStatus, ProposalStatus, TaskStatus } from '../lib/types'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const BUTTON = {
  primary: 'bg-accent text-on-accent border-accent-line hover:bg-accent-hover',
  secondary: 'bg-surface text-ink border-line hover:bg-muted',
  ghost: 'bg-transparent text-sub border-transparent hover:bg-hover hover:text-ink',
  danger: 'bg-surface text-danger border-line hover:bg-danger-soft',
}
export function Button({ variant = 'secondary', icon: Icon, busy, small, children, className, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON; icon?: LucideIcon; busy?: boolean; small?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy}
      className={cx('inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        small ? 'min-h-8 px-2.5 text-xs' : 'min-h-9 px-3.5 text-sm max-md:min-h-10', BUTTON[variant], className)}>
      {busy ? <Loader2 size={16} className="animate-spin" /> : Icon && <Icon size={small ? 14 : 16} />}
      {children}
    </button>
  )
}
export function IconButton({ icon: Icon, label, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...p}
      className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-md text-sub transition-colors hover:bg-hover hover:text-ink disabled:opacity-40', className)}>
      <Icon size={18} />
    </button>
  )
}

export function Field({ label, required, hint, children, className }:
  { label: string; required?: boolean; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-medium text-sub">
        {label}{required && <span className="ml-1.5 text-danger">必須</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-sub">{hint}</span>}
    </label>
  )
}

/** 日本語入力の変換中に文字が乱れないよう、入力中の文字はここで持つ。 */
export function SearchBox({ value, onChange, label, className }: { value: string; onChange: (v: string) => void; label: string; className?: string }) {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (value !== sent.current && document.activeElement !== box.current) { sent.current = value; setText(value) } }, [value])
  const send = (v: string) => { sent.current = v; onChange(v) }
  return (
    <div className={cx('relative', className)}>
      <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sub" />
      <input ref={box} type="search" aria-label={label} placeholder={label} className="input pl-8!" value={text}
        onChange={(e) => { setText(e.target.value); if (!(e.nativeEvent as InputEvent).isComposing) send(e.target.value) }}
        onCompositionEnd={(e) => send(e.currentTarget.value)} />
    </div>
  )
}

export function Select<T extends string>({ value, onChange, options, empty, label, className, disabled }: {
  value: T | ''; onChange: (v: T) => void; options: Record<string, string> | { id: string; name: string }[]
  empty?: string; label?: string; className?: string; disabled?: boolean
}) {
  const list = Array.isArray(options) ? options : Object.entries(options).map(([id, name]) => ({ id, name }))
  return (
    <select aria-label={label} className={cx('input', className)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
}

/** 複数選択。検索しながらチェックで選ぶ。 */
export function CheckList({ options, value, onChange, empty = '選択できる項目がありません', label }: {
  options: { id: string; name: string; note?: string }[]; value: string[]; onChange: (v: string[]) => void; empty?: string; label: string
}) {
  const [q, setQ] = useState('')
  const shown = options.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()) || value.includes(o.id))
  return (
    <fieldset className="rounded-md border border-line bg-surface">
      <legend className="sr-only">{label}</legend>
      {options.length > 8 && (
        <input className="w-full border-b border-line px-2.5 py-1.5 outline-none" placeholder="名前で絞り込む" value={q} onChange={(e) => setQ(e.target.value)} aria-label={`${label}を絞り込む`} />
      )}
      <div className="max-h-44 overflow-y-auto py-1">
        {!options.length && <p className="px-2.5 py-1.5 text-xs text-sub">{empty}</p>}
        {options.length > 0 && !shown.length && <p className="px-2.5 py-1.5 text-xs text-sub">一致する項目がありません</p>}
        {shown.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-center gap-2 px-2.5 py-1 hover:bg-muted max-md:py-2">
            <input type="checkbox" className="size-4 accent-(--accent)" checked={value.includes(o.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))} />
            <span className="min-w-0 truncate">{o.name}</span>
            {o.note && <span className="ml-auto shrink-0 text-xs text-sub">{o.note}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// 状態と重要度の表示。色だけに頼らず、必ず文字を添える。
type Tone = 'red' | 'amber' | 'blue' | 'green' | 'purple' | 'gray'
const TONE: Record<Tone, string> = { red: 'tone tone-red', amber: 'tone tone-amber', blue: 'tone tone-blue', green: 'tone tone-green', purple: 'tone tone-purple', gray: 'tone tone-gray' }
const PRIORITY_TONE: Record<Priority, Tone> = { urgent: 'red', high: 'amber', normal: 'blue', low: 'gray' }
/** タスクの枠と背景。終わったタスクは目立たせない。 */
export const taskTone = (t: { priority: Priority; status: TaskStatus }) => TONE[t.status === 'done' ? 'gray' : PRIORITY_TONE[t.priority]]
const PROJECT_TONE: Record<ProjectStatus, Tone> = {
  planning: 'purple', preparing: 'blue', developing: 'blue', testing: 'amber', release_prep: 'red', released: 'green', paused: 'gray', cancelled: 'gray',
}
export const projectTone = (status: ProjectStatus) => TONE[PROJECT_TONE[status]]
export const Tag = ({ children, tone = 'gray', icon: Icon, bold }: { children: ReactNode; tone?: Tone; icon?: LucideIcon; bold?: boolean }) => (
  <span className={cx('inline-flex w-fit shrink-0 items-center gap-1 rounded-sm border px-1.5 text-xs leading-5 whitespace-nowrap text-(--tone)', TONE[tone], bold && 'font-bold')}>{Icon && <Icon size={13} />}{children}</span>
)
const TASK_TAG: Record<TaskStatus, [LucideIcon, Tone]> = {
  todo: [Circle, 'gray'], in_progress: [CircleDot, 'blue'], review: [Clock3, 'amber'], fixing: [RotateCcw, 'red'], done: [CheckCircle2, 'green'],
}
export function TaskStatusTag({ status }: { status: TaskStatus }) {
  const [icon, tone] = TASK_TAG[status]
  return <Tag icon={icon} tone={tone}>{TASK_STATUS[status]}</Tag>
}
export const PriorityTag = ({ priority }: { priority: Priority }) => (
  <Tag tone={PRIORITY_TONE[priority]} bold={priority === 'urgent' || priority === 'high'}><span className="sr-only">優先度 </span>{PRIORITY[priority]}</Tag>
)
export const ProjectStatusTag = ({ status }: { status: ProjectStatus }) => <Tag tone={PROJECT_TONE[status]} bold={status === 'release_prep'}>{PROJECT_STATUS[status]}</Tag>
const PROPOSAL_TAG: Record<ProposalStatus, [LucideIcon, Tone]> = {
  draft: [Circle, 'gray'], submitted: [CircleDot, 'blue'], reviewing: [Clock3, 'amber'], revision_requested: [RotateCcw, 'red'], approved: [CheckCircle2, 'green'], rejected: [XCircle, 'gray'],
}
export function ProposalStatusTag({ status }: { status: ProposalStatus }) {
  const [icon, tone] = PROPOSAL_TAG[status]
  return <Tag icon={icon} tone={tone}>{PROPOSAL_STATUS[status]}</Tag>
}

export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div className="flex items-center gap-3">
      <div role="progressbar" aria-label={label ?? '進捗'} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-sm bg-accent-soft">
        <div className="h-full bg-accent-ink" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right text-sm font-medium tabular-nums">{pct}%</span>
    </div>
  )
}

/** 丸いアイコン。画像がない人は名前の1文字目を表示する。 */
export function Avatar({ profile, size = 28, className }: { profile?: { name: string; avatar_path: string | null }; size?: number; className?: string }) {
  const url = useImageUrl(profile?.avatar_path ?? null, 'avatars')
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: size * 0.45 }}
      className={cx('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-accent-soft leading-none font-medium text-accent-ink select-none', className)}>
      {url ? <img src={url} alt="" className="size-full object-cover" /> : [...(profile?.name ?? '')][0]}
    </span>
  )
}

export const PageHeader = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <header className="no-print mb-5 flex flex-wrap items-end justify-between gap-3">
    <div className="min-w-0">
      <h1 className="text-xl font-bold break-words">{title}</h1>
      {sub && <div className="mt-1 text-sm text-sub">{sub}</div>}
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </header>
)
export const Panel = ({ title, action, children, flush, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) => (
  <section className={cx('panel min-w-0', className)}>
    {title && (
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2">
        <h2 className="font-bold">{title}</h2>
        {action}
      </div>
    )}
    <div className={flush ? '' : 'p-4'}>{children}</div>
  </section>
)
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="px-4 py-8 text-center text-sm text-sub">
    <p>{children}</p>
    {action && <div className="mt-3">{action}</div>}
  </div>
)
export const Loading = () => (
  <div role="status" className="flex items-center justify-center gap-2 py-16 text-sub"><Loader2 size={18} className="animate-spin" />読み込み中</div>
)
export function LoadError({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="panel flex flex-wrap items-center gap-3 p-4">
      <AlertTriangle size={18} className="text-danger" />
      <span className="flex-1">{error instanceof AppError ? error.message : '読み込めませんでした。'}</span>
      {retry && <Button small onClick={retry}>再読み込み</Button>}
    </div>
  )
}
export const Notice = ({ children, tone = 'warn' }: { children: ReactNode; tone?: 'warn' | 'info' }) => (
  <div className={cx('flex gap-2 rounded-md border px-3 py-2 text-sm', tone === 'warn' ? 'border-warn-line bg-warn-soft' : 'border-accent-line bg-accent-soft')}>
    {tone === 'warn' && <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />}
    <div className="min-w-0">{children}</div>
  </div>
)

export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: Record<T, string>; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-line bg-surface p-0.5">
      {(Object.entries(items) as [T, string][]).map(([k, name]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          className={cx('min-h-8 rounded-sm px-2 text-sm whitespace-nowrap sm:px-3', value === k ? 'bg-accent font-medium text-on-accent' : 'text-sub hover:text-ink')}>{name}</button>
      ))}
    </div>
  )
}

/** 画面中央に表示するモーダル。フォーカスの閉じ込めと Esc は dialog 要素に任せる。 */
export function Modal({ title, onClose, children, footer, wide, onSubmit }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; onSubmit?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  const body = (
    <>
      <div className="flex shrink-0 items-center justify-between border-b border-line py-2 pr-2 pl-5">
        <h2 id={id} className="text-base font-bold">{title}</h2>
        <IconButton icon={X} label="閉じる" onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </>
  )
  const box = 'flex max-h-[calc(100dvh-32px)] flex-col'
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}
      className={cx('m-auto w-[calc(100vw-24px)] rounded-lg border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40', wide ? 'max-w-3xl' : 'max-w-lg')}>
      {onSubmit
        ? <form className={box} onSubmit={(e: FormEvent) => { e.preventDefault(); e.stopPropagation(); onSubmit() }}>{body}</form>
        : <div className={box}>{body}</div>}
    </dialog>
  )
}

// 成功・エラーのお知らせと確認ダイアログ -------------------------------------------
type Level = 'ok' | 'warn' | 'error'
type Toast = { id: number; text: string; level: Level }
const LEVEL: Record<Level, { color: string; icon: LucideIcon; name: string; ms: number }> = {
  ok: { color: '#2c6448', icon: CheckCircle2, name: '', ms: 4000 },
  warn: { color: '#b5700a', icon: AlertTriangle, name: '確認: ', ms: 8000 },
  error: { color: '#b3261e', icon: XCircle, name: 'エラー: ', ms: 9000 },
}
type Ask = { title: string; body: ReactNode; ok: string; danger?: boolean }
interface Feedback {
  toast: (text: string) => void
  fail: (e: unknown) => void
  confirm: (a: Ask) => Promise<boolean>
}
const Ctx = createContext<Feedback>(null!)
export const useFeedback = () => useContext(Ctx)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [ask, setAsk] = useState<(Ask & { done: (v: boolean) => void }) | null>(null)
  const seq = useRef(0)
  const close = (id: number) => setToasts((t) => t.filter((x) => x.id !== id))
  const add = useCallback((text: string, level: Level) => {
    const id = ++seq.current
    setToasts((t) => [...t.slice(-2), { id, text, level }])
  }, [])
  const [api] = useState<Feedback>(() => ({
    toast: (text) => add(text, 'ok'),
    fail: (e) => {
      if (!(e instanceof AppError)) console.error(e)
      // 入力の直しや読み込み直しで解決できるものは「注意」、それ以外は「エラー」として色を分ける
      if (e instanceof AppError) add(e.message, [409, 422].includes(e.status) ? 'warn' : 'error')
      else add('処理できませんでした。もう一度お試しください。', 'error')
    },
    confirm: (a) => new Promise((done) => setAsk({ ...a, done })),
  }))
  const answer = (v: boolean) => { ask?.done(v); setAsk(null) }
  const box = useRef<HTMLDivElement>(null)
  // モーダル(最前面レイヤー)より上に出すため popover を使う
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (toasts.length) el.showPopover()
  }, [toasts])
  return (
    <Ctx.Provider value={api}>
      {children}
      {ask && (
        <Modal title={ask.title} onClose={() => answer(false)} footer={<>
          <Button onClick={() => answer(false)}>キャンセル</Button>
          <Button variant={ask.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{ask.ok}</Button>
        </>}>{ask.body}</Modal>
      )}
      <div ref={box} popover="manual" aria-live="polite" className="no-print fixed inset-x-0 top-auto bottom-20 m-0 mx-auto w-max max-w-full bg-transparent px-3 lg:bottom-6">
        <div className="flex flex-col items-center gap-2">{toasts.map((t) => <ToastBox key={t.id} toast={t} close={close} />)}</div>
      </div>
    </Ctx.Provider>
  )
}

// 文節で改行する機能がないブラウザでは、単語の切れ目(助詞や句読点は前の語に付ける)でだけ改行できるようにする
const PHRASE = typeof CSS !== 'undefined' && CSS.supports('word-break', 'auto-phrase')
function Phrase({ children }: { children: string }) {
  if (PHRASE || !('Segmenter' in Intl)) return children
  const words: string[] = []
  for (const { segment } of new Intl.Segmenter('ja', { granularity: 'word' }).segment(children)) {
    if (words.length && /^[ぁ-ん、。！？」』）・ー\s]+$/.test(segment)) words[words.length - 1] += segment
    else words.push(segment)
  }
  return words.map((w, i) => <Fragment key={i}>{i > 0 && <wbr />}{w}</Fragment>)
}

/** 囲みの線が表示時間に合わせて左上から1周ぶん消えていき、消え終わると閉じる。カーソルを載せている間は止まる。 */
function ToastBox({ toast: t, close }: { toast: Toast; close: (id: number) => void }) {
  const line = useRef<SVGRectElement>(null)
  const timer = useRef<Animation>(null)
  const { color, icon: Icon, name, ms } = LEVEL[t.level]
  useEffect(() => {
    const a = line.current!.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: -1 }], { duration: ms, fill: 'forwards' })
    a.onfinish = () => close(t.id)
    timer.current = a
    return () => { a.onfinish = null; a.cancel() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id])
  return (
    <div role={t.level === 'ok' ? 'status' : 'alert'} data-level={t.level} onMouseEnter={() => timer.current?.pause()} onMouseLeave={() => timer.current?.play()}
      className="relative flex max-w-full items-stretch bg-[#fff] text-[15px] leading-6 text-[#16191f] shadow-lg">
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full">
        <rect ref={line} x="1.5" y="1.5" fill="none" stroke={color} strokeWidth="3" pathLength={1} strokeDasharray="1 1" style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }} />
      </svg>
      <Icon size={20} className="mt-3.5 ml-4 shrink-0" style={{ color }} />
      <span className="phrase min-w-0 py-3 pl-2.5">{name && <span className="sr-only">{name}</span>}<Phrase>{t.text}</Phrase></span>
      <button type="button" aria-label="閉じる" className="ml-3 flex min-h-12 w-14 shrink-0 items-center justify-center hover:bg-[#eceef1]" onClick={() => close(t.id)}><X size={26} /></button>
    </div>
  )
}

/** 保存処理の共通部分: 二重送信の防止、成功・失敗の表示 */
export function useAction() {
  const { toast, fail } = useFeedback()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const run = useCallback(async (job: () => Promise<unknown>, done?: string) => {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    try {
      await job()
      if (done) toast(done)
      return true
    } catch (e) {
      fail(e)
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [toast, fail])
  return [run, busy] as const
}
