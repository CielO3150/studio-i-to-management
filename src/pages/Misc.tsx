import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCheck, Download, ExternalLink, FileDown, ImageUp, Pencil, Plus, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { CalendarView } from '../components/calendar'
import { Avatar, Button, cx, Empty, Field, LoadError, Loading, Notice, PageHeader, Panel, Progress, Select, Tabs, Tag, useAction, useFeedback } from '../components/ui'
import { UPDATE_ERROR, useDesktopUpdate, useWebUpdate } from '../components/update'
import { useNotifications, useTasks } from '../lib/data'
import { fmtAgo, fmtDateTime, today } from '../lib/date'
import { FIELD_ICONS, fieldIcon } from '../lib/fieldIcons'
import { download, fmtSize, shrinkImage, toCsv } from '../lib/files'
import { ENTITY, PRIORITY, PROPOSAL_SECTIONS, PROPOSAL_STATUS, TASK_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { AppError, rpc, supabase, toAppError } from '../lib/supabase'
import { ACCENTS, applyDisplay, DEFAULT_DISPLAY, palette, savedDisplay, THEMES, type Display } from '../lib/theme'
import type { FieldRow, Notification, Proposal, SpecDetail, SpecFile, Task } from '../lib/types'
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
    else if (n.event_id && n.type !== 'event_deleted') void nav(`/calendar?event=${n.event_id}`)
    else void nav('/calendar')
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
            <li key={n.id} className={cx('flex items-center gap-2 pr-3', !n.read_at && 'bg-accent-soft')}>
              <button type="button" className="min-w-0 flex-1 px-4 py-3 text-left hover:underline" onClick={() => open(n)}>
                <span className="flex flex-wrap items-center gap-x-2">{!n.read_at && <span className="rounded-sm bg-accent px-1.5 text-xs leading-5 text-on-accent">未読</span>}<span className={cx(!n.read_at && 'font-bold')}>{n.title}</span></span>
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

const SECTIONS = { account: 'アカウント', display: '表示', fields: '担当分野', usage: '容量', data: 'バックアップ・出力', trash: 'ゴミ箱', app: 'アプリ' }
export function Settings() {
  const { me } = useDirectory()
  const [params, setParams] = useSearchParams()
  const items = Object.fromEntries(Object.entries(SECTIONS).filter(([k]) => me.admin || !['trash', 'fields', 'usage'].includes(k))) as typeof SECTIONS
  const tab = (params.get('tab') ?? 'account') as keyof typeof SECTIONS
  return (
    <>
      <PageHeader title="設定" />
      <div className="mb-5 max-w-full overflow-x-auto"><Tabs label="設定の項目" value={tab} items={items} onChange={(v) => setParams({ tab: v }, { replace: true })} /></div>
      {tab === 'display' ? <DisplaySection /> : tab === 'fields' && me.admin ? <FieldSection /> : tab === 'usage' && me.admin ? <UsageSection /> : tab === 'data' ? <DataSection /> : tab === 'trash' && me.admin ? <Trash /> : tab === 'app' ? <AppSection /> : <Account />}
    </>
  )
}

function Account() {
  const { me, fieldName } = useDirectory()
  const qc = useQueryClient()
  const [run, busy] = useAction()
  const [name, setName] = useState(me.name)
  return (
    <div className="grid max-w-4xl items-start gap-5 md:grid-cols-2">
      <Panel title="アイコン" className="md:col-span-2"><AvatarForm /></Panel>
      <Panel title="自分の情報">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await rpc('update_my_name', { p_name: name }); await qc.invalidateQueries() }, '名前を変更しました。') }}>
          <Field label="ログインID" hint="変更は代表者に依頼してください"><input className="input" value={me.loginId} disabled /></Field>
          <Field label="名前" required><input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="担当分野"><input className="input" disabled value={me.profile.member_fields.map((f) => fieldName(f.field_id)).join('、')} /></Field>
          <Button type="submit" busy={busy} disabled={name.trim() === me.name || !name.trim()}>名前を保存</Button>
        </form>
      </Panel>
      <Panel title="パスワードの変更"><PasswordForm /></Panel>
      <Panel title="ログアウト"><div className="flex flex-wrap gap-2"><Button onClick={() => void supabase.auth.signOut({ scope: 'local' })}>この端末からログアウト</Button><Button onClick={() => void supabase.auth.signOut({ scope: 'global' })}>すべての端末からログアウト</Button></div></Panel>
    </div>
  )
}

