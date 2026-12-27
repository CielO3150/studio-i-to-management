import { useQueryClient } from '@tanstack/react-query'
import { ImageIcon, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, Outlet, useNavigate, useParams } from 'react-router'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { CalendarView } from '../components/calendar'
import { LinkText } from '../components/text'
import { Gantt, isOverdue, TaskBoard, TaskForm, TaskRows } from '../components/tasks'
import { Avatar, Button, CheckList, cx, Empty, Field, LoadError, Loading, Modal, PageHeader, Panel, Progress, ProjectStatusTag, projectTone, Select, useAction, useFeedback } from '../components/ui'
import { useEvents, useFields, useImageUrl, useProfiles, useProjects, useProposals, useSpecs, useTasks } from '../lib/data'
import { addDays, dateOf, fmtDate, fmtDateTime, fmtShort, timeOf, today } from '../lib/date'
import { PROJECT_STATUS } from '../lib/labels'
import { shrinkImage } from '../lib/files'
import { AppError, rpc, supabase } from '../lib/supabase'
import type { Project, ProjectRole, ProjectStatus } from '../lib/types'
import { FieldProgress } from './Home'
import { ProposalTable } from './Proposals'
import { SpecTable } from './Specs'

function Cover({ project, className }: { project: Project; className?: string }) {
  const url = useImageUrl(project.image_path)
  return (
    <div className={cx('flex items-center justify-center overflow-hidden bg-accent-soft text-sub', className)}>
      {url ? <img src={url} alt={`${project.name}の画像`} className="size-full object-cover" /> : <ImageIcon size={28} strokeWidth={1.5} aria-label="画像なし" />}
    </div>
  )
}

export function Projects() {
  const { me, projects, person } = useDirectory()
  const q = useProjects()
  const tasks = useTasks().data ?? []
  const [creating, setCreating] = useState(false)
  const [status, setStatus] = useState<ProjectStatus | ''>('')
  const nav = useNavigate()
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const shown = projects.filter((p) => !status || p.status === status)
  return (
    <>
      <PageHeader title="プロジェクト" sub={`${projects.length}件のゲームタイトル`}>
        <Select className="w-44!" label="ステータスで絞り込む" empty="全ステータス" options={PROJECT_STATUS} value={status} onChange={setStatus} />
        {me.admin && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>プロジェクトを作成</Button>}
      </PageHeader>
      {!shown.length && <div className="panel"><Empty action={me.admin && !status && <Button icon={Plus} onClick={() => setCreating(true)}>最初のプロジェクトを作成</Button>}>
        {status ? 'このステータスのプロジェクトはありません。' : me.admin ? 'プロジェクトはまだありません。' : '参加しているプロジェクトはありません。代表者に参加登録を依頼してください。'}</Empty></div>}
      <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((p) => {
          const list = tasks.filter((t) => t.project_id === p.id)
          const leads = p.project_members.filter((m) => m.role === 'lead').map((m) => person(m.profile_id))
          return (
            <li key={p.id} className={cx('overflow-hidden rounded-lg border transition-colors hover:border-accent-ink', projectTone(p.status))}>
              <Link to={`/projects/${p.id}`} className="flex h-full flex-col">
                <Cover project={p} className="aspect-[16/7] border-b border-line" />
                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-3"><h2 className="min-w-0 text-base font-bold break-words">{p.name}</h2><ProjectStatusTag status={p.status} /></div>
                  <p className="mt-1 text-xs text-sub">{[p.genre, p.platforms.join('・')].filter(Boolean).join(' / ') || 'ジャンル未設定'}</p>
                  {p.summary && <p className="mt-2 line-clamp-2 text-sm">{p.summary}</p>}
                  <div className="mt-auto pt-4"><Progress done={list.filter((t) => t.status === 'done').length} total={list.length} /></div>
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                    <dt className="text-sub">責任者</dt><dd className="truncate">{leads.join('、') || '未設定'}</dd>
                    <dt className="text-sub">参加</dt><dd>{p.project_members.length}人</dd>
                    <dt className="text-sub">期間</dt><dd className="tabular-nums">{fmtDate(p.start_date)} 〜 {fmtDate(p.release_date)}</dd>
                    <dt className="text-sub">最終更新</dt><dd className="tabular-nums">{fmtDateTime([p.updated_at, ...list.map((t) => t.updated_at)].sort().at(-1)!)}</dd>
                  </dl>
                </div>
              </Link>
            </li>
          )
        })}
      </ul>
      {creating && <ProjectForm onClose={() => setCreating(false)} onSaved={(id) => void nav(`/projects/${id}`)} />}
    </>
  )
}

