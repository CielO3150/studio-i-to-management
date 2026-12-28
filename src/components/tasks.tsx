import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, GripVertical, Plus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useDirectory } from '../auth'
import { refreshTask, useSurveys, useTasks } from '../lib/data'
import { addDays, fmtShort, today } from '../lib/date'
import { PRIORITY, PRIORITY_ORDER, TASK_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { AppError, rpc } from '../lib/supabase'
import type { Task, TaskStatus } from '../lib/types'
import { Button, CheckList, cx, Empty, Field, LoadError, Loading, Modal, Notice, PriorityTag, SearchBox, Select, Tabs, TaskStatusTag, taskTone, useAction, useFeedback } from './ui'

export const isOverdue = (t: Task) => Boolean(t.due_date && t.status !== 'done' && t.due_date < today())
/** 7日以内に期限が来るか、期限を過ぎた未完了のタスク */
export const isSoon = (t: Task) => Boolean(t.due_date && t.status !== 'done' && t.due_date <= addDays(today(), 7))
export const blockersOf = (t: Task, tasks: Task[]) =>
  t.deps.flatMap((d) => tasks.find((x) => x.id === d.depends_on_id && x.status !== 'done') ?? [])

export function useTaskActions() {
  const qc = useQueryClient()
  const nav = useNavigate()
  const tasks = useTasks().data ?? []
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const patch = (t: Task, data: Record<string, unknown>, done?: string) =>
    run(async () => {
      try { await rpc('save_task', { p_id: t.id, p_version: t.version, p_data: data }) }
      finally { await refreshTask(qc, t.id) }
    }, done)
  return {
    busy, patch,
    async setStatus(t: Task, status: TaskStatus) {
      const waiting = blockersOf(t, tasks)
      if (waiting.length && t.status === 'todo' && !(await confirm({
        title: '前提タスクが完了していません', ok: `「${TASK_STATUS[status]}」にする`,
        body: <><p className="mb-2">次のタスクが完了してから始める予定になっています。</p>
          <ul className="list-disc space-y-1 pl-5">{waiting.map((w) => <li key={w.id}>{w.title}（{TASK_STATUS[w.status]}）</li>)}</ul></>,
      }))) return
      await patch(t, { status }, `「${TASK_STATUS[status]}」に変更しました。`)
    },
    async remove(t: Task, after?: () => void) {
      const next = tasks.filter((x) => x.deps.some((d) => d.depends_on_id === t.id))
      if (!(await confirm({
        title: 'タスクを削除しますか？', ok: '削除', danger: true,
        body: <><p>「{t.title}」を削除します。代表者がゴミ箱から復元できます。</p>
          {next.length > 0 && <p className="mt-2">後続の{next.length}件（{next.map((n) => n.title).join('、')}）は、このタスクを待たずに始められるようになります。</p>}</>,
      }))) return
      if (await run(() => rpc('delete_task', { p_id: t.id }), 'タスクを削除しました。')) {
        after?.()
        await refreshTask(qc, t.id)
      }
    },
    duplicate: (t: Task) => run(async () => {
      const id = await rpc<string>('duplicate_task', { p_id: t.id })
      await refreshTask(qc, id)
      void nav(`/tasks/${id}`)
    }, 'タスクを複製しました。'),
  }
}

export function DueDate({ task }: { task: Task }) {
  if (!task.due_date) return <span className="text-xs text-sub">期限なし</span>
  const late = isOverdue(task)
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs whitespace-nowrap tabular-nums', late ? 'font-bold text-danger' : 'text-sub')}>
      {late && <AlertTriangle size={13} />}{fmtShort(task.due_date)}{late && ' 期限超過'}
    </span>
  )
}