function AvatarForm() {
  const { me } = useDirectory()
  const qc = useQueryClient()
  const [run, busy] = useAction()
  const file = useRef<HTMLInputElement>(null)
  const current = me.profile.avatar_path
  const store = supabase.storage.from('avatars')
  const save = async (f: File | null) => {
    await run(async () => {
      let path: string | null = null
      if (f) {
        const blob = await shrinkImage(f, 256, true).catch(() => { throw new AppError('この画像は読み込めません。PNG・JPEG・WebP を選択してください。') })
        path = `${me.id}/${crypto.randomUUID()}.webp`
        const { error } = await store.upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000' })
        if (error) throw new AppError('画像を保存できませんでした。通信を確認して、もう一度お試しください。')
      }
      await rpc('set_my_avatar', { p_path: path })
      if (current) await store.remove([current])
    }, f ? 'アイコンを変更しました。' : 'アイコンの画像を削除しました。')
    await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['profiles'] })])
  }
  return (
    <div className="flex flex-wrap items-center gap-5">
      <Avatar profile={me.profile} size={80} />
      <div>
        <div className="flex flex-wrap gap-2">
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="アイコンの画像" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void save(f) }} />
          <Button icon={ImageUp} busy={busy} onClick={() => file.current?.click()}>{current ? '画像を変更' : '画像を選択'}</Button>
          {current && <Button variant="ghost" busy={busy} onClick={() => void save(null)}>画像を削除</Button>}
        </div>
        <p className="mt-2 text-xs text-sub">中央を正方形に切り抜き、丸く表示します。ほかのメンバーにも表示されます。</p>
      </div>
    </div>
  )
}

