import { useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Tags, UserX } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { fieldIcon } from '../lib/fieldIcons'
import { useDirectory } from '../auth'
import { ActivityList } from '../components/activity'
import { TaskRows } from '../components/tasks'
import { Avatar, Button, CheckList, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Panel, SearchBox, Select, Tag, useAction, useFeedback } from '../components/ui'
import { useLoginIds, useProfiles, useTasks } from '../lib/data'
import { dateOf, fmtDate } from '../lib/date'
import { ACCOUNT_STATUS } from '../lib/labels'
import { adminMembers, rpc } from '../lib/supabase'
import type { Profile, Role } from '../lib/types'

const ROLES = { member: '一般メンバー', admin: '代表者' }
// 読み間違えやすい文字(0 O 1 l I)を除いた初期パスワード
function makePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const out: string[] = []
  while (out.length < 14) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < 220 && out.length < 14) out.push(chars[n % 55])
  return out.join('')
}

export function Members() {
  const { me, active, projects, fields, fieldName } = useDirectory()
  const q = useProfiles()
  const logins = useLoginIds(me.admin).data
  const [text, setText] = useState('')
  const [field, setField] = useState('')
  const [adding, setAdding] = useState(false)
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const rows = active.filter((p) => (!field || p.member_fields.some((f) => f.field_id === field)) && `${p.name} ${p.title} ${logins?.get(p.id) ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()))
  const th = 'px-4 py-2 text-left text-xs font-medium whitespace-nowrap text-sub'
  return (
    <>
      <PageHeader title="メンバー" sub={`${active.length}人`}>{me.admin && <Link to="/settings?tab=fields"><Button icon={Tags} tabIndex={-1}>担当分野を管理</Button></Link>}{me.admin && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>メンバーを登録</Button>}</PageHeader>
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox className="w-full md:w-64" label="名前・役職で検索" value={text} onChange={setText} />
        <Select className="md:w-auto" label="担当分野" empty="全分野" options={fields} value={field} onChange={setField} />
      </div>
      <div className="panel overflow-hidden">
        {!rows.length && <Empty>条件に合うメンバーはいません。</Empty>}
        {rows.length > 0 && <table className="w-full max-md:block">
          <thead className="border-b border-line bg-muted max-md:sr-only"><tr><th className={th}>名前</th>{me.admin && <th className={th}>ログインID</th>}<th className={th}>担当分野</th><th className={th}>参加プロジェクト</th><th className={th}>権限</th><th className={th}>状態</th></tr></thead>
          <tbody className="divide-y divide-line max-md:block">
            {rows.map((p) => {
              const joined = projects.filter((x) => x.project_members.some((m) => m.profile_id === p.id))
              return (
                <tr key={p.id} className="hover:bg-muted max-md:block max-md:space-y-1 max-md:px-4 max-md:py-3 md:[&>td]:px-4 md:[&>td]:py-2.5">
                  <td className="max-md:block"><div className="flex items-center gap-3"><Avatar profile={p} size={34} /><div className="min-w-0"><Link to={`/members/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{p.title && <div className="text-xs text-sub">{p.title}</div>}</div></div></td>
                  {me.admin && <td className="text-xs max-md:block"><span className="text-sub md:hidden">ログインID: </span>{logins?.get(p.id)}</td>}
                  <td className="max-md:block"><div className="flex flex-wrap gap-1">{p.member_fields.map((f) => <Tag key={f.field_id} icon={fieldIcon(fields.find((x) => x.id === f.field_id)?.icon)}>{fieldName(f.field_id)}</Tag>)}</div></td>
                  <td className="max-w-72 text-xs max-md:block">{joined.map((x) => x.name).join('、') || <span className="text-sub">参加プロジェクトなし</span>}</td>
                  <td className="text-xs whitespace-nowrap max-md:mr-3 max-md:inline-block">{ROLES[p.role]}</td>
                  <td className="text-xs whitespace-nowrap max-md:inline-block"><Tag tone={p.status === 'active' ? 'green' : 'gray'}>{ACCOUNT_STATUS[p.status]}</Tag></td>
                </tr>
              )
            })}
          </tbody>
        </table>}
      </div>
      {adding && <MemberForm onClose={() => setAdding(false)} />}
    </>
  )
}

