import { AlertTriangle, CheckCircle2, Copy, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { blockersOf, DueDate, isOverdue, TaskBoard, TaskForm, useTaskActions } from '../components/tasks'
import { LinkText } from '../components/text'
import { Button, Empty, Field, LoadError, Loading, Notice, PageHeader, Panel, PriorityTag, Select, TaskStatusTag } from '../components/ui'
import { useSurveys, useTaskDescription, useTasks } from '../lib/data'
import { fmtDateTime } from '../lib/date'
import { PRIORITY, TASK_STATUS } from '../lib/labels'
import type { Task } from '../lib/types'
import { SurveyTable } from './Surveys'

export const Tasks = () => <><PageHeader title="タスク" sub="閲覧できるすべてのプロジェクトのタスク" /><TaskBoard /></>

function Related({ list, empty }: { list: Task[]; empty: string }) {
  if (!list.length) return <p className="text-sm text-sub">{empty}</p>
  return (
    <ul className="divide-y divide-line rounded-md border border-line">
      {list.map((t) => <li key={t.id}><Link to={`/tasks/${t.id}`} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 hover:bg-muted"><span className="min-w-0 break-words">{t.title}</span><span className="flex gap-4"><DueDate task={t} /><TaskStatusTag status={t.status} /></span></Link></li>)}
    </ul>
  )
}

export function TaskPage() {
  const { taskId } = useParams()
  const q = useTasks()
  const dir = useDirectory()
  const act = useTaskActions()
  const nav = useNavigate()
  const description = useTaskDescription(taskId!)
  const [editing, setEditing] = useState(false)
  const surveys = useSurveys(q.data?.find((x) => x.id === taskId)?.project_id ?? '').data ?? []
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const t = q.data.find((x) => x.id === taskId)
  if (!t) return <div className="panel"><Empty action={<Link className="link" to="/tasks">タスク一覧へ</Link>}>タスクが見つかりません。削除されたか、閲覧する権限がありません。</Empty></div>
  const before = t.deps.flatMap((d) => q.data.find((x) => x.id === d.depends_on_id) ?? [])
  const after = q.data.filter((x) => x.deps.some((d) => d.depends_on_id === t.id))
  const waiting = blockersOf(t, q.data)
  const can = dir.canEditTask(t) && !act.busy
  const back = `/projects/${t.project_id}/todo`
  return (
    <>
      <PageHeader title={t.title} sub={<><Link className="link" to={`/projects/${t.project_id}`}>{dir.projectName(t.project_id)}</Link> / <Link className="link" to={`${back}?field=${t.field_id}`}>{dir.fieldName(t.field_id)}</Link></>}>
        {dir.canDeleteTask(t) && <Button variant="danger" icon={Trash2} onClick={() => void act.remove(t, () => void nav(back))}>削除</Button>}
        <Button icon={Copy} busy={act.busy} onClick={() => void act.duplicate(t)}>複製</Button>
        {dir.canEditTask(t) && <Button variant="primary" icon={Pencil} disabled={description.isPending} onClick={() => setEditing(true)}>編集</Button>}
      </PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-5 max-lg:order-2">
          {waiting.length > 0 && t.status !== 'done' && <Notice><p className="font-medium">前提タスクが{waiting.length}件、完了していません。</p><p className="text-xs">{waiting.map((w) => `${w.title}（${TASK_STATUS[w.status]}）`).join('、')}</p></Notice>}
          <Panel title="詳細説明">{description.isPending ? <span className="text-sub">読み込み中</span> : <p className="break-words whitespace-pre-wrap">{description.data ? <LinkText>{description.data}</LinkText> : <span className="text-sub">詳細説明はありません。</span>}</p>}</Panel>
          <Panel title="依存関係" action={<Link className="link text-xs" to={`/projects/${t.project_id}/dependencies`}>工程表を見る</Link>}>
            <p className="mb-4 flex items-center gap-2 font-medium">
              {t.status === 'done' ? <><CheckCircle2 size={17} className="text-ok" />このタスクは完了しています</> : waiting.length ? <><AlertTriangle size={17} className="text-warn" />前提タスクの完了を待っています</> : <><CheckCircle2 size={17} className="text-ok" />作業を開始できます</>}
            </p>
            <h3 className="mb-1.5 text-xs font-medium text-sub">前提となるタスク</h3><Related list={before} empty="前提タスクはありません。" />
            <h3 className="mt-4 mb-1.5 text-xs font-medium text-sub">後続のタスク</h3><Related list={after} empty="後続のタスクはありません。" />
          </Panel>
          <Panel title="アンケート" flush><SurveyTable rows={surveys.filter((s) => t.surveys.some((x) => x.survey_id === s.id))} empty="紐づけたアンケートはありません。編集画面で選べます。" /></Panel>
          <Panel title="変更履歴" flush><ActivityList filter={{ entity: t.id }} size={20} /></Panel>
        </div>
        <Panel>
          <div className="space-y-4">
            <Field label="ステータス"><Select value={t.status} disabled={!can} options={TASK_STATUS} onChange={(v) => void act.setStatus(t, v)} /></Field>
            <Field label="優先度"><Select value={t.priority} disabled={!can} options={PRIORITY} onChange={(v) => void act.patch(t, { priority: v }, '優先度を変更しました。')} /></Field>
            <dl className="grid grid-cols-[5.5rem_1fr] gap-y-2 text-sm">
              <dt className="text-sub">担当者</dt><dd>{t.assignees.map((a) => <Link key={a.profile_id} className="link mr-2" to={`/members/${a.profile_id}`}>{dir.person(a.profile_id)}</Link>)}{!t.assignees.length && '未設定'}</dd>
              <dt className="text-sub">開始日</dt><dd className="tabular-nums">{t.start_date?.replaceAll('-', '/') ?? '未設定'}</dd>
              <dt className="text-sub">締め切り</dt><dd className="tabular-nums">{t.due_date?.replaceAll('-', '/') ?? '未設定'}{isOverdue(t) && <span className="ml-1.5 text-xs font-bold text-danger">期限超過</span>}</dd>
              <dt className="text-sub">優先度</dt><dd><PriorityTag priority={t.priority} /></dd>
              <dt className="text-sub">作成者</dt><dd>{dir.person(t.created_by)}</dd>
              <dt className="text-sub">作成日時</dt><dd className="tabular-nums">{fmtDateTime(t.created_at)}</dd>
              <dt className="text-sub">最終更新</dt><dd className="tabular-nums">{fmtDateTime(t.updated_at)}</dd>
            </dl>
            {!dir.canEditTask(t) && <p className="text-xs text-sub">このタスクを変更できるのは、担当者・作成者・プロジェクト責任者・代表者です。</p>}
          </div>
        </Panel>
      </div>
      {editing && <TaskForm task={t} description={description.data} onClose={() => setEditing(false)} />}
    </>
  )
}