function DisplaySection() {
  const { fail } = useFeedback()
  const [d, setD] = useState(savedDisplay)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const change = (patch: Partial<Display>) => {
    const next = { ...d, ...patch }
    setD(next)
    applyDisplay(next)
    // 色を選んでいる途中は何度も変わるため、止まってから保存する
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void rpc('save_my_display', { p_theme: next.theme, p_accent: next.accent }).catch(fail), 500)
  }
  const custom = !ACCENTS.some(([c]) => c === d.accent)
  const swatch = (c: string) => { const p = palette(c, false); return { background: p['--accent'], color: p['--on-accent'] } }
  return (
    <div className="max-w-2xl space-y-5">
      <Panel title="画面の明るさ"><Tabs label="画面の明るさ" value={d.theme} items={THEMES} onChange={(theme) => change({ theme })} /></Panel>
      <Panel title="アクセントカラー">
        <div role="group" aria-label="アクセントカラー" className="flex flex-wrap gap-2.5">
          {ACCENTS.map(([c, name]) => (
            <button key={c} type="button" title={name} aria-label={name} aria-pressed={d.accent === c} onClick={() => change({ accent: c })} style={swatch(c)}
              className={cx('flex size-11 items-center justify-center rounded-md border border-line', d.accent === c && 'outline-2 outline-offset-2 outline-ink')}>{d.accent === c && <Check size={20} />}</button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2.5"><input type="color" value={d.accent} onChange={(e) => change({ accent: e.target.value.toLowerCase() })} className={cx('h-11 w-16 cursor-pointer rounded-md border border-line bg-surface p-1', custom && 'outline-2 outline-offset-2 outline-ink')} />好きな色を選ぶ</label>
          <Button small variant="ghost" onClick={() => change({ accent: DEFAULT_DISPLAY.accent })}>最初の色に戻す</Button>
        </div>
        <p className="mt-4 text-xs text-sub">メニューやボタンの色が変わります。上に載る文字は、読みやすい方の白か黒に自動で切り替わります。設定は自分の画面だけに反映され、ほかの端末でも同じ見た目になります。</p>
      </Panel>
    </div>
  )
}

function FieldIcon({ field }: { field: FieldRow }) {
  const Icon = fieldIcon(field.icon)
  return <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent text-on-accent">{Icon ? <Icon size={18} /> : [...field.name][0]}</span>
}
const IconPicker = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <div role="group" aria-label="アイコン" className="flex w-full flex-wrap gap-1.5">
    {Object.entries(FIELD_ICONS).map(([key, [Icon, label]]) => (
      <button key={key} type="button" title={label} aria-label={label} aria-pressed={value === key} onClick={() => onChange(key)}
        className={cx('flex size-9 items-center justify-center rounded-md border', value === key ? 'border-accent-line bg-accent text-on-accent' : 'border-line text-sub hover:bg-hover hover:text-ink')}><Icon size={18} /></button>
    ))}
  </div>
)

function FieldSection() {
  const { fields, active } = useDirectory()
  const tasks = useTasks().data ?? []
  const qc = useQueryClient()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('')
  const [edit, setEdit] = useState<FieldRow | null>(null)
  const act = async (job: () => Promise<unknown>, done: string) => {
    const ok = await run(job, done)
    await Promise.all(['fields', 'profiles', 'me'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
    return ok
  }
  const add = async () => { if (await act(() => rpc('save_field', { p_id: null, p_name: name, p_icon: icon || null }), `担当分野「${name.trim()}」を追加しました。`)) { setName(''); setIcon('') } }
  const rename = async () => { if (edit && await act(() => rpc('save_field', { p_id: edit.id, p_name: edit.name, p_icon: edit.icon }), '担当分野を変更しました。')) setEdit(null) }
  const remove = async (f: { id: string; name: string }) => {
    if (await confirm({ title: '担当分野を削除しますか？', body: `「${f.name}」を削除し、メンバーの担当分野からも外します。`, ok: '削除', danger: true })) await act(() => rpc('delete_field', { p_id: f.id }), '担当分野を削除しました。')
  }
  return (
    <div className="max-w-2xl">
      <Panel title="担当分野" flush>
        <ul className="divide-y divide-line">{fields.map((f) => (
          <li key={f.id} className="flex min-h-14 flex-wrap items-center gap-2 px-4 py-2">
            {edit?.id === f.id ? (
              <form className="flex flex-1 flex-wrap gap-2 py-1" onSubmit={(e) => { e.preventDefault(); void rename() }}>
                <input className="input w-auto! min-w-40 flex-1" aria-label={`${f.name}の新しい名前`} required maxLength={20} autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                <Button type="submit" variant="primary" busy={busy}>保存</Button><Button onClick={() => setEdit(null)}>キャンセル</Button>
                <IconPicker value={edit.icon ?? ''} onChange={(v) => setEdit({ ...edit, icon: v })} />
              </form>
            ) : <>
              <FieldIcon field={f} />
              <span className="min-w-0 flex-1"><span className="font-medium">{f.name}</span><span className="ml-3 text-xs text-sub tabular-nums">担当 {active.filter((p) => p.member_fields.some((m) => m.field_id === f.id)).length}人 / タスク {tasks.filter((t) => t.field_id === f.id).length}件</span></span>
              <Button small icon={Pencil} aria-label={`${f.name}を変更`} onClick={() => setEdit(f)}>名前とアイコンを変更</Button>
              <Button small variant="danger" icon={Trash2} aria-label={`${f.name}を削除`} busy={busy} onClick={() => void remove(f)}>削除</Button>
            </>}
          </li>
        ))}</ul>
        <form className="flex flex-wrap items-end gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); void add() }}>
          <Field label="新しい担当分野" className="min-w-44 flex-1"><input className="input" required maxLength={20} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button type="submit" variant="primary" icon={Plus} busy={busy}>追加</Button>
          <IconPicker value={icon} onChange={setIcon} />
        </form>
      </Panel>
      <p className="mt-3 text-xs text-sub">追加した分野は、全プロジェクトのToDo、タスク、カレンダー、メンバーの担当分野で選べます。タスクや予定で使っている分野は削除できません。</p>
    </div>
  )
}

function DataSection() {
  const { me, person, projectName, fieldName } = useDirectory()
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
  const specs = (type: 'csv' | 'json') => run(async () => {
    const rows = await fetchAll<SpecDetail>('specs', '*')
    const plain = rows.map((s) => ({
      仕様書: s.title, プロジェクト: projectName(s.project_id), 本文: s.body, 添付ファイル: s.files.map((f) => f.name).join('、'),
      作成者: person(s.created_by), 作成日時: fmtDateTime(s.created_at), 最終更新者: person(s.updated_by), 最終更新日時: fmtDateTime(s.updated_at),
    }))
    save('specs', type, plain, ['仕様書', 'プロジェクト', '本文', '添付ファイル', '作成者', '作成日時', '最終更新者', '最終更新日時'])
  }, '仕様書を出力しました。')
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
      body: <><p>{fmtDateTime(data.exported_at)} 時点のデータに戻します。</p><ul className="mt-2 list-disc space-y-1 pl-5"><li>いまあるタスク・仕様書・企画書・予定・メモ・ホワイトボード・アンケート・プロジェクトは、その時点の内容で上書きされます。</li><li>その後に作成したデータは残ります。</li><li>念のため、先にいまのバックアップを保存してください。</li></ul></>,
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
        <div className="mt-2 divide-y divide-line">{pair('タスク', tasks)}{pair('仕様書', specs)}{pair('企画書', proposals)}</div>
      </Panel>
      {me.admin && <Panel title="全データのバックアップ">
        <div className="space-y-4">
          <p>プロジェクト、タスク、予定、仕様書、企画書、メモ、ホワイトボード、アンケート、履歴、メンバー情報を1つのファイルに保存します。</p>
          <Button variant="primary" icon={Download} busy={busy} onClick={() => void backup()}>バックアップを保存</Button>
          <Notice tone="info">無料プランのSupabaseには自動バックアップがありません。週1回を目安に保存し、ほかのサービスやUSBメモリにも控えを置いてください。パスワード、画像、仕様書と企画書の添付ファイルは含まれません。</Notice>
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

type Trashed = { type: 'project' | 'task' | 'proposal' | 'event' | 'spec' | 'note' | 'survey'; id: string; name: string; deleted_at: string; project: string; files?: string[] }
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
        return (data as unknown as Record<string, string>[]).map((r) => ({ type, id: r.id, name: r[name], deleted_at: r.deleted_at, project: r.project_id, files: (r.files as unknown as SpecFile[] | undefined)?.map((f) => f.path) }))
      }
      const all = await Promise.all([get('project', 'projects', 'name', ''), get('task', 'tasks', 'title', ',project_id'), get('proposal', 'proposals', 'title', ',project_id,files'), get('event', 'events', 'title', ',project_id'), get('spec', 'specs', 'title', ',project_id,files'),
        get('note', 'project_notes', 'body', ',project_id'), get('survey', 'surveys', 'title', ',project_id')])
      return all.flat().sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)) as Trashed[]
    },
  })
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const act = async (name: string, r: Trashed, done: string) => {
    await run(async () => {
      const inside = name === 'purge_item' && r.type === 'project' ? ((await supabase.from('proposals').select('files').eq('project_id', r.id)).data ?? []).flatMap((p) => (p.files as SpecFile[]).map((f) => f.path)) : []
      await rpc(name, { p_type: r.type, p_id: r.id })
      if (name === 'purge_item') await dropFiles(r, inside)
    }, done)
    await qc.invalidateQueries()
  }
  // 完全に削除した仕様書と企画書の添付を、保存容量から取り除く。失敗しても削除そのものは済んでいる。
  const dropFiles = async (r: Trashed, inside: string[]) => {
    const specs = supabase.storage.from('spec-files')
    const paths = r.type === 'spec' ? r.files : r.type === 'project' ? (await specs.list(r.id, { limit: 1000 })).data?.map((f) => `${r.id}/${f.name}`) : []
    if (paths?.length) await specs.remove(paths)
    const drafts = r.type === 'proposal' ? r.files : inside
    if (drafts?.length) await supabase.storage.from('proposal-files').remove(drafts)
  }
  return (
    <>
      <p className="mb-3 text-sub">削除したデータは、完全に削除するまでここに残ります。削除したプロジェクトの中身は、プロジェクトを復元すると元に戻ります。</p>
      <div className="panel overflow-hidden">
        {!q.data.length ? <Empty>ゴミ箱は空です。</Empty> : <ul className="divide-y divide-line">{q.data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1 basis-52"><div className="line-clamp-2 font-medium break-words">{r.name}</div><div className="text-xs text-sub">{[ENTITY[r.type], projectName(r.project), `${fmtDateTime(r.deleted_at)} 削除`].filter(Boolean).join(' / ')}</div></div>
            <Button small icon={RotateCcw} busy={busy} onClick={() => void act('restore_item', r, '復元しました。')}>復元</Button>
            <Button small variant="danger" icon={Trash2} busy={busy} onClick={() => void confirm({ title: '完全に削除しますか？', body: `「${r.name}」${r.type === 'project' ? 'と、中のタスク・仕様書・企画書・予定・メモ・ホワイトボード・アンケート' : ''}を完全に削除します。元に戻せません。`, ok: '完全に削除', danger: true }).then((ok) => { if (ok) void act('purge_item', r, '完全に削除しました。') })}>完全に削除</Button>
          </li>
        ))}</ul>}
      </div>
    </>
  )
}

