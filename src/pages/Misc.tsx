import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCheck, Download, FileDown, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { CalendarView } from '../components/calendar'
import { Button, cx, Empty, Field, LoadError, Loading, Notice, PageHeader, Panel, Select, Tabs, useAction, useFeedback } from '../components/ui'
import { useNotifications } from '../lib/data'
import { fmtAgo, fmtDateTime, today } from '../lib/date'
import { download, toCsv } from '../lib/files'
import { ENTITY, fieldName, PRIORITY, PROPOSAL_SECTIONS, PROPOSAL_STATUS, TASK_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { AppError, rpc, supabase, toAppError } from '../lib/supabase'
import type { Notification, Proposal, Task } from '../lib/types'
import { PasswordForm } from './Auth'

export const CalendarPage = () => <><PageHeader title="カレンダー" /><CalendarView /></>
export const NotFound = () => <div className="panel"><Empty action={<Link className="link" to="/">ホームへ</Link>}>ページが見つかりません。</Empty></div>

export function ActivityPage() {
  const { me, projects, active } = useDirectory()
  const { get, set: setAll } = useParamState()
  const set = (k: string, v: string) => setAll({ [k]: v })
  return (
    <>
      <PageHeader title="活動履歴" sub={me.admin ? 'スタジオ全体の記録' : '参加しているプロジェクトと自分の記録'} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:flex">
        <Select className="md:w-auto" label="プロジェクト" empty="全プロジェクト" options={projects} value={get('project')} onChange={(v) => set('project', v)} />
        <Select className="md:w-auto" label="メンバー" empty="全メンバー" options={active} value={get('actor')} onChange={(v) => set('actor', v)} />
        <Select className="md:w-auto" label="対象" empty="すべての対象" options={ENTITY} value={get('type')} onChange={(v) => set('type', v)} />
      </div>
      <Panel flush><ActivityList filter={{ project: get('project') || undefined, actor: get('actor') || undefined, type: get('type') || undefined }} /></Panel>
    </>
  )
}

export function Notifications() {
  const q = useNotifications()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { projectName } = useDirectory()
  const [run, busy] = useAction()
  const [tab, setTab] = useState<'all' | 'unread'>('all')
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const unread = q.data.filter((n) => !n.read_at)
  const rows = tab === 'unread' ? unread : q.data
  const mark = async (ids: string[] | null, read = true) => {
    await run(() => rpc('mark_notifications_read', { p_ids: ids, p_read: read }))
    await qc.invalidateQueries({ queryKey: ['notifications'] })
  }
  const open = (n: Notification) => {
    if (!n.read_at) void mark([n.id])
    if (n.task_id) void nav(`/tasks/${n.task_id}`)
    else if (n.proposal_id) void nav(`/proposals/${n.proposal_id}`)
    else if (n.project_id) void nav(`/projects/${n.project_id}`)
  }
  return (
    <>
      <PageHeader title="通知" sub={unread.length ? `未読 ${unread.length}件` : '未読はありません'}>
        <Tabs label="通知の絞り込み" value={tab} items={{ all: 'すべて', unread: '未読' }} onChange={setTab} />
        <Button icon={CheckCheck} busy={busy} disabled={!unread.length} onClick={() => void mark(null)}>すべて既読にする</Button>
      </PageHeader>
      <div className="panel overflow-hidden">
        {!rows.length ? <Empty>{tab === 'unread' ? '未読の通知はありません。' : '通知はまだありません。'}</Empty> : (
          <ul className="divide-y divide-line">{rows.map((n) => (
            <li key={n.id} className={cx('flex items-center gap-2 pr-3', !n.read_at && 'bg-navy-50')}>
              <button type="button" className="min-w-0 flex-1 px-4 py-3 text-left hover:underline" onClick={() => open(n)}>
                <span className="flex flex-wrap items-center gap-x-2">{!n.read_at && <span className="rounded-sm bg-navy-800 px-1.5 text-xs leading-5 text-white">未読</span>}<span className={cx(!n.read_at && 'font-bold')}>{n.title}</span></span>
                <span className="block break-words">{n.body}</span>
                <span className="block text-xs text-sub">{[projectName(n.project_id), fmtAgo(n.created_at)].filter(Boolean).join(' / ')}</span>
              </button>
              <Button small variant="ghost" disabled={busy} onClick={() => void mark([n.id], !n.read_at)}>{n.read_at ? '未読に戻す' : '既読にする'}</Button>
            </li>
          ))}</ul>
        )}
      </div>
    </>
  )
}

const SECTIONS = { account: 'アカウント', data: 'バックアップ・出力', trash: 'ゴミ箱', app: 'アプリ' }
export function Settings() {
  const { me } = useDirectory()
  const [params, setParams] = useSearchParams()
  const items = Object.fromEntries(Object.entries(SECTIONS).filter(([k]) => me.admin || k !== 'trash')) as typeof SECTIONS
  const tab = (params.get('tab') ?? 'account') as keyof typeof SECTIONS
  return (
    <>
      <PageHeader title="設定" />
      <div className="mb-5 max-w-full overflow-x-auto"><Tabs label="設定の項目" value={tab} items={items} onChange={(v) => setParams({ tab: v }, { replace: true })} /></div>
      {tab === 'data' ? <DataSection /> : tab === 'trash' && me.admin ? <Trash /> : tab === 'app' ? <AppSection /> : <Account />}
    </>
  )
}

function Account() {
  const { me } = useDirectory()
  const qc = useQueryClient()
  const [run, busy] = useAction()
  const [name, setName] = useState(me.name)
  return (
    <div className="grid max-w-4xl items-start gap-5 md:grid-cols-2">
      <Panel title="自分の情報">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await rpc('update_my_name', { p_name: name }); await qc.invalidateQueries() }, '名前を変更しました。') }}>
          <Field label="ログインID" hint="変更は代表者に依頼してください"><input className="input" value={me.loginId} disabled /></Field>
          <Field label="名前" required><input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="担当分野"><input className="input" disabled value={me.profile.member_fields.map((f) => fieldName(f.field_id)).join('、') || 'なし'} /></Field>
          <Button type="submit" busy={busy} disabled={name.trim() === me.name || !name.trim()}>名前を保存</Button>
        </form>
      </Panel>
      <Panel title="パスワードの変更"><PasswordForm /></Panel>
      <Panel title="ログアウト"><div className="flex flex-wrap gap-2"><Button onClick={() => void supabase.auth.signOut({ scope: 'local' })}>この端末からログアウト</Button><Button onClick={() => void supabase.auth.signOut({ scope: 'global' })}>すべての端末からログアウト</Button></div></Panel>
    </div>
  )
}

