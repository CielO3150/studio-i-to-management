import { Link } from 'react-router'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { isOverdue, TaskRows } from '../components/tasks'
import { cx, Empty, LoadError, Loading, PageHeader, Panel, Progress, ProjectStatusTag, projectTone, ProposalStatusTag } from '../components/ui'
import { useProjects, useProposals, useTasks } from '../lib/data'
import { addDays, fmtAgo, fmtDate, today } from '../lib/date'
import { fieldIcon } from '../lib/fieldIcons'
import type { Task } from '../lib/types'

export function FieldProgress({ tasks, to }: { tasks: Task[]; to?: (field: string) => string }) {
  const { fields } = useDirectory()
  return (
    <ul className="space-y-3">
      {fields.map((f) => {
        const list = tasks.filter((t) => t.field_id === f.id)
        const done = list.filter((t) => t.status === 'done').length
        const Icon = fieldIcon(f.icon)
        const name = <>{Icon && <Icon size={15} className="mr-1.5 inline-block align-[-2px] text-sub" aria-hidden />}{f.name}</>
        return (
          <li key={f.id}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              {to ? <Link to={to(f.id)} className="font-medium hover:underline">{name}</Link> : <span className="font-medium">{name}</span>}
              <span className="text-xs text-sub tabular-nums">{list.length ? `${done} / ${list.length}件完了` : 'タスクなし'}</span>
            </div>
            <Progress done={done} total={list.length} label={`${f.name}の進捗`} />
          </li>
        )
      })}
    </ul>
  )
}

export function Home() {
  const { me, projects, active, person, projectName } = useDirectory()
  const pq = useProjects()
  const tq = useTasks()
  const props = useProposals().data ?? []
  if (tq.isPending || pq.isPending) return <Loading />
  if (tq.error || pq.error) return <LoadError error={tq.error ?? pq.error} retry={() => { void tq.refetch(); void pq.refetch() }} />
  const tasks = tq.data
  const count = (f: (t: Task) => boolean) => tasks.filter(f).length
  const late = count(isOverdue)
  const stats: [string, number, string, boolean?][] = [
    ['登録プロジェクト', projects.length, '/projects'], ['登録メンバー', active.length, '/members'], ['タスク総数', tasks.length, '/tasks'],
    ['未着手', count((t) => t.status === 'todo'), '/tasks?status=todo'], ['実行中', count((t) => t.status === 'in_progress'), '/tasks?status=in_progress'],
    ['確認待ち', count((t) => t.status === 'review'), '/tasks?status=review'], ['完了', count((t) => t.status === 'done'), '/tasks?status=done'],
    ['期限超過', late, '/tasks?due=overdue', late > 0],
  ]
  const byDue = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
  const mine = tasks.filter((t) => t.status !== 'done' && t.assignees.some((a) => a.profile_id === me.id)).sort(byDue)
  const soon = tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date <= addDays(today(), 7)).sort(byDue)
  const added = [...tasks].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const finished = tasks.filter((t) => t.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!))
  const recent = [...props].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5)
  const more = (to: string) => <Link to={to} className="link text-xs">すべて見る</Link>
  return (
    <>
      <PageHeader title="ホーム" sub={me.admin ? 'スタジオ全体の状況' : '参加しているプロジェクトの状況'} />
      <dl className="panel mb-5 grid grid-cols-2 overflow-hidden sm:grid-cols-4 xl:grid-cols-8">
        {stats.map(([label, n, to, alert]) => (
          <Link key={label} to={to} className="-mr-px -mb-px border-r border-b border-line px-4 py-3 hover:bg-muted">
            <dt className="text-xs text-sub">{label}</dt>
            <dd className={cx('text-2xl leading-8 font-bold tabular-nums', alert && 'text-danger')}>{n}</dd>
          </Link>
        ))}
      </dl>
      <div className="grid items-start gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <Panel title="自分の担当タスク" action={more(`/tasks?who=${me.id}&status=open`)} flush><TaskRows tasks={mine.slice(0, 6)} showProject empty="担当している未完了のタスクはありません。" /></Panel>
          <Panel title="締め切りが近いタスク" action={more('/tasks?due=week')} flush><TaskRows tasks={soon.slice(0, 6)} showProject empty="7日以内に締め切りを迎えるタスクはありません。" /></Panel>
          <Panel title="プロジェクトの進捗" action={more('/projects')} flush>
            {!projects.length ? <Empty>{me.admin ? 'プロジェクトを作成すると、進捗がここに表示されます。' : '参加しているプロジェクトはありません。'}</Empty> : (
              <ul className="space-y-1.5 p-2">
                {projects.map((p) => {
                  const list = tasks.filter((t) => t.project_id === p.id)
                  return (
                    <li key={p.id} className={cx('rounded-md border', projectTone(p.status))}><Link to={`/projects/${p.id}`} className="grid items-center gap-x-4 gap-y-1 px-3 py-2.5 [&:hover_[data-title]]:underline md:grid-cols-[1fr_14rem]">
                      <span className="min-w-0"><span className="flex flex-wrap items-center gap-2"><span data-title className="font-medium break-words">{p.name}</span><ProjectStatusTag status={p.status} /></span>
                        <span className="text-xs text-sub">リリース予定 {fmtDate(p.release_date)}</span></span>
                      <Progress done={list.filter((t) => t.status === 'done').length} total={list.length} label={`${p.name}の進捗`} />
                    </Link></li>
                  )
                })}
              </ul>
            )}
          </Panel>
          <div className="grid items-start gap-5 md:grid-cols-2">
            <Panel title="最近追加されたタスク" flush><TaskRows tasks={added.slice(0, 5)} showProject empty="タスクはまだありません。" /></Panel>
            <Panel title="最近完了したタスク" flush><TaskRows tasks={finished.slice(0, 5)} showProject empty="完了したタスクはまだありません。" /></Panel>
          </div>
        </div>
        <div className="min-w-0 space-y-5">
          <Panel title="分野別の進捗"><FieldProgress tasks={tasks} to={(f) => `/tasks?field=${f}`} /></Panel>
          <Panel title="最近更新された企画書" action={more('/proposals')} flush>
            {!recent.length ? <Empty>企画書はまだありません。</Empty> : (
              <ul className="divide-y divide-line">{recent.map((p) => (
                <li key={p.id}><Link to={`/proposals/${p.id}`} className="block px-4 py-2.5 hover:bg-muted">
                  <span className="flex items-center justify-between gap-3"><span className="truncate font-medium">{p.title}</span><ProposalStatusTag status={p.status} /></span>
                  <span className="block truncate text-xs text-sub">{[projectName(p.project_id) || '新規企画', person(p.created_by), fmtAgo(p.updated_at)].join(' / ')}</span>
                </Link></li>
              ))}</ul>
            )}
          </Panel>
          <Panel title="最近の活動" action={more('/activity')} flush><ActivityList filter={{}} size={8} compact /></Panel>
        </div>
      </div>
    </>
  )
}