const LIMIT = { database: 500 * 1048576, files: 1024 * 1048576 }
const BUCKETS: Record<string, string> = { 'spec-files': '仕様書の添付', 'proposal-files': '企画書の添付', 'project-images': 'プロジェクトの画像', avatars: 'メンバーのアイコン' }
/** 無料プランの上限に対して、いまどこまで使っているか。代表者だけが見られる。 */
function UsageSection() {
  const q = useQuery({ queryKey: ['usage'], staleTime: 0, queryFn: () => rpc<{ database: number; files: Record<string, { size: number; count: number }> }>('storage_usage') })
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const files = Object.values(q.data.files).reduce((n, f) => n + f.size, 0)
  const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(import.meta.env.VITE_SUPABASE_URL ?? '')?.[1]
  const meter = (title: string, used: number, limit: number, what: string, advice: string) => {
    const pct = (used / limit) * 100
    const tone = pct >= 90 ? 'red' : pct >= 70 ? 'amber' : 'green'
    return (
      <Panel title={title} action={<Tag tone={tone} bold={pct >= 70}>{pct >= 90 ? '残りわずか' : pct >= 70 ? '注意' : '余裕あり'}</Tag>}>
        <div className="flex flex-wrap items-baseline justify-between gap-2"><span><span className="text-2xl font-bold tabular-nums">{fmtSize(limit - used)}</span><span className="ml-1.5 text-sub">使えます</span></span><span className="text-sm text-sub tabular-nums">{fmtSize(used)} / {fmtSize(limit)}（{pct < 0.1 ? '0.1%未満' : `${pct.toFixed(1)}%`}）</span></div>
        <div role="progressbar" aria-label={title} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className={cx('mt-2 h-2.5 overflow-hidden rounded-sm bg-hover', `tone-${tone}`)}><div className="h-full min-w-0.5 bg-(--tone)" style={{ width: `${Math.min(100, pct)}%` }} /></div>
        <p className="mt-3 text-xs text-sub">{what}</p>
        {pct >= 70 && <div className="mt-3"><Notice>{advice}</Notice></div>}
      </Panel>
    )
  }
  return (
    <div className="max-w-5xl space-y-5">
      <div className="grid items-start gap-5 md:grid-cols-2">
        {meter('文字のデータ', q.data.database, LIMIT.database, 'タスク、企画書、仕様書の本文、メモ、履歴など。何も登録していない状態でも、十数MBを使います。上限を超えると、新しく保存できなくなります。', '全データのバックアップを保存してから、ゴミ箱の中身や使わないプロジェクトを完全に削除してください。')}
        {meter('ファイル', files, LIMIT.files, '仕様書と企画書の添付、プロジェクトの画像、アイコン。上限を超えると、新しいファイルを追加できなくなります。', '大きな添付ファイルを減らすか、Google ドライブなどに置いてURLを書いてください。')}
      </div>
      <Panel title="ファイルの内訳" flush>
        <ul className="divide-y divide-line">{Object.entries(BUCKETS).map(([k, name]) => (
          <li key={k} className="flex items-center justify-between gap-3 px-4 py-2.5"><span>{name}</span><span className="text-sm text-sub tabular-nums">{q.data.files[k]?.count ?? 0}個 / {fmtSize(q.data.files[k]?.size ?? 0)}</span></li>
        ))}</ul>
      </Panel>
      <div className="flex flex-wrap items-center gap-3"><Button icon={RefreshCw} busy={q.isFetching} onClick={() => void q.refetch()}>最新の状態にする</Button>
        {ref && <a className="link text-sm underline" target="_blank" rel="noopener noreferrer" href={`https://supabase.com/dashboard/project/${ref}/settings/billing/usage`}>Supabaseで1か月の通信量を見る</a>}</div>
      <p className="text-xs text-sub">上限は、Supabaseの無料プランの値（データベース500 MB、ファイル1 GB）です。1か月の通信量（無料プランは5 GB）はこの画面では取得できないため、上のリンクから確認してください。無料プランのままなら、超えても料金は請求されません。</p>
    </div>
  )
}