function ProjectForm({ project: p, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved?: (id: string) => void }) {
  const qc = useQueryClient()
  const profiles = useProfiles().data ?? []
  const { fieldName } = useFields()
  const [run, busy] = useAction()
  const [file, setFile] = useState<File | null>(null)
  const [dropImage, setDropImage] = useState(false)
  const [f, setF] = useState({
    name: p?.name ?? '', summary: p?.summary ?? '', genre: p?.genre ?? '', platforms: p?.platforms.join('、') ?? '', status: p?.status ?? 'planning',
    start_date: p?.start_date ?? '', release_date: p?.release_date ?? '',
    members: Object.fromEntries(p?.project_members.map((m) => [m.profile_id, m.role]) ?? []) as Record<string, ProjectRole>,
  })
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }))
  const people = profiles.filter((x) => x.status === 'active' || f.members[x.id]).map((x) => ({ id: x.id, name: x.name, note: x.member_fields.map((m) => fieldName(m.field_id)).join('・') }))
  const ids = Object.keys(f.members)
  const save = async () => {
    let id = p?.id ?? ''
    const ok = await run(async () => {
      if (file && !file.type.startsWith('image/')) throw new AppError('画像ファイルを選択してください。')
      const blob = file ? await shrinkImage(file).catch(() => { throw new AppError('この画像は読み込めません。PNG・JPEG・WebP を選択してください。') }) : null
      const data: Record<string, unknown> = {
        ...f, platforms: f.platforms.split(/[、,，]/), members: ids.map((m) => ({ id: m, role: f.members[m] })), ...(dropImage && !file ? { image_path: null } : {}),
      }
      const upload = async (pid: string) => {
        const path = `${pid}/${crypto.randomUUID()}.webp`
        const { error } = await supabase.storage.from('project-images').upload(path, blob!, { contentType: 'image/webp', cacheControl: '31536000' })
        if (error) throw new AppError('画像を保存できませんでした。プロジェクトの編集画面から、もう一度登録してください。')
        return path
      }
      if (p && blob) data.image_path = await upload(p.id)
      let r = await rpc<{ id: string; version: number }>('save_project', { p_id: p?.id ?? null, p_version: p?.version ?? null, p_data: data })
      id = r.id
      if (!p && blob) r = await rpc('save_project', { p_id: r.id, p_version: r.version, p_data: { image_path: await upload(r.id) } })
      if (p?.image_path && (blob || dropImage)) await supabase.storage.from('project-images').remove([p.image_path])
    }, p ? 'プロジェクトを保存しました。' : 'プロジェクトを作成しました。')
    await qc.invalidateQueries({ queryKey: ['projects'] })
    if (ok || (!p && id)) { onClose(); onSaved?.(id) }
  }
  return (
    <Modal wide title={p ? 'プロジェクトを編集' : 'プロジェクトを作成'} onClose={onClose} onSubmit={() => void save()}
      footer={<><Button onClick={onClose}>キャンセル</Button><Button type="submit" variant="primary" busy={busy}>{p ? '保存' : '作成'}</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="プロジェクト名（ゲームタイトル）" required className="md:col-span-2"><input className="input" required maxLength={100} autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="ゲーム概要" className="md:col-span-2"><textarea className="input min-h-24" maxLength={5000} value={f.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>
        <Field label="ジャンル"><input className="input" maxLength={100} value={f.genre} onChange={(e) => set({ genre: e.target.value })} /></Field>
        <Field label="対応プラットフォーム" hint="複数ある場合は「、」で区切ってください"><input className="input" value={f.platforms} onChange={(e) => set({ platforms: e.target.value })} /></Field>
        <Field label="ステータス"><Select value={f.status} options={PROJECT_STATUS} onChange={(v) => set({ status: v })} /></Field>
        <Field label="プロジェクト画像" hint={p?.image_path && !dropImage ? '選択すると、いまの画像と入れ替わります' : '自動で縮小して保存します'}>
          <input type="file" accept="image/png,image/jpeg,image/webp" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="開始日"><input type="date" className="input" max={f.release_date || undefined} value={f.start_date} onChange={(e) => set({ start_date: e.target.value })} /></Field>
        <Field label="リリース予定日"><input type="date" className="input" min={f.start_date || undefined} value={f.release_date} onChange={(e) => set({ release_date: e.target.value })} /></Field>
        {p?.image_path && <label className="flex items-center gap-2 md:col-span-2"><input type="checkbox" className="size-4 accent-(--accent)" checked={dropImage} onChange={(e) => setDropImage(e.target.checked)} />いまの画像を削除する</label>}
        <div>
          <div className="mb-1 text-xs font-medium text-sub">参加メンバー</div>
          <CheckList label="参加メンバー" options={people} value={ids} empty="メンバーがいません" onChange={(v) => set({ members: Object.fromEntries(v.map((id) => [id, f.members[id] ?? 'member'])) })} />
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-sub">プロジェクト責任者（参加メンバーから選択）</div>
          <CheckList label="プロジェクト責任者" options={people.filter((x) => f.members[x.id])} value={ids.filter((id) => f.members[id] === 'lead')} empty="先に参加メンバーを選択してください"
            onChange={(v) => set({ members: Object.fromEntries(ids.map((id) => [id, v.includes(id) ? 'lead' : 'member'])) })} />
        </div>
        {p && <p className="text-xs text-sub md:col-span-2">参加を外したメンバーは、このプロジェクトのタスク担当からも外れます。</p>}
      </div>
    </Modal>
  )
}

/** プロジェクト専用画面の共通部分。参加していないプロジェクトはここで止まる。 */
export function ProjectScope() {
  const { projectId } = useParams()
  const q = useProjects()
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  if (!q.data.some((p) => p.id === projectId)) return <div className="panel"><Empty action={<Link className="link" to="/projects">プロジェクト一覧へ</Link>}>プロジェクトが見つからないか、閲覧する権限がありません。</Empty></div>
  return <Outlet key={projectId} />
}
const useProject = () => {
  const { projectId } = useParams()
  return useDirectory().projectById.get(projectId!)!
}

export function ProjectHome() {
  const p = useProject()
  const { me, person, profileOf, canManage } = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run] = useAction()
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const tasks = (useTasks().data ?? []).filter((t) => t.project_id === p.id)
  const events = (useEvents().data ?? []).filter((e) => e.project_id === p.id && dateOf(e.ends_at) >= today()).slice(0, 5)
  const proposals = (useProposals().data ?? []).filter((x) => x.project_id === p.id)
  const specs = (useSpecs().data ?? []).filter((x) => x.project_id === p.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const byDue = [...tasks].filter((t) => t.status !== 'done').sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  const soon = byDue.filter((t) => t.due_date && t.due_date <= addDays(today(), 7))
  const done = tasks.length - byDue.length
  const base = `/projects/${p.id}`
  const remove = async () => {
    if (!(await confirm({ title: 'プロジェクトを削除しますか？', ok: '削除', danger: true, body: `「${p.name}」と、中のタスク${tasks.length}件・仕様書・企画書・予定が全員から見えなくなります。ゴミ箱から復元できます。` }))) return
    if (await run(() => rpc('delete_project', { p_id: p.id }), 'プロジェクトを削除しました。')) { void nav('/projects'); await qc.invalidateQueries() }
  }
  return (
    <>
      <PageHeader title={p.name} sub={<span className="flex flex-wrap items-center gap-2"><ProjectStatusTag status={p.status} />{[p.genre, p.platforms.join('・')].filter(Boolean).join(' / ')}</span>}>
        {me.admin && <Button variant="danger" icon={Trash2} onClick={() => void remove()}>削除</Button>}
        {canManage(p.id) && <Button icon={Pencil} onClick={() => setEditing(true)}>編集</Button>}
        <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>タスクを作成</Button>
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-3">
        <div className="min-w-0 space-y-5 xl:col-span-2">
          <section className="panel grid overflow-hidden md:grid-cols-[17rem_1fr]">
            <Cover project={p} className="min-h-40" />
            <div className="p-4">
              <p className="break-words whitespace-pre-wrap">{p.summary ? <LinkText>{p.summary}</LinkText> : <span className="text-sub">ゲーム概要は未入力です。</span>}</p>
              <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
                <dt className="text-sub">責任者</dt><dd>{p.project_members.filter((m) => m.role === 'lead').map((m) => person(m.profile_id)).join('、') || '未設定'}</dd>
                <dt className="text-sub">開始日</dt><dd className="tabular-nums">{fmtDate(p.start_date)}</dd>
                <dt className="text-sub">リリース予定日</dt><dd className="tabular-nums">{fmtDate(p.release_date)}</dd>
                <dt className="text-sub">最終更新</dt><dd className="tabular-nums">{fmtDateTime([p.updated_at, ...tasks.map((t) => t.updated_at)].sort().at(-1)!)}</dd>
              </dl>
            </div>
          </section>
          <Panel title="期限が近いタスク" flush><TaskRows tasks={soon.slice(0, 6)} empty="7日以内に締め切りを迎えるタスクはありません。" /></Panel>
          <Panel title={`未完了のタスク（${byDue.length}件）`} action={<Link className="link text-xs" to={`${base}/dependencies`}>工程表を見る</Link>} flush><TaskRows tasks={byDue.slice(0, 10)} empty="未完了のタスクはありません。" /></Panel>
          <Panel title="仕様書" action={<Link className="link text-xs" to={`${base}/specs`}>すべて見る</Link>} flush><SpecTable rows={specs.slice(0, 5)} empty="仕様書はまだありません。" /></Panel>
          <Panel title="関連企画書" action={<Link className="link text-xs" to={`${base}/proposals`}>すべて見る</Link>} flush><ProposalTable rows={proposals.slice(0, 5)} empty="このプロジェクトの企画書はまだありません。" /></Panel>
        </div>
        <div className="min-w-0 space-y-5">
          <Panel title="全体の進捗">
            <Progress done={done} total={tasks.length} />
            <p className="mt-1 text-xs text-sub tabular-nums">{tasks.length}件中{done}件完了{tasks.some(isOverdue) && <span className="ml-2 font-bold text-danger">期限超過 {tasks.filter(isOverdue).length}件</span>}</p>
          </Panel>
          <Panel title="分野別の進捗"><FieldProgress tasks={tasks} to={(f) => `${base}/todo/${f}`} /></Panel>
          <Panel title="今後の予定" action={<Link className="link text-xs" to={`${base}/calendar`}>カレンダー</Link>} flush>
            {!events.length ? <Empty>今後の予定はありません。</Empty> : <ul className="divide-y divide-line">{events.map((e) => <li key={e.id} className="flex gap-3 px-4 py-2"><span className="w-28 shrink-0 text-xs leading-6 text-sub tabular-nums">{fmtShort(dateOf(e.starts_at))} {!e.all_day && timeOf(e.starts_at)}</span><span className="min-w-0 break-words">{e.title}</span></li>)}</ul>}
          </Panel>
          <Panel title={`参加メンバー（${p.project_members.length}人）`} flush>
            {!p.project_members.length ? <Empty>参加メンバーはまだいません。</Empty> : <ul className="divide-y divide-line">{p.project_members.map((m) => <li key={m.profile_id}><Link to={`/members/${m.profile_id}`} className="flex justify-between gap-3 px-4 py-2 hover:bg-muted"><span className="flex min-w-0 items-center gap-2"><Avatar profile={profileOf(m.profile_id)} size={26} /><span className="truncate">{person(m.profile_id)}</span></span><span className="self-center text-xs text-sub">{m.role === 'lead' ? '責任者' : 'メンバー'}</span></Link></li>)}</ul>}
          </Panel>
          <Panel title="最近の活動" action={<Link className="link text-xs" to={`${base}/activity`}>すべて見る</Link>} flush><ActivityList filter={{ project: p.id }} size={8} compact /></Panel>
        </div>
      </div>
      {editing && <ProjectForm project={p} onClose={() => setEditing(false)} />}
      {adding && <TaskForm defaults={{ project_id: p.id }} onClose={() => setAdding(false)} />}
    </>
  )
}

export function ProjectTodo() {
  const p = useProject()
  const { fieldId } = useParams()
  const tasks = (useTasks().data ?? []).filter((t) => t.project_id === p.id && t.field_id === fieldId)
  const { fields, fieldName, loaded } = useFields()
  if (!loaded) return <Loading />
  if (!fields.some((f) => f.id === fieldId)) return <div className="panel"><Empty>この分野はありません。</Empty></div>
  return (
    <>
      <PageHeader title={`${fieldName(fieldId!)}のToDo`} sub={p.name}><div className="w-56"><Progress done={tasks.filter((t) => t.status === 'done').length} total={tasks.length} /></div></PageHeader>
      <nav aria-label="分野の切り替え" className="mb-4 flex gap-1 overflow-x-auto border-b border-line lg:hidden">
        {fields.map((f) => <Link key={f.id} to={`/projects/${p.id}/todo/${f.id}`} aria-current={f.id === fieldId ? 'page' : undefined} className={cx('px-3 py-2 text-sm whitespace-nowrap', f.id === fieldId ? 'border-b-2 border-accent-ink font-bold' : 'text-sub')}>{f.name}</Link>)}
      </nav>
      <TaskBoard key={fieldId} projectId={p.id} fieldId={fieldId} />
    </>
  )
}

export function ProjectDependencies() {
  const p = useProject()
  const tasks = (useTasks().data ?? []).filter((t) => t.project_id === p.id)
  const linked = tasks.filter((t) => t.deps.length || tasks.some((x) => x.deps.some((d) => d.depends_on_id === t.id)))
  const [only, setOnly] = useState(false)
  return (
    <>
      <PageHeader title="依存関係と工程表" sub={p.name}>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-(--accent)" checked={only} onChange={(e) => setOnly(e.target.checked)} />依存関係があるタスクだけ表示</label>
      </PageHeader>
      <Panel flush><Gantt tasks={only ? linked : tasks} /></Panel>
      <Panel title="前提タスクの一覧" className="mt-5" flush>
        {!linked.some((t) => t.deps.length) ? <Empty>前提タスクは、タスクの編集画面で設定できます。</Empty> : (
          <ul className="divide-y divide-line">
            {linked.filter((t) => t.deps.length).map((t) => {
              const before = t.deps.flatMap((d) => tasks.find((x) => x.id === d.depends_on_id) ?? [])
              const wait = before.filter((b) => b.status !== 'done').length
              return (
                <li key={t.id} className="grid gap-1 px-4 py-3 md:grid-cols-[1fr_1fr_9rem] md:gap-4">
                  <Link to={`/tasks/${t.id}`} className="font-medium hover:underline">{t.title}</Link>
                  <span className="text-xs text-sub"><span className="md:hidden">前提: </span>{before.map((b) => `${b.title}（${b.status === 'done' ? '完了' : '未完了'}）`).join('、') || 'なし'}</span>
                  <span className={cx('text-xs md:text-right', wait > 0 && t.status !== 'done' && 'font-medium text-warn')}>{t.status === 'done' ? '完了' : wait ? `前提${wait}件が未完了` : '作業を開始できます'}</span>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
    </>
  )
}
export function ProjectCalendar() {
  const p = useProject()
  return <><PageHeader title="カレンダー" sub={p.name} /><CalendarView projectId={p.id} /></>
}
export function ProjectActivity() {
  const p = useProject()
  return <><PageHeader title="活動履歴" sub={p.name} /><Panel flush><ActivityList filter={{ project: p.id }} /></Panel></>
}