function DataSection() {
  const { me, person, projectName } = useDirectory()
  const qc = useQueryClient()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const file = useRef<HTMLInputElement>(null)
  const stamp = () => today().replaceAll('-', '')
  async function fetchAll<T>(table: string, columns: string): Promise<T[]> {
    const rows: T[] = []
    for (let i = 0; ; i += 1000) {
      const { data, error } = await supabase.from(table).select(columns).is('deleted_at', null).order('created_at').order('id').range(i, i + 999)
      if (error) throw toAppError(error)
      rows.push(...(data as T[]))
      if (data.length < 1000) return rows
    }
  }
  const tasks = (type: 'csv' | 'json') => run(async () => {
    const rows = await fetchAll<Task & { description: string }>('tasks',
      '*,assignees:task_assignees(profile_id),deps:task_dependencies!task_dependencies_task_id_project_id_fkey(depends_on_id)')
    const title = new Map(rows.map((t) => [t.id, t.title]))
    const plain = rows.map((t) => ({
      タスク名: t.title, プロジェクト: projectName(t.project_id), 担当分野: fieldName(t.field_id), 担当者: t.assignees.map((a) => person(a.profile_id)).join('、'),
      優先度: PRIORITY[t.priority], ステータス: TASK_STATUS[t.status], 開始日: t.start_date, 締め切り: t.due_date, 前提タスク: t.deps.map((d) => title.get(d.depends_on_id)).filter(Boolean).join('、'),
      詳細説明: t.description, 作成者: person(t.created_by), 作成日時: fmtDateTime(t.created_at), 最終更新日時: fmtDateTime(t.updated_at),
    }))
    save('tasks', type, plain, ['タスク名', 'プロジェクト', '担当分野', '担当者', '優先度', 'ステータス', '開始日', '締め切り', '前提タスク', '詳細説明', '作成者', '作成日時', '最終更新日時'])
  }, 'タスクを出力しました。')
  const proposals = (type: 'csv' | 'json') => run(async () => {
    const rows = await fetchAll<Proposal & { content: Record<string, string> }>('proposals', '*')
    const plain = rows.map((p) => ({
      企画タイトル: p.title, 企画者: person(p.created_by), 対象プロジェクト: projectName(p.project_id) || '新規企画', ステータス: PROPOSAL_STATUS[p.status],
      作成日: fmtDateTime(p.created_at), 最終更新日: fmtDateTime(p.updated_at), ...Object.fromEntries(PROPOSAL_SECTIONS.map((s) => [s.label, p.content[s.key] ?? ''])),
    }))
    save('proposals', type, plain, ['企画タイトル', '企画者', '対象プロジェクト', 'ステータス', '作成日', '最終更新日', ...PROPOSAL_SECTIONS.map((s) => s.label)])
  }, '企画書を出力しました。')
  function save(name: string, type: 'csv' | 'json', rows: Record<string, string | null | undefined>[], head: string[]) {
    if (type === 'json') download(`${name}-${stamp()}.json`, JSON.stringify(rows, null, 2), 'application/json')
    else download(`${name}-${stamp()}.csv`, toCsv([head, ...rows.map((r) => head.map((h) => r[h] ?? ''))]), 'text/csv')
  }
  const backup = () => run(async () => {
    const data = await rpc<unknown>('export_backup')
    download(`studio-backup-${stamp()}.json`, JSON.stringify(data), 'application/json')
  }, 'バックアップを保存しました。')
  const restore = async (f: File) => {
    let data: { exported_at?: string; format?: string } | null = null
    try { data = JSON.parse(await f.text()) } catch { /* 下で知らせる */ }
    if (data?.format !== 'studio-backup' || !data.exported_at) return void run(async () => { throw new AppError('このシステムのバックアップファイルではありません。') })
    if (!(await confirm({
      title: 'バックアップから復元しますか？', ok: '復元', danger: true,
      body: <><p>{fmtDateTime(data.exported_at)} 時点のデータに戻します。</p><ul className="mt-2 list-disc space-y-1 pl-5"><li>いまあるタスク・企画書・予定・プロジェクトは、その時点の内容で上書きされます。</li><li>その後に作成したデータは残ります。</li><li>念のため、先にいまのバックアップを保存してください。</li></ul></>,
    }))) return
    await run(async () => { await rpc('import_backup', { p_backup: data }); await qc.invalidateQueries() }, '復元しました。')
  }
  const pair = (label: string, job: (t: 'csv' | 'json') => Promise<unknown>) => (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="font-medium">{label}</span><span className="flex gap-2"><Button small icon={FileDown} busy={busy} onClick={() => void job('csv')}>CSV</Button><Button small icon={FileDown} busy={busy} onClick={() => void job('json')}>JSON</Button></span></div>
  )
  return (
    <div className="grid max-w-5xl items-start gap-5 md:grid-cols-2">
      <Panel title="データ出力">
        <p className="text-sub">閲覧できるプロジェクトのデータを保存します。CSVはExcelで開けます。</p>
        <div className="mt-2 divide-y divide-line">{pair('タスク', tasks)}{pair('企画書', proposals)}</div>
      </Panel>
      {me.admin && <Panel title="全データのバックアップ">
        <div className="space-y-4">
          <p>プロジェクト、タスク、予定、企画書、履歴、メンバー情報を1つのファイルに保存します。</p>
          <Button variant="primary" icon={Download} busy={busy} onClick={() => void backup()}>バックアップを保存</Button>
          <Notice tone="info">無料プランのSupabaseには自動バックアップがありません。週1回を目安に保存し、ほかのサービスやUSBメモリにも控えを置いてください。パスワードとプロジェクト画像は含まれません。</Notice>
          <div className="border-t border-line pt-4">
            <h3 className="mb-2 font-bold">バックアップから復元</h3>
            <input ref={file} type="file" accept="application/json,.json" hidden aria-label="バックアップファイル" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void restore(f) }} />
            <Button icon={Upload} busy={busy} onClick={() => file.current?.click()}>ファイルを選択して復元</Button>
          </div>
        </div>
      </Panel>}
    </div>
  )
}