function AppSection() {
  const desk = window.studioDesktop
  const u = useDesktopUpdate()
  const web = useWebUpdate()
  const url = import.meta.env.VITE_DOWNLOAD_URL as string | undefined
  const TEXT = { idle: '', checking: '更新を確認しています。', downloading: `新しいバージョンをダウンロードしています。${u.percent ?? 0}%`, ready: `バージョン ${u.version} の準備ができました。`, latest: '最新のバージョンです。', error: UPDATE_ERROR[u.reason ?? 'other'] }
  return (
    <div className="max-w-xl">
      <Panel title={desk ? 'Windows版' : 'Web版'}>
        <p>バージョン {desk?.version ?? __APP_VERSION__}</p>
        {desk ? (
          <div className="mt-4 space-y-3">
            <div role="status">{u.state === 'error' ? <Notice>{TEXT.error}</Notice> : <p className="text-sub">{TEXT[u.state]}</p>}</div>
            {u.state === 'downloading' && <Progress done={u.percent ?? 0} total={100} label="ダウンロードの進み具合" />}
            <div className="flex flex-wrap gap-2">
            {u.state === 'ready' ? <Button variant="primary" onClick={() => void desk.installUpdate()}>再起動して更新</Button>
              : <Button icon={RefreshCw} busy={u.state === 'checking' || u.state === 'downloading'} onClick={() => void desk.checkForUpdates()}>更新を確認</Button>}
              <Button icon={ExternalLink} onClick={() => void desk.openDownloadPage()}>配布ページを開く</Button>
            </div>
            <p className="text-xs text-sub">起動時と4時間ごとに自動で確認し、新しいバージョンがあればダウンロードします。「再起動して更新」を押すか、ソフトを閉じたときに入れ替わり、古いバージョンは自動で削除されます。</p>
          </div>
        ) : <div className="mt-4 space-y-3">
          <p role="status" className="text-sub">{web ? '新しいバージョンが公開されています。' : '新しいバージョンが公開されると、画面の上でお知らせします。'}</p>
          {web && <Button variant="primary" onClick={() => location.reload()}>読み込み直して更新</Button>}
          {url && /^https:\/\//.test(url) && <p><a className="link" href={url} target="_blank" rel="noreferrer">Windows版をダウンロード</a></p>}
        </div>}
      </Panel>
    </div>
  )
}
