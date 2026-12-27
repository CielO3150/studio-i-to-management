import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Flag, Play, Plus, Rocket, Trash2, Users } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useDirectory } from '../auth'
import { refreshEvent, useEvents, useTasks } from '../lib/data'
import { addDays, addMonths, dateOf, diffDays, fmtDate, fmtShort, startOfWeek, timeOf, today, toIso, weekday } from '../lib/date'
import { EVENT_TYPE, TASK_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { AppError, rpc } from '../lib/supabase'
import type { CalendarEvent, EventType, Project, Task } from '../lib/types'
import { isOverdue, useTaskActions } from './tasks'
import { LinksIn } from './text'
import { Button, CheckList, cx, Empty, Field, IconButton, LoadError, Loading, Modal, Select, Tabs, useAction, useFeedback } from './ui'

type Item = {
  key: string; from: string; to: string; time?: string; endTime?: string; title: string; kind: string; project: string
  icon: typeof Flag; tone: string; done?: boolean; movable: boolean
  task?: Task; edge?: 'start' | 'due'; event?: CalendarEvent; projectRow?: Project
}
type View = 'month' | 'week' | 'day' | 'list'
const VIEW_KEY = 'studio-calendar-view'

export function CalendarView({ projectId }: { projectId?: string }) {
  const dir = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const tasks = useTasks()
  const events = useEvents()
  const act = useTaskActions()
  const [run] = useAction()
  const { get, set } = useParamState()
  const [form, setForm] = useState<{ event?: CalendarEvent; date?: string; time?: string } | null>(null)
  const view = (get('view') || localStorage.getItem(VIEW_KEY) || (innerWidth < 768 ? 'list' : 'month')) as View
  const day = /^\d{4}-\d{2}-\d{2}$/.test(get('date')) ? get('date') : today()
  // 月とリストは全期間がつながっているため、いま見えている月だけを別に覚える
  const [seen, setSeen] = useState(day.slice(0, 7))
  // 移動先の日付。URL の反映を待たずに動かすため、別に持つ。
  const [jump, setJump] = useState({ date: day })
  const settled = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { fail } = useFeedback()
  useEffect(() => () => clearTimeout(settled.current), [])
  // 通知から開いたときは、その予定を表示する
  const wanted = get('event')
  useEffect(() => {
    if (!wanted || !events.data) return
    const e = events.data.find((x) => x.id === wanted)
    set(e ? { event: '', date: dateOf(e.starts_at) } : { event: '' })
    if (e) { setForm({ event: e }); setJump({ date: dateOf(e.starts_at) }) } else fail(new AppError('この予定は取り消されています。', 422))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, events.data])
  if (tasks.isPending || events.isPending) return <Loading />
  if (tasks.error || events.error) return <LoadError error={tasks.error ?? events.error} retry={() => { void tasks.refetch(); void events.refetch() }} />

  const project = projectId ?? get('project'), field = get('field'), who = get('who')
  const items: Item[] = []
  for (const t of tasks.data) {
    if ((project && t.project_id !== project) || (field && t.field_id !== field) || (who && !t.assignees.some((a) => a.profile_id === who))) continue
    const base = { title: t.title, project: t.project_id, task: t, done: t.status === 'done', movable: dir.canEditTask(t) }
    if (t.start_date && t.start_date !== t.due_date) items.push({ ...base, key: `${t.id}s`, from: t.start_date, to: t.start_date, kind: '開始', edge: 'start', icon: Play, tone: 'bg-surface border-line text-ink' })
    if (t.due_date) items.push({ ...base, key: `${t.id}d`, from: t.due_date, to: t.due_date, kind: '締め切り', edge: 'due', icon: Flag, tone: isOverdue(t) ? 'bg-surface border-danger text-danger' : 'bg-accent-soft border-accent-line text-accent-ink' })
  }
  for (const e of events.data) {
    if ((project && e.project_id !== project) || (field && e.field_id !== field) || (who && !e.event_attendees.some((a) => a.profile_id === who))) continue
    items.push({
      key: e.id, from: dateOf(e.starts_at), to: dateOf(e.ends_at), time: e.all_day ? undefined : timeOf(e.starts_at), endTime: e.all_day ? undefined : timeOf(e.ends_at),
      title: e.title, kind: EVENT_TYPE[e.type], project: e.project_id ?? '', icon: Users, tone: 'bg-accent border-accent-line text-on-accent', event: e,
      movable: e.project_id ? dir.canManage(e.project_id) || e.created_by === dir.me.id : dir.me.admin,
    })
  }
  if (!field && !who) for (const p of dir.projects) {
    if (project && p.id !== project) continue
    const base = { project: p.id, projectRow: p, movable: dir.canManage(p.id), icon: Rocket, tone: 'bg-ink border-ink text-surface' }
    if (p.start_date) items.push({ ...base, key: `${p.id}s`, from: p.start_date, to: p.start_date, title: p.name, kind: 'プロジェクト開始', edge: 'start' })
    if (p.release_date) items.push({ ...base, key: `${p.id}r`, from: p.release_date, to: p.release_date, title: p.name, kind: 'リリース予定', edge: 'due' })
  }
  items.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.from.localeCompare(b.from) || a.title.localeCompare(b.title))
  const on = (d: string) => items.filter((i) => i.from <= d && d <= i.to)

  const open = (i: Item) => {
    if (i.task) void nav(`/tasks/${i.task.id}`)
    else if (i.event) setForm({ event: i.event })
    else void nav(`/projects/${i.project}`)
  }
  const move = async (key: string, date: string, grabbed: string) => {
    const i = items.find((x) => x.key === key)
    const shift = diffDays(grabbed, date)
    if (!i?.movable || !shift) return
    if (i.task) {
      const next = addDays(i.from, shift)
      await act.patch(i.task, { [i.edge === 'start' ? 'start_date' : 'due_date']: next }, `${i.kind}を${fmtDate(next)}に変更しました。`)
    } else if (i.event) {
      const e = i.event
      const by = (iso: string) => new Date(Date.parse(iso) + shift * 86400e3).toISOString()
      await run(async () => {
        try { await rpc('save_event', { p_id: e.id, p_version: e.version, p_data: { starts_at: by(e.starts_at), ends_at: by(e.ends_at) } }) }
        finally { await refreshEvent(qc, e.id) }
      }, '予定の日付を変更しました。')
    } else {
      const p = i.projectRow!
      const next = addDays(i.from, shift)
      await run(async () => {
        try { await rpc('save_project', { p_id: p.id, p_version: p.version, p_data: { [i.edge === 'start' ? 'start_date' : 'release_date']: next } }) }
        finally { await qc.invalidateQueries({ queryKey: ['projects'] }) }
      }, `${i.kind}を${fmtDate(next)}に変更しました。`)
    }
  }
  const dropProps = (d: string) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const [k, g] = e.dataTransfer.getData('text/plain').split('|'); void move(k, d, g) },
  })
  const chip = (i: Item, d: string, full?: boolean) => (
    <button key={i.key} type="button" draggable={i.movable} onDragStart={(e) => { e.dataTransfer.setData('text/plain', `${i.key}|${d}`); e.dataTransfer.effectAllowed = 'move' }}
      onClick={(e) => { e.stopPropagation(); open(i) }} title={`${i.kind}: ${i.title}${i.project ? `（${dir.projectName(i.project)}）` : ''}`}
      className={cx('flex w-full items-center gap-1 rounded-sm border px-1 text-left text-xs leading-5', i.tone, i.done && 'opacity-55')}>
      <i.icon size={11} className="shrink-0" />
      {i.time && i.from === d && <span className="shrink-0 tabular-nums max-md:hidden">{i.time}</span>}
      <span className={full ? 'break-words' : 'truncate'}><span className="sr-only">{i.kind} </span>{i.title}</span>
      {i.done && <span className="ml-auto shrink-0 text-[10px] max-md:sr-only">完了</span>}
    </button>
  )

  const flow = view === 'month' || view === 'list'
  const goTo = (date: string) => { clearTimeout(settled.current); set({ date }); setJump({ date }) }
  const step = (n: number) => goTo(flow ? addMonths(`${seen}-01`, n) : addDays(day, view === 'week' ? 7 * n : n))
  // スクロールが止まったら、表示中の月を URL に残す(週・日の表示に切り替えたときも同じ月を開くため)
  const onMonth = (m: string) => {
    setSeen(m)
    clearTimeout(settled.current)
    settled.current = setTimeout(() => { if (new URLSearchParams(location.search).get('date')?.slice(0, 7) !== m) set({ date: m === today().slice(0, 7) ? today() : `${m}-01` }) }, 400)
  }
  // 登録されている一番古い日から一番新しい日までを必ず含める。入力間違いの遠い日付に引きずられないよう、前後50年で止める。
  const thisYear = Number(today().slice(0, 4))
  const years = [...items.flatMap((i) => [i.from, i.to]), day].map((d) => Number(d.slice(0, 4))).filter((y) => Math.abs(y - thisYear) <= 50)
  const range: [number, number] = [Math.min(thisYear - 5, ...years), Math.max(thisYear + 10, ...years)]
  const week = startOfWeek(day)
  const heading = view === 'week' ? `${fmtDate(week)} 〜 ${fmtDate(addDays(week, 6))}` : view === 'day' ? `${fmtDate(day)}（${fmtShort(day).slice(-2, -1)}）` : monthName(seen)
  let body: ReactNode
  if (view === 'month') {
    body = (
      <MonthFlow range={range} jump={jump} onMonth={onMonth} cell={(d) => {
        const list = on(d)
        return (
          <div key={d} data-date={d} {...dropProps(d)} onClick={() => setForm({ date: d })}
            className={cx('min-w-0 cursor-pointer overflow-hidden border-line p-1', weekday(d) !== 6 && 'border-r', addDays(d, 7).slice(5, 7) !== d.slice(5, 7) ? 'border-b-2 border-b-sub/45' : 'border-b',
              Number(d.slice(8)) === 1 && weekday(d) > 0 && 'shadow-[inset_2px_0_0_var(--color-sub)]', Number(d.slice(5, 7)) % 2 === 0 && 'bg-muted')}>
            <button type="button" aria-label={`${fmtDate(d)}の予定を見る`} onClick={(e) => { e.stopPropagation(); set({ view: 'day', date: d }) }}
              className={cx('mb-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-sm px-1 text-xs whitespace-nowrap tabular-nums hover:underline', d === today() ? 'bg-accent font-bold text-on-accent' : d.endsWith('-01') && 'font-bold')}>{d.endsWith('-01') ? <><span className="max-sm:hidden">{Number(d.slice(5, 7))}月1日</span><span className="sm:hidden">{Number(d.slice(5, 7))}/1</span></> : Number(d.slice(8))}</button>
            <div className="space-y-0.5">
              {list.slice(0, list.length > 4 ? 3 : 4).map((i) => chip(i, d))}
              {list.length > 4 && <button type="button" className="block text-xs text-sub hover:underline" onClick={(e) => { e.stopPropagation(); set({ view: 'day', date: d }) }}>ほか{list.length - 3}件</button>}
            </div>
          </div>
        )
      }} />
    )
  } else if (view === 'list') {
    const byDay = new Map<string, Item[]>()
    for (const i of items) for (let d = i.from, n = 0; d <= i.to && n < 400; d = addDays(d, 1), n++) byDay.set(d, [...(byDay.get(d) ?? []), i])
    const months = new Map<string, string[]>()
    for (const d of [...byDay.keys()].sort()) months.set(d.slice(0, 7), [...(months.get(d.slice(0, 7)) ?? []), d])
    for (const m of [today().slice(0, 7), day.slice(0, 7)]) if (!months.has(m)) months.set(m, [])
    body = (
      <ListFlow months={[...months].sort(([a], [b]) => a.localeCompare(b))} jump={jump} onMonth={onMonth} row={(d) => (
        <div key={d} className="grid gap-2 px-4 py-3 sm:grid-cols-[6.5rem_1fr]">
          <div className={cx('font-medium tabular-nums', d === today() && 'text-accent-ink')}>{fmtShort(d)}{d === today() && <span className="ml-1.5 text-xs">今日</span>}</div>
          <ul className="min-w-0 space-y-2">
            {byDay.get(d)!.map((i) => (
              <li key={i.key}>
                <button type="button" onClick={() => open(i)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 text-left hover:underline">
                  <span className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-sub"><i.icon size={13} />{i.time ? `${i.time}〜${i.endTime}` : i.kind}</span>
                  <span className="min-w-0 break-words">{i.title}</span>
                  <span className="text-xs text-sub">{[!projectId && !i.projectRow && dir.projectName(i.project), i.task && TASK_STATUS[i.task.status]].filter(Boolean).join(' / ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )} />
    )
  } else {
    const days = view === 'week' ? Array.from({ length: 7 }, (_, n) => addDays(week, n)) : [day]
    const H = 40
    const cols = { gridTemplateColumns: `3rem repeat(${days.length}, minmax(${view === 'week' ? '6.5rem' : '0'}, 1fr))` }
    body = (
      <div className="panel max-h-[72vh] overflow-auto">
        <div className={cx(view === 'week' && 'min-w-[760px]')}>
          <div className="sticky top-0 z-10 border-b border-line bg-surface">
            <div className="grid" style={cols}>
              <div className="self-end pb-1 text-center text-[10px] text-sub">終日</div>
              {days.map((d) => (
                <div key={d} data-date={d} {...dropProps(d)} className="min-h-16 min-w-0 space-y-0.5 border-l border-line p-1">
                  <button type="button" onClick={() => set({ view: 'day', date: d })} className={cx('mb-1 block w-full rounded-sm text-center text-xs leading-6', d === today() ? 'bg-accent font-bold text-on-accent' : 'text-sub')}>{fmtShort(d)}</button>
                  {on(d).filter((i) => !i.time).map((i) => chip(i, d, view === 'day'))}
                </div>
              ))}
            </div>
          </div>
          <div className="grid" style={cols} ref={(el) => { const box = el?.closest('.overflow-auto'); if (box && !(box as HTMLElement).dataset.ready) { (box as HTMLElement).dataset.ready = '1'; box.scrollTop = 8 * H } }}>
            <div>{Array.from({ length: 24 }, (_, h) => <div key={h} style={{ height: H }} className="pr-1.5 text-right text-[10px] text-sub tabular-nums">{h}:00</div>)}</div>
            {days.map((d) => {
              const timed = on(d).filter((i) => i.time)
              const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
              const span = (i: Item) => { const a = i.from < d ? 0 : min(i.time!); return [a, Math.max(i.to > d ? 1440 : min(i.endTime!), a + 25)] }
              const lanes: number[] = []
              const placed = timed.map((i) => { const [a, b] = span(i); let n = lanes.findIndex((end) => end <= a); if (n < 0) n = lanes.length; lanes[n] = b; return { i, a, b, n } })
              return (
                <div key={d} {...dropProps(d)} className="relative border-l border-line" style={{ height: 24 * H, backgroundImage: `repeating-linear-gradient(var(--color-line) 0 1px, transparent 1px ${H}px)` }}
                  onClick={(e) => { const h = Math.min(23, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / H)); setForm({ date: d, time: `${String(h).padStart(2, '0')}:00` }) }}>
                  {placed.map(({ i, a, b, n }) => (
                    <button key={i.key} type="button" draggable={i.movable} onDragStart={(e) => e.dataTransfer.setData('text/plain', `${i.key}|${d}`)} onClick={(e) => { e.stopPropagation(); open(i) }}
                      style={{ top: (a / 60) * H, height: ((b - a) / 60) * H - 2, left: `${(n / lanes.length) * 100}%`, width: `calc(${100 / lanes.length}% - 3px)` }}
                      className={cx('absolute overflow-hidden rounded-sm border px-1.5 text-left text-xs leading-4', i.tone)}>
                      <span className="font-medium">{i.title}</span> <span className="tabular-nums">{i.time}〜{i.endTime}</span>
                    </button>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }
  const w = 'md:w-auto md:max-w-44'
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <IconButton icon={ChevronLeft} label="前へ" onClick={() => step(-1)} />
        <h2 className="min-w-28 text-center text-base font-bold tabular-nums">{heading}</h2>
        <IconButton icon={ChevronRight} label="次へ" onClick={() => step(1)} />
        <Button small onClick={() => goTo(today())}>今日</Button>
        <div className="flex w-full items-center justify-between gap-2 md:ml-auto md:w-auto">
          <Tabs label="カレンダーの表示形式" value={view} items={{ month: '月', week: '週', day: '日', list: 'リスト' }} onChange={(v) => { localStorage.setItem(VIEW_KEY, v); set({ view: v }); setJump({ date: day }) }} />
          <Button variant="primary" icon={Plus} onClick={() => setForm({ date: flow && seen !== day.slice(0, 7) ? `${seen}-01` : day })}>予定を追加</Button>
        </div>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 md:flex">
        {!projectId && <Select className={w} label="プロジェクト" empty="全プロジェクト" options={dir.projects} value={get('project')} onChange={(v) => set({ project: v })} />}
        <Select className={w} label="分野" empty="全分野" options={dir.fields} value={field} onChange={(v) => set({ field: v })} />
        <Select className={w} label="担当者" empty="全担当者" options={projectId ? dir.membersOf(projectId) : dir.active} value={who} onChange={(v) => set({ who: v })} />
      </div>
      {body}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-sub">
        <span className="flex items-center gap-1"><Play size={12} />タスクの開始日</span><span className="flex items-center gap-1"><Flag size={12} />タスクの締め切り</span>
        <span className="flex items-center gap-1"><Users size={12} />予定</span><span className="flex items-center gap-1"><Rocket size={12} />プロジェクトの開始・リリース</span>
        <span className="hidden md:inline">項目をドラッグすると日付を変更できます。</span>
      </div>
      {form && <EventForm {...form} projectId={projectId ?? get('project')} onClose={() => setForm(null)} />}
    </>
  )
}

const monthName = (m: string) => `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`
const FLOW = 'panel relative h-[calc(100dvh-15.5rem)] min-h-[26rem] overflow-y-auto overscroll-contain'

/** 週の行を全期間ぶんつなげて縦にスクロールする。行の高さをそろえ、見えている前後の行だけを描く。 */
function MonthFlow({ range, jump, onMonth, cell }: { range: [number, number]; jump: { date: string }; onMonth: (m: string) => void; cell: (d: string) => ReactNode }) {
  const H = 132
  const box = useRef<HTMLDivElement>(null)
  const start = startOfWeek(`${range[0]}-01-01`)
  const weeks = Math.ceil(diffDays(start, `${range[1] + 1}-01-01`) / 7)
  const [row, setRow] = useState(() => Math.floor(diffDays(start, jump.date) / 7))
  const month = useRef('')
  const read = () => {
    const el = box.current!
    const n = Math.floor(el.scrollTop / H)
    setRow(n)
    // 上端の行の次の週に含まれる月を「いま見ている月」とする
    const m = addDays(start, (Math.round(el.scrollTop / H)) * 7 + 6).slice(0, 7)
    if (m !== month.current) { month.current = m; onMonth(m) }
  }
  // 開いたとき、今日・前へ・次へを押したときに、その月の1日の週へ移動する
  useLayoutEffect(() => {
    box.current!.scrollTop = Math.floor(diffDays(start, `${jump.date.slice(0, 7)}-01`) / 7) * H
    read()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, start])
  const from = Math.max(0, row - 4), to = Math.min(weeks, row + 14)
  return (
    <div className="panel overflow-hidden">
      <div className="grid grid-cols-7 overflow-y-scroll border-b border-line bg-muted text-center text-xs text-sub [scrollbar-color:transparent_transparent]">{['日', '月', '火', '水', '木', '金', '土'].map((d) => <div key={d} className="py-1.5">{d}</div>)}</div>
      <div ref={box} data-flow onScroll={read} tabIndex={0} role="region" aria-label="月のカレンダー" className={cx(FLOW, 'rounded-none! border-0! overflow-y-scroll!')}>
        <div className="relative" style={{ height: weeks * H }}>
          <div className="absolute inset-x-0 grid grid-cols-7" style={{ top: from * H, gridAutoRows: H }}>
            {Array.from({ length: (to - from) * 7 }, (_, n) => cell(addDays(start, from * 7 + n)))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** 予定のある日を、全期間ぶん月ごとにつなげて並べる */
function ListFlow({ months, jump, onMonth, row }: { months: [string, string[]][]; jump: { date: string }; onMonth: (m: string) => void; row: (d: string) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const month = useRef('')
  const read = () => {
    const el = box.current!
    const heads = [...el.querySelectorAll<HTMLElement>('section')]
    const m = (heads.findLast((x) => x.offsetTop <= el.scrollTop + 8) ?? heads[0])?.dataset.month
    if (m && m !== month.current) { month.current = m; onMonth(m) }
  }
  useLayoutEffect(() => {
    const el = box.current!
    const target = [...el.querySelectorAll<HTMLElement>('section')].find((x) => x.dataset.month! >= jump.date.slice(0, 7))
    el.scrollTop = target?.offsetTop ?? el.scrollHeight
    read()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump])
  return (
    <div ref={box} data-flow onScroll={read} tabIndex={0} role="region" aria-label="予定のリスト" className={FLOW}>
      {months.map(([m, days]) => (
        <section key={m} data-month={m} className="last:min-h-full">
          <h3 className="sticky top-0 z-10 border-y border-line bg-muted px-4 py-1.5 text-sm font-bold">{monthName(m)}</h3>
          {days.length ? <div className="divide-y divide-line">{days.map(row)}</div> : <Empty>この月の予定はありません。</Empty>}
        </section>
      ))}
    </div>
  )
}

function EventForm({ event: e, date, time, projectId, onClose }: { event?: CalendarEvent; date?: string; time?: string; projectId: string; onClose: () => void }) {
  const dir = useDirectory()
  const qc = useQueryClient()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const can = !e || (e.project_id ? dir.canManage(e.project_id) || e.created_by === dir.me.id : dir.me.admin)
  const [f, setF] = useState({
    title: e?.title ?? '', type: (e?.type ?? 'meeting') as EventType, project_id: e ? (e.project_id ?? '') : projectId, field_id: e?.field_id ?? '',
    description: e?.description ?? '', all_day: e ? e.all_day : !time,
    from: e ? dateOf(e.starts_at) : date!, to: e ? dateOf(e.ends_at) : date!,
    t1: e && !e.all_day ? timeOf(e.starts_at) : (time ?? '10:00'), t2: e && !e.all_day ? timeOf(e.ends_at) : time ? `${String(Math.min(23, Number(time.slice(0, 2)) + 1)).padStart(2, '0')}:${time.startsWith('23') ? '59' : '00'}` : '11:00',
    attendee_ids: e?.event_attendees.map((a) => a.profile_id) ?? [],
  })
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const save = async () => {
    let id = e?.id
    const ok = await run(async () => {
      const { from, to, t1, t2, project_id, ...rest } = f
      const data = { ...rest, starts_at: toIso(from, f.all_day ? '00:00' : t1), ends_at: toIso(to, f.all_day ? '23:59' : t2), ...(e ? {} : { project_id }) }
      id = (await rpc<{ id: string }>('save_event', { p_id: e?.id ?? null, p_version: e?.version ?? null, p_data: data })).id
    }, e ? '予定を保存しました。' : '予定を追加しました。')
    if (id) await refreshEvent(qc, id)
    if (ok) onClose()
  }
  const remove = async () => {
    if (!(await confirm({ title: '予定を削除しますか？', body: `「${e!.title}」を削除します。代表者がゴミ箱から復元できます。`, ok: '削除', danger: true }))) return
    if (await run(() => rpc('delete_event', { p_id: e!.id }), '予定を削除しました。')) { await refreshEvent(qc, e!.id); onClose() }
  }
  return (
    <Modal title={e ? (can ? '予定を編集' : '予定の詳細') : '予定を追加'} onClose={onClose} onSubmit={can ? () => void save() : undefined}
      footer={can && <>
        {e && <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => void remove()}>削除</Button>}
        <Button onClick={onClose}>キャンセル</Button><Button type="submit" variant="primary" busy={busy}>{e ? '保存' : '追加'}</Button></>}>
      <fieldset disabled={!can} className="grid grid-cols-2 gap-4">
        <Field label="予定名" required className="col-span-2"><input className="input" required maxLength={200} autoFocus value={f.title} onChange={(x) => set({ title: x.target.value })} /></Field>
        <Field label="種類"><Select value={f.type} options={EVENT_TYPE} onChange={(v) => set({ type: v })} /></Field>
        <Field label="分野"><Select value={f.field_id} empty="指定なし" options={dir.fields} onChange={(v) => set({ field_id: v })} /></Field>
        <Field label="プロジェクト" className="col-span-2">
          <Select value={f.project_id} disabled={Boolean(e)} empty={dir.me.admin || e ? 'スタジオ全体' : '選択してください'} options={dir.projects} onChange={(v) => set({ project_id: v, attendee_ids: [] })} />
        </Field>
        <label className="col-span-2 flex items-center gap-2"><input type="checkbox" className="size-4 accent-(--accent)" checked={f.all_day} onChange={(x) => set({ all_day: x.target.checked })} />終日</label>
        <Field label="開始日" required><input type="date" required className="input" value={f.from} onChange={(x) => set({ from: x.target.value, to: x.target.value > f.to ? x.target.value : f.to })} /></Field>
        {!f.all_day && <Field label="開始時刻" required><input type="time" required className="input" value={f.t1} onChange={(x) => set({ t1: x.target.value })} /></Field>}
        <Field label="終了日" required><input type="date" required className="input" min={f.from} value={f.to} onChange={(x) => set({ to: x.target.value })} /></Field>
        {!f.all_day && <Field label="終了時刻" required><input type="time" required className="input" value={f.t2} onChange={(x) => set({ t2: x.target.value })} /></Field>}
        <div className="col-span-2">
          <div className="mb-1 text-xs font-medium text-sub">参加者</div>
          <CheckList label="参加者" value={f.attendee_ids} onChange={(v) => set({ attendee_ids: v })}
            options={f.project_id ? dir.membersOf(f.project_id) : dir.active.map((p) => ({ id: p.id, name: p.name, note: p.member_fields.map((m) => dir.fieldName(m.field_id)).join('・') }))} />
        </div>
        <Field label="詳細" className="col-span-2"><textarea className="input min-h-20" maxLength={10000} value={f.description} onChange={(x) => set({ description: x.target.value })} /></Field>
        <div className="col-span-2 -mt-3 empty:hidden"><LinksIn text={f.description} /></div>
      </fieldset>
    </Modal>
  )
}

