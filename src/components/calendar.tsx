import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Flag, Play, Plus, Rocket, Trash2, Users } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useDirectory } from '../auth'
import { refreshEvent, useEvents, useTasks } from '../lib/data'
import { addDays, addMonths, dateOf, diffDays, fmtDate, fmtShort, startOfWeek, timeOf, today, toIso } from '../lib/date'
import { EVENT_TYPE, fieldName, FIELDS, TASK_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { rpc } from '../lib/supabase'
import type { CalendarEvent, EventType, Project, Task } from '../lib/types'
import { isOverdue, useTaskActions } from './tasks'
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
  if (tasks.isPending || events.isPending) return <Loading />
  if (tasks.error || events.error) return <LoadError error={tasks.error ?? events.error} retry={() => { void tasks.refetch(); void events.refetch() }} />

  const project = projectId ?? get('project'), field = get('field'), who = get('who')
  const items: Item[] = []
  for (const t of tasks.data) {
    if ((project && t.project_id !== project) || (field && t.field_id !== field) || (who && !t.assignees.some((a) => a.profile_id === who))) continue
    const base = { title: t.title, project: t.project_id, task: t, done: t.status === 'done', movable: dir.canEditTask(t) }
    if (t.start_date && t.start_date !== t.due_date) items.push({ ...base, key: `${t.id}s`, from: t.start_date, to: t.start_date, kind: '開始', edge: 'start', icon: Play, tone: 'bg-white border-line text-ink' })
    if (t.due_date) items.push({ ...base, key: `${t.id}d`, from: t.due_date, to: t.due_date, kind: '締め切り', edge: 'due', icon: Flag, tone: isOverdue(t) ? 'bg-white border-danger text-danger' : 'bg-navy-50 border-navy-200 text-navy-800' })
  }
  for (const e of events.data) {
    if ((project && e.project_id !== project) || (field && e.field_id !== field) || (who && !e.event_attendees.some((a) => a.profile_id === who))) continue
    items.push({
      key: e.id, from: dateOf(e.starts_at), to: dateOf(e.ends_at), time: e.all_day ? undefined : timeOf(e.starts_at), endTime: e.all_day ? undefined : timeOf(e.ends_at),
      title: e.title, kind: EVENT_TYPE[e.type], project: e.project_id ?? '', icon: Users, tone: 'bg-navy-700 border-navy-700 text-white', event: e,
      movable: e.project_id ? dir.canManage(e.project_id) || e.created_by === dir.me.id : dir.me.admin,
    })
  }
  if (!field && !who) for (const p of dir.projects) {
    if (project && p.id !== project) continue
    const base = { project: p.id, projectRow: p, movable: dir.canManage(p.id), icon: Rocket, tone: 'bg-gray-800 border-gray-800 text-white' }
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
  const Chip = ({ i, d, full }: { i: Item; d: string; full?: boolean }) => (
    <button type="button" draggable={i.movable} onDragStart={(e) => { e.dataTransfer.setData('text/plain', `${i.key}|${d}`); e.dataTransfer.effectAllowed = 'move' }}
      onClick={(e) => { e.stopPropagation(); open(i) }} title={`${i.kind}: ${i.title}${i.project ? `（${dir.projectName(i.project)}）` : ''}`}
      className={cx('flex w-full items-center gap-1 rounded-sm border px-1 text-left text-xs leading-5', i.tone, i.done && 'opacity-55')}>
      <i.icon size={11} className="shrink-0" />
      {i.time && i.from === d && <span className="shrink-0 tabular-nums max-md:hidden">{i.time}</span>}
      <span className={full ? 'break-words' : 'truncate'}><span className="sr-only">{i.kind} </span>{i.title}</span>
      {i.done && <span className="ml-auto shrink-0 text-[10px] max-md:sr-only">完了</span>}
    </button>
  )

  const step = (n: number) => set({ date: view === 'month' || view === 'list' ? addMonths(day, n) : addDays(day, view === 'week' ? 7 * n : n) })
  const first = `${day.slice(0, 7)}-01`
  const week = startOfWeek(day)
  const heading = view === 'week' ? `${fmtDate(week)} 〜 ${fmtDate(addDays(week, 6))}` : view === 'day' ? `${fmtDate(day)}（${fmtShort(day).slice(-2, -1)}）` : `${Number(day.slice(0, 4))}年${Number(day.slice(5, 7))}月`
  let body: ReactNode
  if (view === 'month') {
    const start = startOfWeek(first)
    const count = Math.ceil((diffDays(start, addMonths(first, 1))) / 7) * 7
    body = (
      <div className="panel overflow-hidden">
        <div className="grid grid-cols-7 border-b border-line bg-gray-50 text-center text-xs text-sub">{['日', '月', '火', '水', '木', '金', '土'].map((d) => <div key={d} className="py-1.5">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {Array.from({ length: count }, (_, n) => addDays(start, n)).map((d, n) => {
            const list = on(d)
            return (
              <div key={d} data-date={d} {...dropProps(d)} onClick={() => setForm({ date: d })}
                className={cx('group min-h-20 min-w-0 cursor-pointer border-line p-1 md:min-h-28', n % 7 !== 6 && 'border-r', n < count - 7 && 'border-b', d.slice(0, 7) !== first.slice(0, 7) && 'bg-gray-50 text-sub')}>
                <button type="button" aria-label={`${fmtDate(d)}の予定を見る`} onClick={(e) => { e.stopPropagation(); set({ view: 'day', date: d }) }}
                  className={cx('mb-0.5 inline-flex size-6 items-center justify-center rounded-sm text-xs tabular-nums hover:underline', d === today() && 'bg-navy-800 font-bold text-white')}>{Number(d.slice(8))}</button>
                <div className="space-y-0.5">
                  {list.slice(0, 3).map((i) => <Chip key={i.key} i={i} d={d} />)}
                  {list.length > 3 && <button type="button" className="text-xs text-sub hover:underline" onClick={(e) => { e.stopPropagation(); set({ view: 'day', date: d }) }}>ほか{list.length - 3}件</button>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  } else if (view === 'list') {
    const days = Array.from({ length: diffDays(first, addMonths(first, 1)) }, (_, n) => addDays(first, n)).filter((d) => on(d).length)
    body = (
      <div className="panel divide-y divide-line">
        {!days.length && <Empty>この月の予定はありません。</Empty>}
        {days.map((d) => (
          <div key={d} className="grid gap-2 px-4 py-3 sm:grid-cols-[6.5rem_1fr]">
            <div className={cx('font-medium tabular-nums', d === today() && 'text-navy-700')}>{fmtShort(d)}{d === today() && <span className="ml-1.5 text-xs">今日</span>}</div>
            <ul className="min-w-0 space-y-2">
              {on(d).map((i) => (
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
        ))}
      </div>
    )
  } else {
    const days = view === 'week' ? Array.from({ length: 7 }, (_, n) => addDays(week, n)) : [day]
    const H = 40
    const cols = { gridTemplateColumns: `3rem repeat(${days.length}, minmax(${view === 'week' ? '6.5rem' : '0'}, 1fr))` }
    body = (
      <div className="panel max-h-[72vh] overflow-auto">
        <div className={cx(view === 'week' && 'min-w-[760px]')}>
          <div className="sticky top-0 z-10 border-b border-line bg-white">
            <div className="grid" style={cols}>
              <div className="self-end pb-1 text-center text-[10px] text-sub">終日</div>
              {days.map((d) => (
                <div key={d} data-date={d} {...dropProps(d)} className="min-h-16 min-w-0 space-y-0.5 border-l border-line p-1">
                  <button type="button" onClick={() => set({ view: 'day', date: d })} className={cx('mb-1 block w-full rounded-sm text-center text-xs leading-6', d === today() ? 'bg-navy-800 font-bold text-white' : 'text-sub')}>{fmtShort(d)}</button>
                  {on(d).filter((i) => !i.time).map((i) => <Chip key={i.key} i={i} d={d} full={view === 'day'} />)}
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
        <Button small onClick={() => set({ date: today() })}>今日</Button>
        <div className="flex w-full items-center justify-between gap-2 md:ml-auto md:w-auto">
          <Tabs label="カレンダーの表示形式" value={view} items={{ month: '月', week: '週', day: '日', list: 'リスト' }} onChange={(v) => { localStorage.setItem(VIEW_KEY, v); set({ view: v }) }} />
          <Button variant="primary" icon={Plus} onClick={() => setForm({ date: day })}>予定を追加</Button>
        </div>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 md:flex">
        {!projectId && <Select className={w} label="プロジェクト" empty="全プロジェクト" options={dir.projects} value={get('project')} onChange={(v) => set({ project: v })} />}
        <Select className={w} label="分野" empty="全分野" options={[...FIELDS]} value={field} onChange={(v) => set({ field: v })} />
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
        <Field label="分野"><Select value={f.field_id} empty="指定なし" options={[...FIELDS]} onChange={(v) => set({ field_id: v })} /></Field>
        <Field label="プロジェクト" className="col-span-2">
          <Select value={f.project_id} disabled={Boolean(e)} empty={dir.me.admin || e ? 'スタジオ全体' : '選択してください'} options={dir.projects} onChange={(v) => set({ project_id: v, attendee_ids: [] })} />
        </Field>
        <label className="col-span-2 flex items-center gap-2"><input type="checkbox" className="size-4 accent-navy-800" checked={f.all_day} onChange={(x) => set({ all_day: x.target.checked })} />終日</label>
        <Field label="開始日" required><input type="date" required className="input" value={f.from} onChange={(x) => set({ from: x.target.value, to: x.target.value > f.to ? x.target.value : f.to })} /></Field>
        {!f.all_day && <Field label="開始時刻" required><input type="time" required className="input" value={f.t1} onChange={(x) => set({ t1: x.target.value })} /></Field>}
        <Field label="終了日" required><input type="date" required className="input" min={f.from} value={f.to} onChange={(x) => set({ to: x.target.value })} /></Field>
        {!f.all_day && <Field label="終了時刻" required><input type="time" required className="input" value={f.t2} onChange={(x) => set({ t2: x.target.value })} /></Field>}
        <div className="col-span-2">
          <div className="mb-1 text-xs font-medium text-sub">参加者</div>
          <CheckList label="参加者" value={f.attendee_ids} onChange={(v) => set({ attendee_ids: v })}
            options={f.project_id ? dir.membersOf(f.project_id) : dir.active.map((p) => ({ id: p.id, name: p.name, note: p.member_fields.map((m) => fieldName(m.field_id)).join('・') }))} />
        </div>
        <Field label="詳細" className="col-span-2"><textarea className="input min-h-20" maxLength={10000} value={f.description} onChange={(x) => set({ description: x.target.value })} /></Field>
      </fieldset>
    </Modal>
  )
}