/** ダッシュボードなどで使う短い一覧 */
export function TaskRows({ tasks, showProject, markSoon, empty }: { tasks: Task[]; showProject?: boolean; markSoon?: boolean; empty: string }) {
  const { projectName, person, fieldName } = useDirectory()
  if (!tasks.length) return <Empty>{empty}</Empty>
  return (
    <ul className="space-y-1.5 p-2">
      {tasks.map((t) => (
        <li key={t.id} data-priority={t.priority} data-soon={markSoon && isSoon(t) ? '' : undefined} className={cx('rounded-md border', taskTone(t), markSoon && isSoon(t) && 'border-(--red)! ring-1 ring-(--red)')}>
          <Link to={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 [&:hover_[data-title]]:underline">
            <span className="min-w-0 flex-1 basis-52">
              <span data-title className="block truncate font-medium">{t.title}</span>
              <span className="block truncate text-xs text-sub">
                {markSoon && isSoon(t) && <span className="sr-only">期限が近い </span>}
                {[showProject && projectName(t.project_id), fieldName(t.field_id), t.assignees.map((a) => person(a.profile_id)).join('、') || '担当者なし'].filter(Boolean).join(' / ')}
              </span>
            </span>
            <DueDate task={t} />
            <PriorityTag priority={t.priority} />
            <TaskStatusTag status={t.status} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function TaskForm({ task, description = '', defaults, onClose, onSaved }: {
  task?: Task; description?: string; defaults?: Partial<Pick<Task, 'project_id' | 'field_id' | 'status' | 'due_date'>>
  onClose: () => void; onSaved?: (id: string) => void
}) {
  const qc = useQueryClient()
  const { projects, membersOf, fields } = useDirectory()
  const tasks = useTasks().data ?? []
  const [run, busy] = useAction()
  const [f, setF] = useState({
    project_id: task?.project_id ?? defaults?.project_id ?? (projects.length === 1 ? projects[0].id : ''),
    field_id: task?.field_id ?? defaults?.field_id ?? '', title: task?.title ?? '', description,
    status: task?.status ?? defaults?.status ?? 'todo', priority: task?.priority ?? 'normal',
    start_date: task?.start_date ?? '', due_date: task?.due_date ?? defaults?.due_date ?? '',
    assignee_ids: task?.assignees.map((a) => a.profile_id) ?? [],
    depends_on_ids: task?.deps.map((d) => d.depends_on_id).filter((id) => tasks.some((t) => t.id === id)) ?? [],
    survey_ids: task?.surveys.map((s) => s.survey_id) ?? [],
  })
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const surveys = useSurveys(f.project_id).data
  const others = tasks.filter((t) => t.project_id === f.project_id && t.id !== task?.id)
  const waiting = others.filter((t) => f.depends_on_ids.includes(t.id) && t.status !== 'done')
  const save = async () => {
    let id = task?.id ?? ''
    const ok = await run(async () => {
      if (!f.project_id) throw new AppError('プロジェクトを選択してください。')
      // 削除されたアンケートは送らない。一覧をまだ読めていないときは、紐づけを変えない
      const { project_id, survey_ids, ...values } = f
      const rest = surveys ? { ...values, survey_ids: survey_ids.filter((id) => surveys.some((s) => s.id === id)) } : values
      const r = await rpc<{ id: string }>('save_task', { p_id: task?.id ?? null, p_version: task?.version ?? null, p_data: task ? rest : { ...rest, project_id } })
      id = r.id
      await refreshTask(qc, id)
    }, task ? 'タスクを保存しました。' : 'タスクを作成しました。')
    if (ok) { onSaved?.(id); onClose() }
    else if (task) await refreshTask(qc, task.id)
  }
  return (
    <Modal wide title={task ? 'タスクを編集' : 'タスクを作成'} onClose={onClose} onSubmit={() => void save()}
      footer={<><Button onClick={onClose}>キャンセル</Button><Button type="submit" variant="primary" busy={busy}>{task ? '保存' : '作成'}</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="タスク名" required className="md:col-span-2"><input className="input" required maxLength={200} autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="所属プロジェクト" required hint={task && '変更する場合は、別のプロジェクトで作り直してください。'}>
          <Select value={f.project_id} disabled={Boolean(task)} empty="選択してください" options={projects} onChange={(v) => set({ project_id: v, assignee_ids: [], depends_on_ids: [], survey_ids: [] })} />
        </Field>
        <Field label="担当分野" required><Select value={f.field_id} empty="選択してください" options={fields} onChange={(v) => set({ field_id: v })} /></Field>
        <Field label="ステータス"><Select value={f.status} options={TASK_STATUS} onChange={(v) => set({ status: v })} /></Field>
        <Field label="優先度"><Select value={f.priority} options={PRIORITY} onChange={(v) => set({ priority: v })} /></Field>
        <Field label="開始日"><input type="date" className="input" value={f.start_date} max={f.due_date || undefined} onChange={(e) => set({ start_date: e.target.value })} /></Field>
        <Field label="締め切り"><input type="date" className="input" value={f.due_date} min={f.start_date || undefined} onChange={(e) => set({ due_date: e.target.value })} /></Field>
        <Field label="詳細説明" className="md:col-span-2"><textarea className="input min-h-28" maxLength={20000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        <div>
          <div className="mb-1 text-xs font-medium text-sub">担当メンバー（複数選択可）</div>
          <CheckList label="担当メンバー" options={f.project_id ? membersOf(f.project_id) : []} value={f.assignee_ids} onChange={(v) => set({ assignee_ids: v })}
            empty={f.project_id ? '参加メンバーがいません' : '先にプロジェクトを選択してください'} />
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-sub">前提タスク（先に完了が必要なタスク）</div>
          <CheckList label="前提タスク" options={others.map((t) => ({ id: t.id, name: t.title, note: TASK_STATUS[t.status] }))} value={f.depends_on_ids} onChange={(v) => set({ depends_on_ids: v })}
            empty={f.project_id ? 'ほかのタスクがありません' : '先にプロジェクトを選択してください'} />
        </div>
        <div className="md:col-span-2">
          <div className="mb-1 text-xs font-medium text-sub">アンケート（複数選択可）</div>
          <CheckList label="アンケート" options={(surveys ?? []).map((s) => ({ id: s.id, name: s.title, note: `${s.questions.length}問` }))} value={f.survey_ids} onChange={(v) => set({ survey_ids: v })}
            empty={f.project_id ? 'このプロジェクトのアンケートはまだありません' : '先にプロジェクトを選択してください'} />
        </div>
        {waiting.length > 0 && f.status !== 'todo' && (
          <div className="md:col-span-2"><Notice>前提タスク（{waiting.map((w) => w.title).join('、')}）が完了していません。</Notice></div>
        )}
      </div>
    </Modal>
  )
}

const DUE = { overdue: '期限超過', today: '今日まで', week: '7日以内', none: '期限なし' }
type View = 'list' | 'table' | 'kanban'
const VIEW_KEY = 'studio-task-view'

/** 検索・絞り込みと3つの表示形式。条件は URL に残るため、戻っても同じ表示になる。 */
export function TaskBoard({ projectId }: { projectId?: string }) {
  const q = useTasks()
  const dir = useDirectory()
  const { params, get, set: setAll } = useParamState()
  const set = (k: string, v: string) => setAll({ [k]: v })
  const [creating, setCreating] = useState<Partial<Task> | null>(null)
  const saved = localStorage.getItem(VIEW_KEY) as View | null
  const view = (get('view') || saved || 'list') as View
  const text = get('q').trim().toLowerCase()

  const tasks = useMemo(() => {
    const now = today()
    return (q.data ?? []).filter((t) => {
      if (t.project_id !== (projectId ?? (params.get('project') || t.project_id))) return false
      if (t.field_id !== (params.get('field') || t.field_id)) return false
      if (params.get('status') === 'open' ? t.status === 'done' : params.get('status') && t.status !== params.get('status')) return false
      if (params.get('priority') && t.priority !== params.get('priority')) return false
      const who = params.get('who')
      if (who === 'none' ? t.assignees.length : who && !t.assignees.some((a) => a.profile_id === who)) return false
      const due = params.get('due')
      if (due === 'none' && t.due_date) return false
      if (due === 'overdue' && !isOverdue(t)) return false
      if (due === 'today' && !(t.due_date && t.due_date <= now && t.status !== 'done')) return false
      if (due === 'week' && !(t.due_date && t.due_date >= now && t.due_date <= addDays(now, 7) && t.status !== 'done')) return false
      return !text || t.title.toLowerCase().includes(text) || t.assignees.some((a) => dir.person(a.profile_id).toLowerCase().includes(text))
    }).sort((a, b) =>
      Number(a.status === 'done') - Number(b.status === 'done') || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
      || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.created_at.localeCompare(b.created_at))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, params, projectId, text, dir.profiles])

  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const people = projectId ? dir.membersOf(projectId) : dir.active
  const filtering = ['q', 'project', 'field', 'status', 'priority', 'who', 'due'].some(get)
  const create = () => setCreating({ project_id: projectId ?? get('project'), field_id: get('field') })
  const w = 'md:w-auto md:max-w-44'
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox className="w-full md:w-60" label="タスク名・担当者で検索" value={get('q')} onChange={(v) => set('q', v)} />
        <div className="grid w-full grid-cols-2 gap-2 md:contents">
          {!projectId && <Select className={w} label="プロジェクト" empty="全プロジェクト" options={dir.projects} value={get('project')} onChange={(v) => set('project', v)} />}
          <Select className={w} label="分野" empty="全分野" options={dir.fields} value={get('field')} onChange={(v) => set('field', v)} />
          <Select className={w} label="ステータス" empty="全ステータス" options={{ open: '未完了すべて', ...TASK_STATUS }} value={get('status')} onChange={(v) => set('status', v)} />
          <Select className={w} label="優先度" empty="全優先度" options={PRIORITY} value={get('priority')} onChange={(v) => set('priority', v)} />
          <Select className={w} label="担当者" empty="全担当者" options={[...people, { id: 'none', name: '担当者なし' }]} value={get('who')} onChange={(v) => set('who', v)} />
          <Select className={w} label="期限" empty="全期限" options={DUE} value={get('due')} onChange={(v) => set('due', v)} />
        </div>
        {filtering && <Button small variant="ghost" icon={X} onClick={() => setAll({ q: '', project: '', field: '', status: '', priority: '', who: '', due: '' })}>条件を解除</Button>}
        <div className="flex w-full items-center justify-between gap-2 md:ml-auto md:w-auto">
          <Tabs label="表示形式" value={view} items={{ list: 'リスト', table: 'テーブル', kanban: 'カンバン' }} onChange={(v) => { localStorage.setItem(VIEW_KEY, v); set('view', v) }} />
          <Button variant="primary" icon={Plus} onClick={create}>タスクを作成</Button>
        </div>
      </div>
      <p className="mb-2 text-xs text-sub" aria-live="polite">{tasks.length}件</p>
      {view === 'kanban' ? <Kanban tasks={tasks} showProject={!projectId} onCreate={(status) => setCreating({ project_id: projectId ?? get('project'), field_id: get('field'), status })} />
        : !tasks.length ? <div className="panel"><Empty action={!filtering && <Button icon={Plus} onClick={create}>最初のタスクを作成</Button>}>{filtering ? '条件に合うタスクはありません。' : 'タスクはまだありません。'}</Empty></div>
          : view === 'table' ? <Table tasks={tasks} showProject={!projectId} />
            : <div className="panel overflow-hidden"><TaskRows tasks={tasks} showProject={!projectId} empty="" /></div>}
      {creating && <TaskForm defaults={creating} onClose={() => setCreating(null)} />}
    </>
  )
}

function StatusSelect({ task }: { task: Task }) {
  const { canEditTask } = useDirectory()
  const act = useTaskActions()
  if (!canEditTask(task)) return <TaskStatusTag status={task.status} />
  return (
    <select aria-label={`${task.title}のステータス`} disabled={act.busy} value={task.status} onChange={(e) => void act.setStatus(task, e.target.value as TaskStatus)}
      className="min-h-8 rounded-md border border-line bg-surface px-1.5 text-xs">
      {Object.entries(TASK_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  )
}

function Table({ tasks, showProject }: { tasks: Task[]; showProject: boolean }) {
  const { projectName, person, fieldName } = useDirectory()
  const all = useTasks().data ?? []
  const th = 'px-3 py-2 text-left text-xs font-medium whitespace-nowrap text-sub'
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full min-w-[880px]">
        <thead className="border-b border-line bg-muted"><tr>
          <th className={th}>タスク名</th>{showProject && <th className={th}>プロジェクト</th>}<th className={th}>分野</th><th className={th}>担当者</th>
          <th className={th}>優先度</th><th className={th}>ステータス</th><th className={th}>開始日</th><th className={th}>締め切り</th>
        </tr></thead>
        <tbody className="divide-y divide-line">
          {tasks.map((t) => (
            <tr key={t.id} className={taskTone(t)}>
              <td className="max-w-80 px-3 py-2"><Link to={`/tasks/${t.id}`} className="font-medium hover:underline">{t.title}</Link><Waiting task={t} all={all} /></td>
              {showProject && <td className="max-w-48 truncate px-3 py-2 text-xs">{projectName(t.project_id)}</td>}
              <td className="px-3 py-2 text-xs whitespace-nowrap">{fieldName(t.field_id)}</td>
              <td className="px-3 py-2 text-xs">{t.assignees.map((a) => person(a.profile_id)).join('、') || <span className="text-sub">なし</span>}</td>
              <td className="px-3 py-2"><PriorityTag priority={t.priority} /></td>
              <td className="px-3 py-2"><StatusSelect task={t} /></td>
              <td className="px-3 py-2 text-xs whitespace-nowrap text-sub tabular-nums">{t.start_date ? fmtShort(t.start_date) : '未設定'}</td>
              <td className="px-3 py-2"><DueDate task={t} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const Waiting = ({ task, all }: { task: Task; all: Task[] }) => {
  const n = task.status === 'done' ? 0 : blockersOf(task, all).length
  return n ? <span className="mt-0.5 flex items-center gap-1 text-xs text-warn"><AlertTriangle size={13} />前提タスク{n}件が未完了</span> : null
}

function Kanban({ tasks, showProject, onCreate }: { tasks: Task[]; showProject: boolean; onCreate: (s: TaskStatus) => void }) {
  const { projectName, person, canEditTask, fieldName } = useDirectory()
  const all = useTasks().data ?? []
  const act = useTaskActions()
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<TaskStatus | null>(null)
  const drop = (s: TaskStatus) => {
    const t = tasks.find((x) => x.id === drag)
    setDrag(null)
    setOver(null)
    if (t && t.status !== s) void act.setStatus(t, s)
  }
  return (
    <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
      {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => {
        const list = tasks.filter((t) => t.status === s)
        return (
          <section key={s} aria-label={TASK_STATUS[s]}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}
            onDrop={(e) => { e.preventDefault(); drop(s) }}
            className={cx('w-[80vw] max-w-80 shrink-0 snap-start rounded-lg border bg-hover/70 p-2 md:w-auto md:max-w-none md:min-w-52 md:flex-1', over === s ? 'border-accent-ink' : 'border-line')}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="flex items-center gap-2"><TaskStatusTag status={s} /><span className="text-xs text-sub tabular-nums">{list.length}</span></h3>
              <button type="button" aria-label={`${TASK_STATUS[s]}にタスクを作成`} className="rounded-sm p-1 text-sub hover:bg-hover" onClick={() => onCreate(s)}><Plus size={16} /></button>
            </div>
            <ul className="min-h-16 space-y-2">
              {list.map((t) => {
                const can = canEditTask(t)
                return (
                  <li key={t.id} draggable={can} data-task={t.id}
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; setDrag(t.id) }} onDragEnd={() => { setDrag(null); setOver(null) }}
                    className={cx('rounded-lg border p-3', taskTone(t), can && 'md:cursor-grab', drag === t.id && 'opacity-50')}>
                    <div className="flex items-start gap-1">
                      <Link to={`/tasks/${t.id}`} draggable={false} className="min-w-0 flex-1 font-medium break-words hover:underline">{t.title}</Link>
                      {can && <GripVertical size={15} className="mt-1 hidden shrink-0 text-sub md:block" aria-hidden />}
                    </div>
                    <div className="mt-1 truncate text-xs text-sub">{[showProject && projectName(t.project_id), fieldName(t.field_id)].filter(Boolean).join(' / ')}</div>
                    <Waiting task={t} all={all} />
                    <div className="mt-2 flex flex-wrap items-center gap-2"><PriorityTag priority={t.priority} /><DueDate task={t} /></div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-sub">{t.assignees.map((a) => person(a.profile_id)).join('、') || '担当者なし'}</span>
                      {can && <span className="md:hidden"><StatusSelect task={t} /></span>}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/** ガントチャート。棒は開始日から締め切りまで、線は前提から後続へのつながりを示す。 */
export function Gantt({ tasks }: { tasks: Task[] }) {
  const dated = tasks.filter((t) => t.start_date || t.due_date)
    .map((t) => ({ t, from: t.start_date ?? t.due_date!, to: t.due_date ?? t.start_date! }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  const undated = tasks.length - dated.length
  const [scale, setScale] = useState<'day' | 'week'>('day')
  if (!dated.length) return <Empty>開始日か締め切りを設定したタスクがあると、ここに工程表が表示されます。</Empty>
  const now = today()
  const from = addDays([...dated.map((d) => d.from), now].sort()[0], -3)
  const last = addDays([...dated.map((d) => d.to), now].sort().at(-1)!, 7)
  const days = Math.min(Math.round((Date.parse(last) - Date.parse(from)) / 86400e3) + 1, 730)
  const w = scale === 'day' ? 26 : 8
  const H = 34
  const TOP = 40
  const x = (d: string) => Math.round((Date.parse(d) - Date.parse(from)) / 86400e3) * w
  const index = new Map(dated.map((d, i) => [d.t.id, i]))
  const width = days * w
  const height = TOP + dated.length * H
  const list = Array.from({ length: days }, (_, i) => addDays(from, i))
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs text-sub">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm bg-accent-ink" />未完了</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm bg-accent-line" />完了</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm border border-danger bg-surface" />期限超過</span>
          <span className="flex items-center gap-1.5"><AlertTriangle size={13} className="text-warn" />前提が未完了</span>
        </div>
        <Tabs label="工程表の縮尺" value={scale} items={{ day: '日', week: '週' }} onChange={setScale} />
      </div>
      <div className="flex">
        <ul className="w-36 shrink-0 border-r border-line md:w-60" style={{ paddingTop: TOP }}>
          {dated.map(({ t }) => (
            <li key={t.id} style={{ height: H }} className="flex items-center gap-1.5 border-t border-line px-3">
              {t.status !== 'done' && blockersOf(t, tasks).length > 0 && <AlertTriangle size={13} className="shrink-0 text-warn" aria-label="前提が未完了" />}
              <Link to={`/tasks/${t.id}`} className="truncate text-xs hover:underline" title={t.title}>{t.title}</Link>
            </li>
          ))}
        </ul>
        <div className="min-w-0 flex-1 overflow-x-auto" ref={(el) => { if (el && !el.dataset.ready) { el.dataset.ready = '1'; el.scrollLeft = Math.max(0, x(now) - 120) } }}>
          <svg width={width} height={height} role="img" aria-label="タスクの工程表" className="block">
            <defs><marker id="tip" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 6 3 0 6z" className="fill-sub" /></marker></defs>
            {list.map((d, i) => {
              const day = new Date(d).getUTCDay()
              const show = scale === 'day' || day === 1
              return (
                <g key={d}>
                  {(day === 0 || day === 6) && <rect x={i * w} y={TOP} width={w} height={height - TOP} className="fill-muted" />}
                  {show && <text x={i * w + (scale === 'day' ? w / 2 : 2)} y={32} textAnchor={scale === 'day' ? 'middle' : 'start'} className="fill-sub text-[10px]">{Number(d.slice(8))}</text>}
                  {(d.endsWith('-01') || i === 0) && <><text x={i * w + 3} y={15} className="fill-ink text-[11px] font-bold">{Number(d.slice(0, 4))}年{Number(d.slice(5, 7))}月</text>{i > 0 && <line x1={i * w} x2={i * w} y1={0} y2={height} className="stroke-line" />}</>}
                </g>
              )
            })}
            {dated.map(({ t }, i) => <line key={t.id} x1={0} x2={width} y1={TOP + i * H} y2={TOP + i * H} className="stroke-line" />)}
            <line x1={x(now) + w / 2} x2={x(now) + w / 2} y1={TOP - 4} y2={height} className="stroke-danger" strokeDasharray="3 3" />
            {dated.map(({ t, from: a, to: b }, i) => (
              <Link key={t.id} to={`/tasks/${t.id}`}>
                <title>{`${t.title} ${fmtShort(a)}〜${fmtShort(b)} ${TASK_STATUS[t.status]}`}</title>
                <rect x={x(a) + 2} y={TOP + i * H + 9} width={x(b) - x(a) + w - 4} height={16} rx={2}
                  className={t.status === 'done' ? 'fill-accent-line' : isOverdue(t) ? 'fill-surface stroke-danger' : 'fill-accent-ink'} />
              </Link>
            ))}
            {dated.flatMap(({ t, from: a }, i) => t.deps.flatMap((d) => {
              const j = index.get(d.depends_on_id)
              if (j === undefined) return []
              const x1 = x(dated[j].to) + w - 2, y1 = TOP + j * H + 17, x2 = x(a) + 1, y2 = TOP + i * H + 17
              const mid = y1 + (y2 > y1 ? H / 2 : -H / 2)
              const path = x2 - x1 > 12 ? `M${x1} ${y1}H${x1 + 6}V${y2}H${x2}` : `M${x1} ${y1}h5V${mid}H${x2 - 8}V${y2}H${x2}`
              return [<path key={t.id + d.depends_on_id} d={path} fill="none" className="stroke-sub" strokeWidth={1.2} markerEnd="url(#tip)" />]
            }))}
          </svg>
        </div>
      </div>
      {undated > 0 && <p className="flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs text-sub"><CalendarClock size={14} />日付が未設定のタスクが{undated}件あります。</p>}
    </div>
  )
}