function Issued({ login, password, title, onClose }: { login: string; password: string; title: string; onClose: () => void }) {
  const { toast, fail } = useFeedback()
  const text = `I-TO\nURL: ${window.studioDesktop ? '（Web版のURLを追記）' : location.origin}\nログインID: ${login}\n初期パスワード: ${password}`
  return (
    <Modal title={title} onClose={onClose} footer={<><Button icon={Copy} onClick={() => void navigator.clipboard.writeText(text).then(() => toast('コピーしました。'), fail)}>案内文をコピー</Button><Button variant="primary" onClick={onClose}>閉じる</Button></>}>
      <Notice>パスワードはこの画面でしか表示されません。閉じる前に本人へ伝えてください。</Notice>
      <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-y-2"><dt className="text-sub">ログインID</dt><dd className="font-mono break-all select-all">{login}</dd><dt className="text-sub">初期パスワード</dt><dd className="font-mono break-all select-all">{password}</dd></dl>
      <p className="mt-4 text-xs text-sub">本人が最初にログインしたとき、新しいパスワードへの変更を求めます。</p>
    </Modal>
  )
}

function MemberForm({ member: p, login: current = '', onClose }: { member?: Profile; login?: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { projects, fields } = useDirectory()
  const [run, busy] = useAction()
  const [login, setLogin] = useState(current)
  const [password, setPassword] = useState(makePassword)
  const [issued, setIssued] = useState(false)
  const [f, setF] = useState({
    name: p?.name ?? '', title: p?.title ?? '', role: (p?.role ?? 'member') as Role, field_ids: p?.member_fields.map((x) => x.field_id) ?? [],
    project_ids: p ? projects.filter((x) => x.project_members.some((m) => m.profile_id === p.id)).map((x) => x.id) : [],
  })
  const set = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }))
  const save = async () => {
    const id = login.trim().toLowerCase()
    const ok = await run(async () => {
      if (p) {
        if (id !== current) await adminMembers({ action: 'set_login', id: p.id, login_id: id })
        await rpc('update_member', { p_id: p.id, p_version: p.version, p_data: f })
      } else await adminMembers({ action: 'create', login_id: id, password, data: f })
    }, p ? 'メンバー情報を保存しました。' : 'メンバーを登録しました。')
    await Promise.all(['profiles', 'login-ids', 'projects', 'me'].map((k) => qc.invalidateQueries({ queryKey: [k] })))
    if (!ok) return
    if (p) onClose()
    else setIssued(true)
  }
  if (issued) return <Issued title="メンバーを登録しました" login={login.trim().toLowerCase()} password={password} onClose={onClose} />
  return (
    <Modal wide title={p ? 'メンバー情報を編集' : 'メンバーを登録'} onClose={onClose} onSubmit={() => void save()} footer={<><Button onClick={onClose}>キャンセル</Button><Button type="submit" variant="primary" busy={busy}>{p ? '保存' : '登録'}</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="メンバー名" required><input className="input" required maxLength={60} autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="役職・役割"><input className="input" maxLength={60} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="ログインID" required hint="半角英小文字・数字と . _ - の3〜32文字"><input className="input" required autoCapitalize="none" autoComplete="off" spellCheck={false} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}" value={login} onChange={(e) => setLogin(e.target.value)} /></Field>
        <Field label="権限" hint="代表者は、すべてのプロジェクトとメンバーを管理できます"><Select value={f.role} options={ROLES} onChange={(v) => set({ role: v })} /></Field>
        {!p && <div className="md:col-span-2"><Field label="初期パスワード" required hint="10文字以上"><span className="flex gap-2"><input className="input font-mono" required minLength={10} maxLength={72} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /><Button icon={RefreshCw} onClick={() => setPassword(makePassword())}>作り直す</Button></span></Field></div>}
        <div><div className="mb-1 text-xs font-medium text-sub">担当分野（複数選択可）</div><CheckList label="担当分野" options={fields} value={f.field_ids} onChange={(v) => set({ field_ids: v })} /></div>
        <div><div className="mb-1 text-xs font-medium text-sub">参加プロジェクト（複数選択可）</div><CheckList label="参加プロジェクト" options={projects} value={f.project_ids} onChange={(v) => set({ project_ids: v })} empty="プロジェクトがありません" /></div>
      </div>
    </Modal>
  )
}