type Trashed = { type: 'project' | 'task' | 'proposal' | 'event'; id: string; name: string; deleted_at: string; project: string }
function Trash() {
  const qc = useQueryClient()
  const { projectName } = useDirectory()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const q = useQuery({
    queryKey: ['trash'], staleTime: 0,
    queryFn: async () => {
      const get = async (type: Trashed['type'], table: string, name: string, extra: string) => {
        const { data, error } = await supabase.from(table).select(`id,${name},deleted_at${extra}`).not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(200)
        if (error) throw toAppError(error)
        return (data as unknown as Record<string, string>[]).map((r) => ({ type, id: r.id, name: r[name], deleted_at: r.deleted_at, project: r.project_id }))
      }
      const all = await Promise.all([get('project', 'projects', 'name', ''), get('task', 'tasks', 'title', ',project_id'), get('proposal', 'proposals', 'title', ',project_id'), get('event', 'events', 'title', ',project_id')])
      return all.flat().sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)) as Trashed[]
    },
  })
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const act = async (name: string, r: Trashed, done: string) => { await run(() => rpc(name, { p_type: r.type, p_id: r.id }), done); await qc.invalidateQueries() }
  return (
    <>
      <p className="mb-3 text-sub">削除したデータは、完全に削除するまでここに残ります。削除したプロジェクトの中身は、プロジェクトを復元すると元に戻ります。</p>
      <div className="panel overflow-hidden">
        {!q.data.length ? <Empty>ゴミ箱は空です。</Empty> : <ul className="divide-y divide-line">{q.data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1 basis-52"><div className="font-medium break-words">{r.name}</div><div className="text-xs text-sub">{[ENTITY[r.type], projectName(r.project), `${fmtDateTime(r.deleted_at)} 削除`].filter(Boolean).join(' / ')}</div></div>
            <Button small icon={RotateCcw} busy={busy} onClick={() => void act('restore_item', r, '復元しました。')}>復元</Button>
            <Button small variant="danger" icon={Trash2} busy={busy} onClick={() => void confirm({ title: '完全に削除しますか？', body: `「${r.name}」${r.type === 'project' ? 'と、中のタスク・企画書・予定' : ''}を完全に削除します。元に戻せません。`, ok: '完全に削除', danger: true }).then((ok) => { if (ok) void act('purge_item', r, '完全に削除しました。') })}>完全に削除</Button>
          </li>
        ))}</ul>}
      </div>
    </>
  )
}