export function MemberPage() {
  const { memberId } = useParams()
  const { me, profiles, projects, fields, fieldName } = useDirectory()
  const q = useProfiles()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const login = useLoginIds(me.admin || me.id === memberId).data?.get(memberId!)
  const tasks = (useTasks().data ?? []).filter((t) => t.status !== 'done' && t.assignees.some((a) => a.profile_id === memberId)).sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  const [editing, setEditing] = useState(false)
  const [reset, setReset] = useState('')
  if (q.isPending) return <Loading />
  const p = profiles.find((x) => x.id === memberId)
  if (!p) return <div className="panel"><Empty action={<Link className="link" to="/members">メンバー一覧へ</Link>}>メンバーが見つかりません。</Empty></div>
  const joined = projects.filter((x) => x.project_members.some((m) => m.profile_id === p.id))
  const act = async (action: string, done: string) => { const ok = await run(() => adminMembers({ action, id: p.id }), done); await qc.invalidateQueries(); return ok }
  const suspend = async () => {
    if (await confirm({ title: 'アカウントを停止しますか？', body: `${p.name}さんはすぐに利用できなくなります。担当タスクなどのデータは残り、いつでも再開できます。`, ok: '停止', danger: true })) await act('suspend', 'アカウントを停止しました。')
  }
  const remove = async () => {
    if (await confirm({ title: 'アカウントを削除しますか？', body: `${p.name}さんのアカウントを削除し、プロジェクトの参加とタスクの担当を外します。元に戻せません。履歴に残る氏名は消えません。`, ok: '削除', danger: true }) && await act('delete', 'アカウントを削除しました。')) void nav('/members')
  }
  const reissue = async () => {
    if (!(await confirm({ title: 'パスワードを再発行しますか？', body: `${p.name}さんのいまのパスワードは使えなくなります。`, ok: '再発行' }))) return
    const next = makePassword()
    if (await run(() => adminMembers({ action: 'reset_password', id: p.id, password: next }), 'パスワードを再発行しました。')) setReset(next)
  }
  const manage = me.admin && p.status !== 'deleted'
  return (
    <>
      <PageHeader title={<span className="flex items-center gap-3"><Avatar profile={p} size={48} />{p.name}</span>} sub={p.title}>
        {manage && <Button icon={KeyRound} busy={busy} onClick={() => void reissue()}>パスワード再発行</Button>}
        {manage && <Button variant="primary" icon={Pencil} onClick={() => setEditing(true)}>編集</Button>}
      </PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[21rem_1fr]">
        <div className="space-y-5">
          <Panel title="メンバー情報">
            <dl className="grid grid-cols-[6.5rem_1fr] gap-y-2">
              {login && <><dt className="text-sub">ログインID</dt><dd className="break-all">{login}</dd></>}
              <dt className="text-sub">権限</dt><dd>{ROLES[p.role]}</dd><dt className="text-sub">状態</dt><dd>{ACCOUNT_STATUS[p.status]}</dd>
              <dt className="text-sub">担当分野</dt><dd className="flex flex-wrap gap-1">{p.member_fields.map((f) => <Tag key={f.field_id} icon={fieldIcon(fields.find((x) => x.id === f.field_id)?.icon)}>{fieldName(f.field_id)}</Tag>)}</dd>
              <dt className="text-sub">登録日</dt><dd className="tabular-nums">{fmtDate(dateOf(p.created_at))}</dd>
            </dl>
          </Panel>
          <Panel title="参加プロジェクト" flush>{!joined.length ? <Empty>参加プロジェクトはありません。</Empty> : <ul className="divide-y divide-line">{joined.map((x) => <li key={x.id}><Link to={`/projects/${x.id}`} className="flex justify-between gap-3 px-4 py-2 hover:bg-muted"><span className="min-w-0 break-words">{x.name}</span><span className="shrink-0 text-xs text-sub">{x.project_members.find((m) => m.profile_id === p.id)?.role === 'lead' ? '責任者' : 'メンバー'}</span></Link></li>)}</ul>}</Panel>
          {manage && p.id !== me.id && <Panel title="アカウントの停止・削除"><div className="flex flex-wrap gap-2">
            {p.status === 'active' ? <Button icon={UserX} busy={busy} onClick={() => void suspend()}>停止</Button> : <Button busy={busy} onClick={() => void act('resume', 'アカウントを再開しました。')}>再開</Button>}
            <Button variant="danger" busy={busy} onClick={() => void remove()}>削除</Button></div></Panel>}
        </div>
        <div className="min-w-0 space-y-5">
          <Panel title={`担当中のタスク（${tasks.length}件）`} flush><TaskRows tasks={tasks.slice(0, 15)} showProject empty="担当中のタスクはありません。" /></Panel>
          <Panel title="作業履歴" flush><ActivityList filter={{ actor: p.id }} size={20} /></Panel>
        </div>
      </div>
      {editing && <MemberForm member={p} login={login} onClose={() => setEditing(false)} />}
      {reset && <Issued title="新しい初期パスワード" login={login ?? ''} password={reset} onClose={() => setReset('')} />}
    </>
  )
}