function AppSection() {
  const desk = window.studioDesktop
  const [u, setU] = useState<UpdateState>({ state: 'idle' })
  useEffect(() => desk?.onUpdate(setU), [desk])
  const url = import.meta.env.VITE_DOWNLOAD_URL as string | undefined
  const TEXT = { idle: '', checking: '更新を確認しています。', downloading: `新しいバージョンをダウンロードしています。${u.percent ?? 0}%`, ready: `バージョン ${u.version} の準備ができました。`, latest: '最新のバージョンです。', error: '更新を確認できませんでした。通信を確認して、もう一度お試しください。' }
  return (
    <div className="max-w-xl">
      <Panel title={desk ? 'Windows版' : 'Web版'}>
        <p>バージョン {desk?.version ?? __APP_VERSION__}</p>
        {desk ? (
          <div className="mt-4 space-y-3">
            <p role="status" className="text-sub">{TEXT[u.state]}</p>
            {u.state === 'ready' ? <Button variant="primary" onClick={() => void desk.installUpdate()}>再起動して更新</Button>
              : <Button icon={RefreshCw} busy={u.state === 'checking' || u.state === 'downloading'} onClick={() => void desk.checkForUpdates()}>更新を確認</Button>}
            <p className="text-xs text-sub">更新は起動時と4時間ごとに自動で確認します。</p>
          </div>
        ) : url && /^https:\/\//.test(url) ? <p className="mt-4"><a className="link" href={url} target="_blank" rel="noreferrer">Windows版をダウンロード</a></p> : null}
      </Panel>
    </div>
  )
}
