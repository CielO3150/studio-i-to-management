// ローカルの Supabase(npx supabase start)に対して、権限・分離・業務ルールを確認する。
// 実行: npm run test:backend
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { beforeAll, describe, expect, it } from 'vitest'

const env = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)![0],
)
if (!/127\.0\.0\.1|localhost/.test(env.API_URL)) throw new Error('ローカル環境以外では実行しません。')
const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
const service = createClient(env.API_URL, env.SECRET_KEY, noSession)
const PW = 'Correct-Horse-1'
const run = Date.now().toString(36)
const email = (id: string) => `${id}@studio.internal`

async function login(id: string, password = PW) {
  const c = createClient(env.API_URL, env.PUBLISHABLE_KEY, noSession)
  const { error } = await c.auth.signInWithPassword({ email: email(id), password })
  if (error) throw error
  await c.realtime.setAuth()
  return c
}
const ok = async <T>(q: PromiseLike<{ data: T | null; error: any }>): Promise<NonNullable<T>> => {
  const { data, error } = await q
  if (error) throw new Error(`${error.code} ${error.message}`)
  return data as NonNullable<T>
}
const denied = async (q: PromiseLike<{ error: any }>, code: string | RegExp) => {
  const { error } = await q
  expect(error, '拒否されるはずの操作が成功した').toBeTruthy()
  expect(error.code).toMatch(code)
  return error.message as string
}
async function members(c: SupabaseClient, body: object) {
  const token = (await c.auth.getSession()).data.session?.access_token
  const r = await fetch(`${env.FUNCTIONS_URL}/admin-members`, {
    method: 'POST',
    headers: { apikey: env.PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: r.status, body: await r.json() }
}

let admin: SupabaseClient, a: SupabaseClient, b: SupabaseClient, lead: SupabaseClient
const id: Record<string, string> = {}
let P1: string, P2: string
const task = async (c: SupabaseClient, data: object, i: string | null = null, v: number | null = null) =>
  ok<any>(c.rpc('save_task', { p_id: i, p_version: v, p_data: data }))
const newTask = async (c: SupabaseClient, project: string, title: string, more: object = {}) =>
  (await task(c, { project_id: project, title, field_id: 'design', ...more })).id as string
const row = async (c: SupabaseClient, table: string, i: string) => ok<any>(c.from(table).select('*').eq('id', i).maybeSingle())

beforeAll(async () => {
  const { data: existing } = await service.auth.admin.listUsers({ perPage: 1000 })
  if (!existing.users.some((u) => u.email === email('owner'))) {
    await service.auth.admin.createUser({ email: email('owner'), password: PW, email_confirm: true })
    await ok(service.rpc('bootstrap_admin', { p_email: email('owner'), p_name: '代表 太郎' }))
  }
  admin = await login('owner')
  id.owner = (await admin.auth.getUser()).data.user!.id
  for (const n of ['a', 'b', 'lead']) {
    const r = await members(admin, { action: 'create', login_id: `${n}-${run}`, password: PW, data: { name: `メンバー${n}`, field_ids: ['design', 'sound'] } })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    id[n] = r.body.id
  }
  P1 = (await ok<any>(admin.rpc('save_project', { p_id: null, p_version: null, p_data: { name: `作品1 ${run}`, members: [{ id: id.a, role: 'member' }, { id: id.lead, role: 'lead' }] } }))).id
  P2 = (await ok<any>(admin.rpc('save_project', { p_id: null, p_version: null, p_data: { name: `作品2 ${run}`, members: [{ id: id.b, role: 'member' }] } }))).id
  a = await login(`a-${run}`); b = await login(`b-${run}`); lead = await login(`lead-${run}`)
}, 60000)

describe('認証とアカウント', () => {
  it('間違ったパスワードと未登録IDではログインできない', async () => {
    await expect(login(`a-${run}`, 'wrong-password')).rejects.toThrow()
    await expect(login('nobody-here')).rejects.toThrow()
  })
  it('自分で新規登録できない', async () => {
    const c = createClient(env.API_URL, env.PUBLISHABLE_KEY, noSession)
    const { error } = await c.auth.signUp({ email: email(`self-${run}`), password: PW })
    expect(error).toBeTruthy()
  })
  it('ログアウト後と未ログインでは何も取得できない', async () => {
    const c = await login(`a-${run}`)
    await c.auth.signOut({ scope: 'local' })
    for (const t of ['profiles', 'projects', 'tasks', 'proposals', 'activity_logs']) {
      const { data, error } = await c.from(t).select('*')
      expect(error?.code ?? data?.length, t).toBe('42501')
    }
    await denied(c.rpc('save_project', { p_id: null, p_version: null, p_data: { name: 'x' } }), '42501')
  })
  it('一般メンバーはアカウント管理を使えない', async () => {
    expect((await members(a, { action: 'create', login_id: `x-${run}`, password: PW, data: { name: 'x' } })).status).toBe(403)
    expect((await members(a, { action: 'reset_password', id: id.owner, password: PW })).status).toBe(403)
    await denied(a.rpc('update_member', { p_id: id.a, p_version: 1, p_data: { role: 'admin' } }), 'PT403')
    await denied(a.rpc('register_member', { p_id: crypto.randomUUID(), p_login_id: 'zzz', p_data: { name: 'x', role: 'admin' } }), 'PT403')
    await denied(a.rpc('set_member_status', { p_id: id.b, p_status: 'suspended' }), 'PT403')
    await denied(a.rpc('export_backup'), 'PT403')
    await denied(a.rpc('import_backup', { p_backup: {} }), 'PT403')
    await denied(a.rpc('bootstrap_admin', { p_email: 'a', p_name: 'a' }), '42501')
  })
  it('ログインIDは本人と代表者だけが見られる', async () => {
    expect((await ok<any[]>(a.from('member_accounts').select('*'))).map((x) => x.profile_id)).toEqual([id.a])
    expect((await ok<any[]>(admin.from('member_accounts').select('*'))).length).toBeGreaterThan(3)
  })
  it('重複するログインIDと弱い入力は拒否し、認証ユーザーを残さない', async () => {
    expect((await members(admin, { action: 'create', login_id: `a-${run}`, password: PW, data: { name: 'x' } })).status).toBe(409)
    expect((await members(admin, { action: 'create', login_id: 'あ', password: PW, data: { name: 'x' } })).status).toBe(422)
    expect((await members(admin, { action: 'create', login_id: `n-${run}`, password: PW, data: { name: '' } })).status).toBe(400)
    const { data } = await service.auth.admin.listUsers({ perPage: 1000 })
    expect(data.users.some((u) => u.email === email(`n-${run}`))).toBe(false)
  })
  it('停止すると発行済みのセッションも即座に使えなくなり、再開と削除ができる', async () => {
    const r = await members(admin, { action: 'create', login_id: `s-${run}`, password: PW, data: { name: '停止対象', project_ids: [P1] } })
    const s = await login(`s-${run}`)
    expect((await ok<any[]>(s.from('projects').select('id'))).length).toBe(1)
    expect((await members(admin, { action: 'suspend', id: r.body.id })).status).toBe(200)
    expect(await ok<any[]>(s.from('projects').select('id'))).toEqual([])
    expect(await ok<any[]>(s.from('profiles').select('id'))).toEqual([])
    await denied(s.rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: P1, title: 'x', field_id: 'pr' } }), 'PT401')
    await expect(login(`s-${run}`)).rejects.toThrow()
    expect((await members(admin, { action: 'resume', id: r.body.id })).status).toBe(200)
    await login(`s-${run}`)
    expect((await members(admin, { action: 'set_login', id: r.body.id, login_id: `s2-${run}` })).status).toBe(200)
    await expect(login(`s-${run}`)).rejects.toThrow()
    expect((await members(admin, { action: 'reset_password', id: r.body.id, password: 'Another-Pass-22' })).status).toBe(200)
    await login(`s2-${run}`, 'Another-Pass-22')
    expect((await members(admin, { action: 'delete', id: r.body.id })).status).toBe(200)
    await expect(login(`s2-${run}`, 'Another-Pass-22')).rejects.toThrow()
    expect((await row(admin, 'profiles', r.body.id)).status).toBe('deleted')
  })
  it('最後の代表者は降格も停止もできない', async () => {
    const me = await row(admin, 'profiles', id.owner)
    await denied(admin.rpc('update_member', { p_id: id.owner, p_version: me.version, p_data: { role: 'member' } }), 'PT422')
    expect((await members(admin, { action: 'suspend', id: id.owner })).status).toBe(422)
  })
  it('本人がパスワードを変更できる', async () => {
    const r = await members(admin, { action: 'create', login_id: `pw-${run}`, password: PW, data: { name: '変更' } })
    const c = await login(`pw-${run}`)
    expect((await ok<any[]>(c.from('member_accounts').select('*')))[0].must_change_password).toBe(true)
    expect((await c.auth.updateUser({ password: 'Brand-New-Pass-9' })).error).toBeNull()
    await ok(c.rpc('password_changed').then((x) => ({ data: true, error: x.error })))
    await login(`pw-${run}`, 'Brand-New-Pass-9')
    await members(admin, { action: 'delete', id: r.body.id })
  })
})

describe('プロジェクトの分離', () => {
  it('参加していないプロジェクトのデータは一切見えない', async () => {
    const t = await newTask(b, P2, '秘密のタスク', { assignee_ids: [id.b] })
    await ok(b.rpc('save_event', { p_id: null, p_version: null, p_data: { project_id: P2, title: '秘密の会議', starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-01-10T01:00:00Z', attendee_ids: [id.b] } }))
    const pr = (await ok<any>(b.rpc('save_proposal', { p_id: null, p_version: null, p_data: { project_id: P2, title: '秘密の企画' } }))).id
    expect((await ok<any[]>(a.from('projects').select('id'))).map((p) => p.id)).toEqual([P1])
    for (const table of ['tasks', 'task_assignees', 'events', 'proposals', 'project_members', 'activity_logs', 'task_dependencies'])
      expect(await ok<any[]>(a.from(table).select('*').eq('project_id', P2)), table).toEqual([])
    expect(await ok<any[]>(a.from('proposal_versions').select('*').eq('proposal_id', pr))).toEqual([])
    expect((await a.from('event_attendees').select('*').eq('profile_id', id.b)).data).toEqual([])
    await denied(a.rpc('save_task', { p_id: t, p_version: 1, p_data: { title: '改ざん' } }), 'PT404')
    await denied(a.rpc('delete_task', { p_id: t }), 'PT404')
    await denied(a.rpc('duplicate_task', { p_id: t }), 'PT404')
    await denied(a.rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: P2, title: 'x', field_id: 'pr' } }), 'PT403')
    await denied(a.rpc('duplicate_proposal', { p_id: pr }), 'PT404')
    await denied(a.rpc('save_proposal', { p_id: null, p_version: null, p_data: { project_id: P2, title: 'x' } }), 'PT403')
    await denied(a.rpc('save_event', { p_id: null, p_version: null, p_data: { project_id: P2, title: 'x', starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-01-10T01:00:00Z' } }), 'PT403')
  })
  it('テーブルへの直接の書き込みは代表者でもできない', async () => {
    for (const c of [a, admin]) {
      await denied(c.from('profiles').update({ role: 'admin' }).eq('id', id.a), '42501')
      await denied(c.from('project_members').insert({ project_id: P2, profile_id: id.a }), '42501')
      await denied(c.from('tasks').delete().eq('project_id', P1), '42501')
      await denied(c.from('activity_logs').delete().gt('id', 0), '42501')
      await denied(c.from('activity_logs').update({ action: 'x' }).gt('id', 0), '42501')
      await denied(c.from('notifications').insert({ profile_id: id.b, type: 'x', title: 'x' }), '42501')
    }
  })
  it('プロジェクトの作成・削除は代表者、情報変更は責任者まで', async () => {
    await denied(lead.rpc('save_project', { p_id: null, p_version: null, p_data: { name: 'x' } }), 'PT403')
    const p = await row(a, 'projects', P1)
    await denied(a.rpc('save_project', { p_id: P1, p_version: p.version, p_data: { name: 'x' } }), 'PT403')
    await denied(lead.rpc('delete_project', { p_id: P1 }), 'PT403')
    await ok(lead.rpc('save_project', { p_id: P1, p_version: p.version, p_data: { status: 'developing', platforms: ['PC', 'Switch'] } }))
    expect((await row(a, 'projects', P1)).status).toBe('developing')
  })
  it('画像は責任者だけが登録でき、参加者だけが見られる', async () => {
    const png = new Blob([Uint8Array.from([137, 80, 78, 71])], { type: 'image/png' })
    const path = `${P1}/${crypto.randomUUID()}.png`
    expect((await a.storage.from('project-images').upload(path, png)).error).toBeTruthy()
    expect((await lead.storage.from('project-images').upload(path, png)).error).toBeNull()
    expect((await a.storage.from('project-images').createSignedUrl(path, 60)).data?.signedUrl).toBeTruthy()
    expect((await b.storage.from('project-images').createSignedUrl(path, 60)).error).toBeTruthy()
    expect((await b.storage.from('project-images').upload(`${P1}/x.png`, png)).error).toBeTruthy()
  })
  it('参加を外すと見えなくなり、担当からも外れる', async () => {
    const r = await members(admin, { action: 'create', login_id: `m-${run}`, password: PW, data: { name: '一時参加', project_ids: [P1] } })
    const m = await login(`m-${run}`)
    const t = await newTask(m, P1, '一時担当', { assignee_ids: [r.body.id] })
    const p = await row(admin, 'projects', P1)
    await ok(admin.rpc('save_project', { p_id: P1, p_version: p.version, p_data: { members: [{ id: id.a, role: 'member' }, { id: id.lead, role: 'lead' }] } }))
    expect(await ok<any[]>(m.from('tasks').select('id'))).toEqual([])
    expect(await ok<any[]>(admin.from('task_assignees').select('*').eq('task_id', t))).toEqual([])
    await members(admin, { action: 'delete', id: r.body.id })
  })
})

describe('タスク', () => {
  it('作成・更新・複製・削除と担当者設定ができ、履歴が残る', async () => {
    const t = await newTask(a, P1, 'キャラクター立ち絵', { assignee_ids: [id.a, id.lead], due_date: '2027-02-01', priority: 'high' })
    await task(a, { status: 'in_progress', due_date: '2027-02-05', title: '立ち絵 改', assignee_ids: [id.a] }, t, 1)
    const r = await row(a, 'tasks', t)
    expect(r).toMatchObject({ status: 'in_progress', due_date: '2027-02-05', version: 2, created_by: id.a })
    const logs = await ok<any[]>(a.from('activity_logs').select('*').eq('entity_id', t).order('id'))
    expect(logs.map((l) => l.action)).toEqual(['created', 'status_changed', 'assignees_changed', 'due_changed', 'updated'])
    expect(logs[1]).toMatchObject({ actor_id: id.a, before_data: { status: 'todo' }, after_data: { status: 'in_progress' } })
    expect(logs[4]).toMatchObject({ before_data: { title: 'キャラクター立ち絵' }, after_data: { title: '立ち絵 改' } })
    const copy = await ok<string>(a.rpc('duplicate_task', { p_id: t }))
    expect(await row(a, 'tasks', copy)).toMatchObject({ title: '立ち絵 改（コピー）', status: 'todo' })
    await a.rpc('delete_task', { p_id: copy })
    expect((await a.from('tasks').select('id').eq('id', copy)).data).toEqual([])
    expect((await row(admin, 'tasks', copy)).deleted_at).toBeTruthy()
  })
  it('担当でも作成者でもないタスクは更新・削除できない', async () => {
    const t = await newTask(lead, P1, '責任者のタスク')
    await denied(a.rpc('save_task', { p_id: t, p_version: 1, p_data: { status: 'done' } }), 'PT403')
    await denied(a.rpc('delete_task', { p_id: t }), 'PT403')
    await task(lead, { assignee_ids: [id.a] }, t, 1)
    await task(a, { status: 'done' }, t, 2)
    expect((await row(a, 'tasks', t)).completed_at).toBeTruthy()
    await denied(a.rpc('delete_task', { p_id: t }), 'PT403')
  })
  it('古い画面からの上書きを拒否する', async () => {
    const t = await newTask(a, P1, '同時編集')
    const both = await Promise.all([1, 2].map((n) => a.rpc('save_task', { p_id: t, p_version: 1, p_data: { title: `版${n}` } })))
    expect(both.filter((r) => !r.error).length).toBe(1)
    expect(both.find((r) => r.error)!.error!.code).toBe('PT409')
  })
  it('不正な入力を拒否し、SQLやHTMLはただの文字として保存する', async () => {
    const make = (d: object) => a.rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: P1, field_id: 'pr', title: 'x', ...d } })
    await denied(make({ title: '  ' }), 'PT422')
    await denied(make({ title: 'あ'.repeat(201) }), '23514')
    await denied(make({ status: 'hacked' }), '22P02')
    await denied(make({ field_id: 'none' }), '23503')
    await denied(make({ assignee_ids: [id.b] }), 'PT422')
    await denied(make({ start_date: '2027-02-02', due_date: '2027-02-01' }), 'PT422')
    const evil = `'); drop table tasks; -- <script>alert(1)</script>`
    const t = await newTask(a, P1, evil)
    expect((await row(a, 'tasks', t)).title).toBe(evil)
  })
})

describe('依存関係', () => {
  it('複数の前提を設定でき、循環と他プロジェクトの参照を防ぐ', async () => {
    const [x, y, z] = await Promise.all(['仕様', '素材', '実装'].map((n) => newTask(a, P1, n)))
    await task(a, { depends_on_ids: [x] }, y, 1)
    await task(a, { depends_on_ids: [x, y] }, z, 1)
    expect((await ok<any[]>(a.from('task_dependencies').select('*').eq('task_id', z))).length).toBe(2)
    expect(await denied(a.rpc('save_task', { p_id: x, p_version: 1, p_data: { depends_on_ids: [z] } }), 'PT422')).toContain('循環')
    await denied(a.rpc('save_task', { p_id: x, p_version: 1, p_data: { depends_on_ids: [x] } }), 'PT422')
    const other = await newTask(admin, P2, '別作品')
    await denied(a.rpc('save_task', { p_id: x, p_version: 1, p_data: { depends_on_ids: [other] } }), 'PT422')
    await task(a, { status: 'done' }, y, 2)
    expect((await row(a, 'tasks', x)).status).toBe('todo')
    expect((await row(a, 'tasks', z)).status).toBe('todo')
  })
  it('同時に逆向きの依存を登録しても循環しない', async () => {
    for (let i = 0; i < 5; i++) {
      const [x, y] = await Promise.all([newTask(a, P1, `同時x${i}`), newTask(lead, P1, `同時y${i}`)])
      const r = await Promise.all([
        lead.rpc('save_task', { p_id: x, p_version: 1, p_data: { depends_on_ids: [y] } }),
        lead.rpc('save_task', { p_id: y, p_version: 1, p_data: { depends_on_ids: [x] } }),
      ])
      expect(r.filter((q) => !q.error).length).toBe(1)
    }
  })
  it('削除しても残りは壊れず、復元すると依存関係も戻る', async () => {
    const x = await newTask(a, P1, '前提'); const y = await newTask(a, P1, '後続', { depends_on_ids: [x] })
    await a.rpc('delete_task', { p_id: x })
    await task(a, { title: '後続2', depends_on_ids: [] }, y, 1)
    await denied(a.rpc('restore_item', { p_type: 'task', p_id: x }), 'PT403')
    await admin.rpc('restore_item', { p_type: 'task', p_id: x })
    expect((await ok<any[]>(a.from('task_dependencies').select('*').eq('task_id', y))).length).toBe(1)
    await admin.rpc('delete_task', { p_id: x })
    await ok(admin.rpc('purge_item', { p_type: 'task', p_id: x }).then((r) => ({ data: true, error: r.error })))
    expect(await ok<any[]>(a.from('task_dependencies').select('*').eq('task_id', y))).toEqual([])
  })
})

describe('予定', () => {
  it('全体の予定は代表者だけが作れ、全員に見える', async () => {
    const d = { title: '全体会議', type: 'meeting', all_day: false, starts_at: '2027-01-05T01:00:00Z', ends_at: '2027-01-05T02:00:00Z' }
    await denied(a.rpc('save_event', { p_id: null, p_version: null, p_data: d }), 'PT403')
    const e = (await ok<any>(admin.rpc('save_event', { p_id: null, p_version: null, p_data: d }))).id
    expect((await row(a, 'events', e)).title).toBe('全体会議')
    await denied(a.rpc('save_event', { p_id: e, p_version: 1, p_data: { title: 'x' } }), 'PT403')
    await denied(a.rpc('delete_event', { p_id: e }), 'PT403')
    await ok(admin.rpc('save_event', { p_id: e, p_version: 1, p_data: { starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T02:00:00Z' } }))
    expect((await row(b, 'events', e)).starts_at).toContain('2027-01-06')
  })
})

describe('企画書', () => {
  const save = (c: SupabaseClient, i: string | null, v: number | null, d: object) => c.rpc('save_proposal', { p_id: i, p_version: v, p_data: d })
  it('作成から提出・修正依頼・再提出・承認までと変更履歴', async () => {
    const p = (await ok<any>(save(a, null, null, { project_id: P1, title: '新ステージ', content: { overview: '概要' } }))).id
    await ok(save(a, p, 1, { content: { overview: '概要2', budget: '0円' } }))
    await denied(save(lead, p, 2, { title: 'x' }), 'PT403')
    await a.rpc('submit_proposal', { p_id: p, p_version: 2, p_submit: true })
    await denied(save(a, p, 3, { title: 'x' }), 'PT403')
    await denied(a.rpc('review_proposal', { p_id: p, p_version: 3, p_action: 'approved', p_comment: '' }), 'PT403')
    await denied(admin.rpc('review_proposal', { p_id: p, p_version: 3, p_action: 'revision_requested', p_comment: ' ' }), 'PT422')
    await admin.rpc('review_proposal', { p_id: p, p_version: 3, p_action: 'revision_requested', p_comment: '予算を詳しく' })
    expect((await row(a, 'proposals', p)).status).toBe('revision_requested')
    expect((await ok<any[]>(a.from('proposal_reviews').select('*').eq('proposal_id', p)))[0].comment).toBe('予算を詳しく')
    await ok(save(a, p, 4, { content: { overview: '概要2', budget: '10万円' } }))
    await a.rpc('submit_proposal', { p_id: p, p_version: 5, p_submit: true })
    await admin.rpc('review_proposal', { p_id: p, p_version: 6, p_action: 'approved', p_comment: '' })
    expect((await row(a, 'proposals', p)).status).toBe('approved')
    expect((await ok<any[]>(a.from('proposal_versions').select('*').eq('proposal_id', p))).length).toBe(3)
    expect(await ok<any[]>(a.from('notifications').select('*').eq('proposal_id', p))).toEqual([]) // 企画書は通知しない
    await denied(a.rpc('delete_proposal', { p_id: p }), 'PT403')
  })
  it('新規企画は作成者と代表者だけに見え、未知の項目は拒否する', async () => {
    const p = (await ok<any>(save(a, null, null, { title: '次回作' }))).id
    expect((await lead.from('proposals').select('id').eq('id', p)).data).toEqual([])
    expect((await row(admin, 'proposals', p)).title).toBe('次回作')
    await denied(save(a, p, 1, { content: { evil: 'x' } }), 'PT422')
  })
})

describe('通知', () => {
  it('正しい人にだけ届き、既読を管理できる', async () => {
    const today = new Date(Date.now() + 9 * 3600e3 + 86400e3).toISOString().slice(0, 10)
    const t = await newTask(lead, P1, '通知テスト', { assignee_ids: [id.a, id.lead], due_date: today })
    const of = async (c: SupabaseClient) => (await ok<any[]>(c.from('notifications').select('*').eq('task_id', t).order('created_at'))).map((n) => n.type)
    expect(await of(a)).toEqual(['task_assigned'])
    expect((await ok<any[]>(a.from('notifications').select('body').eq('type', 'task_assigned').order('created_at', { ascending: false }).limit(1)))[0].body).toMatch(/^「.+」$/)
    expect(await of(lead)).toEqual([])
    await task(lead, { description: '追記' }, t, 1)
    expect(await of(a)).toEqual(['task_assigned', 'task_updated'])
    await a.rpc('check_due_notifications'); await a.rpc('check_due_notifications')
    expect((await of(a)).filter((x) => x === 'task_due_soon').length).toBe(1)
    await task(a, { status: 'done' }, t, 2)
    expect(await of(lead)).toEqual(['task_completed'])
    expect(await of(b)).toEqual([])
    const n = (await ok<any[]>(a.from('notifications').select('*').eq('task_id', t)))[0]
    await b.rpc('mark_notifications_read', { p_ids: [n.id], p_read: true })
    expect((await row(a, 'notifications', n.id)).read_at).toBeNull()
    await a.rpc('mark_notifications_read', { p_ids: [n.id], p_read: true })
    expect((await row(a, 'notifications', n.id)).read_at).toBeTruthy()
    await a.rpc('mark_notifications_read', { p_ids: [n.id], p_read: false })
    expect((await row(a, 'notifications', n.id)).read_at).toBeNull()
  })
})

describe('予定の通知', () => {
  const at = (add: number, h: number) => new Date(Date.now() + 9 * 3600e3 + add * 86400e3).toISOString().slice(0, 10) + `T${String(h).padStart(2, '0')}:00:00+09:00`
  const save = (c: SupabaseClient, data: object, i: string | null = null, v: number | null = null) => ok<any>(c.rpc('save_event', { p_id: i, p_version: v, p_data: data }))
  const of = async (c: SupabaseClient, e: string) => (await ok<any[]>(c.from('notifications').select('type,body').eq('event_id', e).order('created_at'))).map((n) => n.type)
  it('参加者だけに、追加・変更・取り消しを知らせる', async () => {
    const e = await save(lead, { project_id: P1, title: '収録', all_day: false, starts_at: at(5, 10), ends_at: at(5, 11), attendee_ids: [id.a, id.lead] })
    expect(await of(a, e.id)).toEqual(['event_added'])
    expect(await of(lead, e.id)).toEqual([])
    expect(await of(b, e.id)).toEqual([])
    await save(lead, { starts_at: at(6, 10), ends_at: at(6, 11) }, e.id, 1)
    await save(lead, { attendee_ids: [id.a, id.lead] }, e.id, 2) // 変わっていなければ知らせない
    expect(await of(a, e.id)).toEqual(['event_added', 'event_updated'])
    await ok(lead.rpc('delete_event', { p_id: e.id }))
    expect(await of(a, e.id)).toEqual(['event_added', 'event_updated', 'event_deleted'])
  })
  it('参加者を選ばない予定は参加メンバー全員に知らせ、終わった予定は知らせない', async () => {
    const all = await save(lead, { project_id: P1, title: '定例', starts_at: at(4, 0), ends_at: at(4, 23) })
    expect(await of(a, all.id)).toEqual(['event_added'])
    expect(await of(b, all.id)).toEqual([])
    const past = await save(lead, { project_id: P1, title: '先月の会議', starts_at: at(-30, 0), ends_at: at(-30, 23) })
    expect(await of(a, past.id)).toEqual([])
  })
  it('翌日の予定は1回だけ知らせる', async () => {
    const e = await save(lead, { project_id: P1, title: '明日の会議', starts_at: at(1, 0), ends_at: at(1, 23), attendee_ids: [id.a] })
    await a.rpc('check_due_notifications'); await a.rpc('check_due_notifications'); await b.rpc('check_due_notifications')
    expect(await of(a, e.id)).toEqual(['event_added', 'event_soon'])
    expect(await of(b, e.id)).toEqual([])
  })
  it('タスクと予定のほかは通知しない', async () => {
    const p = await ok<any>(a.rpc('save_proposal', { p_id: null, p_version: null, p_data: { project_id: P1, title: '通知しない企画' } }))
    await ok(a.rpc('submit_proposal', { p_id: p.id, p_version: p.version, p_submit: true }))
    for (const u of [id.a, id.b, id.lead, id.owner]) {
      const { data } = await service.from('notifications').select('type').eq('profile_id', u)
      expect(data!.filter((n) => !/^(task|event)_/.test(n.type))).toEqual([])
    }
    // 1.0.0 で作られた企画書の通知は表示されない
    await service.from('notifications').insert({ profile_id: id.a, type: 'proposal_approved', title: '旧' })
    expect((await ok<any[]>(a.from('notifications').select('type').eq('title', '旧'))).length).toBe(0)
  })
})

describe('担当分野', () => {
  const add = (c: SupabaseClient, name: string, i: string | null = null) => c.rpc('save_field', { p_id: i, p_name: name })
  it('代表者だけが追加・変更・削除でき、追加した分野でタスクを作れる', async () => {
    await denied(add(a, '勝手な分野'), 'PT403')
    await denied(a.rpc('delete_field', { p_id: 'design' }), 'PT403')
    const f = await ok<string>(add(admin, `実装${run}`))
    expect((await ok<any[]>(b.from('fields').select('name').eq('id', f)))[0].name).toBe(`実装${run}`)
    await denied(add(admin, ` 実装${run} `), 'PT422')
    await denied(add(admin, '　'.trim()), 'PT422')
    await ok(admin.rpc('update_member', { p_id: id.a, p_version: (await row(admin, 'profiles', id.a)).version, p_data: { field_ids: ['design', f] } }))
    const t = await newTask(a, P1, '実装タスク', { field_id: f })
    await denied(admin.rpc('delete_field', { p_id: f }), 'PT422')
    await add(admin, `開発${run}`, f)
    await task(a, { field_id: 'design' }, t, 1)
    await ok(admin.rpc('delete_field', { p_id: f }))
    expect((await ok<any[]>(a.from('member_fields').select('field_id').eq('profile_id', id.a))).map((x) => x.field_id)).toEqual(['design'])
  })
})

describe('本人の設定', () => {
  const png = () => new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' })
  it('アイコンは自分のものだけ変更できる', async () => {
    const mine = `${id.a}/${crypto.randomUUID()}.png`
    expect((await a.storage.from('avatars').upload(mine, png())).error).toBeNull()
    expect((await b.storage.from('avatars').upload(`${id.a}/${crypto.randomUUID()}.png`, png())).error).toBeTruthy()
    await denied(b.rpc('set_my_avatar', { p_path: mine }), 'PT422')
    await ok(a.rpc('set_my_avatar', { p_path: mine }))
    expect((await row(b, 'profiles', id.a)).avatar_path).toBe(mine)
    expect((await b.storage.from('avatars').createSignedUrl(mine, 60)).data?.signedUrl).toBeTruthy()
    await b.storage.from('avatars').remove([mine])
    expect((await a.storage.from('avatars').download(mine)).error).toBeNull()
    expect((await a.storage.from('avatars').upload(`${id.a}/x.html`, new Blob(['<script>'], { type: 'text/html' }))).error).toBeTruthy()
  })
  it('明暗と色は本人だけが保存でき、色の形式を確認する', async () => {
    await ok(a.rpc('save_my_display', { p_theme: 'dark', p_accent: '#D9B44A' }))
    expect((await ok<any[]>(a.from('member_accounts').select('theme,accent')))).toEqual([{ theme: 'dark', accent: '#d9b44a' }])
    await denied(a.rpc('save_my_display', { p_theme: 'dark', p_accent: 'red;' }), '23514')
    await denied(a.from('member_accounts').update({ theme: 'light' }).eq('profile_id', id.b), '42501')
  })
})

describe('仕様書', () => {
  const save = (c: SupabaseClient, data: object, i: string | null = null, v: number | null = null) => c.rpc('save_spec', { p_id: i, p_version: v, p_data: data })
  it('参加メンバーが作成・編集でき、参加していない人には見えない', async () => {
    const s = await ok<any>(save(a, { project_id: P1, title: '戦闘仕様', body: '# 概要' }))
    expect((await row(lead, 'specs', s.id)).title).toBe('戦闘仕様')
    expect(await row(b, 'specs', s.id)).toBeNull()
    await denied(save(b, { project_id: P1, title: 'x' }), 'PT403')
    await denied(save(b, { title: 'x' }, s.id, 1), 'PT404')
    await ok(save(lead, { body: '# 概要\n変更' }, s.id, 1))
    await denied(save(a, { body: '古い版' }, s.id, 1), 'PT409')
    expect((await ok<any[]>(a.from('spec_versions').select('version_no').eq('spec_id', s.id))).length).toBe(2)
    expect(await ok<any[]>(b.from('spec_versions').select('id').eq('spec_id', s.id))).toEqual([])
    await denied(a.from('specs').update({ title: 'x' }).eq('id', s.id), '42501')
    const other = await ok<any>(save(lead, { project_id: P1, title: '責任者の仕様' }))
    await denied(a.rpc('delete_spec', { p_id: other.id }), 'PT403')
    await ok(a.rpc('delete_spec', { p_id: s.id }))
    expect(await row(a, 'specs', s.id)).toBeNull()
    await ok(admin.rpc('restore_item', { p_type: 'spec', p_id: s.id }))
    expect((await row(a, 'specs', s.id)).title).toBe('戦闘仕様')
  })
  it('添付は参加者だけが扱え、使用中のファイルは消せない', async () => {
    const path = `${P1}/${crypto.randomUUID()}.txt`
    const files = (c: SupabaseClient) => c.storage.from('spec-files')
    expect((await files(b).upload(path, 'x')).error).toBeTruthy()
    expect((await files(a).upload(path, '本文')).error).toBeNull()
    expect((await files(b).download(path)).error).toBeTruthy()
    await denied(save(a, { project_id: P1, title: '不正', files: [{ path: `${P2}/a.txt`, name: 'a', size: 1 }] }), 'PT422')
    const s = await ok<any>(save(a, { project_id: P1, title: '添付つき', files: [{ path, name: '仕様.txt', size: 6 }] }))
    await files(a).remove([path])
    expect(await (await files(lead).download(path)).data!.text()).toBe('本文')
    await ok(save(a, { files: [] }, s.id, 1))
    await files(a).remove([path])
    expect((await files(a).download(path)).error).toBeTruthy()
  })
})

describe('リアルタイム', () => {
  const join = (c: SupabaseClient, topic: string, got: any[] = []) =>
    new Promise<string>((resolve) => {
      c.channel(topic, { config: { private: true } }).on('broadcast', { event: 'change' }, (m) => got.push(m.payload)).subscribe((s) => {
        if (s !== 'CLOSED') resolve(s)
      })
      setTimeout(() => resolve('TIMEOUT'), 8000)
    })
  it('参加者には変更が届き、参加していない人は受信できない', async () => {
    const got: any[] = []
    expect(await join(lead, `project:${P1}`, got)).toBe('SUBSCRIBED')
    const leaked: any[] = []
    const outsiders = await Promise.all([`project:${P1}`, 'studio:admin', `user:${id.a}`].map(async (t) => join(await login(`b-${run}`), t, leaked)))
    expect(outsiders).not.toContain('SUBSCRIBED')
    const t = await newTask(a, P1, 'リアルタイム')
    await expect.poll(() => got.some((m) => m.id === t && m.kind === 'task'), { timeout: 8000 }).toBe(true)
    expect(leaked).toEqual([])
    await Promise.all([lead, b].map((c) => c.removeAllChannels()))
  }, 40000)
})

describe('バックアップ', () => {
  it('出力したデータから、完全に消えたものを復元できる', async () => {
    const x = await newTask(a, P1, '復元前提'); const y = await newTask(a, P1, '復元後続', { depends_on_ids: [x], assignee_ids: [id.a] })
    const backup = await ok<any>(admin.rpc('export_backup'))
    expect(JSON.stringify(backup)).not.toMatch(/encrypted_password/)
    await task(a, { title: '変わった' }, y, 1)
    await admin.rpc('delete_task', { p_id: x }); await admin.rpc('purge_item', { p_type: 'task', p_id: x })
    const spec = (await ok<any[]>(a.from('specs').select('id,title').limit(1)))[0]
    expect(backup.tables.specs.length).toBeGreaterThan(0)
    await admin.rpc('delete_spec', { p_id: spec.id }); await ok(admin.rpc('purge_item', { p_type: 'spec', p_id: spec.id }))
    const later = await newTask(a, P1, '後から追加')
    await ok(admin.rpc('import_backup', { p_backup: backup }))
    expect((await row(a, 'tasks', x)).title).toBe('復元前提')
    expect((await row(a, 'tasks', y)).title).toBe('復元後続')
    expect((await ok<any[]>(a.from('task_dependencies').select('*').eq('task_id', y))).length).toBe(1)
    expect((await ok<any[]>(a.from('task_assignees').select('*').eq('task_id', y))).length).toBe(1)
    expect((await row(a, 'tasks', later)).title).toBe('後から追加')
    expect((await row(a, 'specs', spec.id)).title).toBe(spec.title)
    // 1.0.0 で保存したバックアップ(仕様書がない)も復元できる
    const { specs, spec_versions, ...tables } = backup.tables
    expect(spec_versions.length).toBeGreaterThanOrEqual(specs.length)
    await ok(admin.rpc('import_backup', { p_backup: { ...backup, tables } }))
    expect((await row(a, 'specs', spec.id)).title).toBe(spec.title)
    await denied(admin.rpc('import_backup', { p_backup: { format: 'x' } }), 'PT422')
  })
  it('プロジェクトを削除すると参加者から見えなくなり、復元できる', async () => {
    await admin.rpc('delete_project', { p_id: P2 })
    expect(await ok<any[]>(b.from('tasks').select('id'))).toEqual([])
    expect(await ok<any[]>(b.from('projects').select('id'))).toEqual([])
    await admin.rpc('restore_item', { p_type: 'project', p_id: P2 })
    expect((await ok<any[]>(b.from('projects').select('id'))).length).toBe(1)
  })
})

describe('1.2 で追加した機能の権限', () => {
  const uid = () => crypto.randomUUID()
  it('メモは参加メンバーだけが見て書け、削除は書いた人と責任者だけができる', async () => {
    const m = await ok<any>(a.rpc('save_note', { p_id: null, p_version: null, p_data: { project_id: P1, body: 'メモ' } }))
    expect(await row(lead, 'project_notes', m.id).catch(() => null)).toMatchObject({ body: 'メモ' })
    expect((await b.from('project_notes').select('id').eq('id', m.id)).data).toEqual([])
    await denied(b.rpc('save_note', { p_id: null, p_version: null, p_data: { project_id: P1, body: 'x' } }), 'PT403')
    await denied(b.rpc('save_note', { p_id: m.id, p_version: 1, p_data: { body: 'x' } }), 'PT404')
    await ok(lead.rpc('save_note', { p_id: m.id, p_version: 1, p_data: { body: 'メモ2' } }).then((r) => ({ ...r, data: r.data ?? true })))
    await denied(a.rpc('save_note', { p_id: m.id, p_version: 1, p_data: { body: '古い版' } }), 'PT409')
    await denied(a.from('project_notes').update({ body: 'x' }).eq('id', m.id).select(), '42501')
    const byLead = await ok<any>(lead.rpc('save_note', { p_id: null, p_version: null, p_data: { project_id: P1, body: '責任者のメモ' } }))
    await denied(a.rpc('delete_note', { p_id: byLead.id }), 'PT403')
    expect((await lead.rpc('delete_note', { p_id: m.id })).error).toBeNull()
    expect((await a.from('project_notes').select('id').eq('id', m.id)).data).toEqual([])
    expect((await admin.rpc('restore_item', { p_type: 'note', p_id: m.id })).error).toBeNull()
    expect((await a.from('project_notes').select('id').eq('id', m.id)).data).toHaveLength(1)
  })

  it('ホワイトボードは参加メンバーだけが編集でき、別のプロジェクトの部品や資料は扱えない', async () => {
    const [x, y, l] = [uid(), uid(), uid()]
    const items = [{ id: x, kind: 'text', x: 0, y: 0, w: 100, h: 50, body: '始まり', color: 'yellow' }, { id: y, kind: 'frame', x: 200, y: 0, w: 300, h: 200 }, { id: l, kind: 'line', from_id: x, to_id: y }]
    expect((await a.rpc('save_board', { p_project: P1, p_items: items })).error).toBeNull()
    expect((await lead.from('board_items').select('id').eq('project_id', P1)).data).toHaveLength(3)
    expect((await b.from('board_items').select('id').eq('project_id', P1)).data).toEqual([])
    await denied(b.rpc('save_board', { p_project: P1, p_items: items }), 'PT403')
    // 自分のプロジェクトを名乗って、ほかのプロジェクトの部品を書き換えたり消したりできない
    await denied(b.rpc('save_board', { p_project: P2, p_items: [{ ...items[0], body: '書き換え' }] }), 'PT422')
    expect((await b.rpc('save_board', { p_project: P2, p_items: [], p_deleted: [x] })).error).toBeNull()
    expect((await a.from('board_items').select('body').eq('id', x).single()).data).toEqual({ body: '始まり' })
    // 別のプロジェクトの部品につながる線は作られない
    const q = uid()
    await b.rpc('save_board', { p_project: P2, p_items: [{ id: q, kind: 'text', w: 100, h: 50 }, { id: uid(), kind: 'line', from_id: q, to_id: x }] })
    expect((await b.from('board_items').select('id').eq('project_id', P2)).data).toHaveLength(1)
    const other = (await ok<any>(b.rpc('save_spec', { p_id: null, p_version: null, p_data: { project_id: P2, title: '別の仕様', body: '', files: [] } }))).id
    await denied(a.rpc('save_board', { p_project: P1, p_items: [{ id: uid(), kind: 'spec', ref_id: other, w: 100, h: 50 }] }), 'PT422')
    // 部品を消すと、つながった線も消える
    await a.rpc('save_board', { p_project: P1, p_items: [], p_deleted: [x] })
    expect((await a.from('board_items').select('id').eq('project_id', P1)).data).toEqual([{ id: y }])
  })

  it('アンケートは参加メンバーが答え、自分以外の回答は変えられず、締め切り後は答えられない', async () => {
    const s = await ok<any>(a.rpc('save_survey', { p_id: null, p_version: null, p_data: { project_id: P1, title: '確認', questions: [{ id: 'q1', section: 'A', text: '楽しい？' }, { id: 'q2', section: 'A', text: '難しい？' }] } }))
    await denied(a.rpc('save_survey', { p_id: null, p_version: null, p_data: { project_id: P1, title: '空', questions: [] } }), 'PT422')
    await denied(a.rpc('save_survey', { p_id: null, p_version: null, p_data: { project_id: P1, title: '重複', questions: [{ id: 'q', text: 'a' }, { id: 'q', text: 'b' }] } }), 'PT422')
    expect((await a.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_checked: true })).error).toBeNull()
    expect((await a.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_note: 'はい' })).error).toBeNull()
    expect((await lead.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_note: 'いいえ' })).error).toBeNull()
    expect((await a.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_mark: 'partial' })).error).toBeNull()
    await denied(a.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_mark: 'maybe' }), 'PT422')
    const { data } = await lead.from('survey_answers').select('profile_id,checked,mark,note').eq('survey_id', s.id)
    expect(data).toHaveLength(2)
    expect(data).toContainEqual({ profile_id: id.a, checked: true, mark: 'partial', note: 'はい' })
    // 印を空にすると外れる
    expect((await a.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_mark: '' })).error).toBeNull()
    expect((await a.from('survey_answers').select('mark,note').eq('survey_id', s.id).eq('profile_id', id.a)).data).toEqual([{ mark: '', note: 'はい' }])
    await denied(a.rpc('answer_survey', { p_survey: s.id, p_question: 'q9', p_checked: true }), 'PT409')
    await denied(b.rpc('answer_survey', { p_survey: s.id, p_question: 'q1', p_checked: true }), 'PT404')
    expect((await b.from('survey_answers').select('note').eq('survey_id', s.id)).data).toEqual([])
    await denied(a.from('survey_answers').insert({ survey_id: s.id, question_id: 'q2', profile_id: id.lead, checked: true }), '42501')
    await ok(lead.rpc('save_survey', { p_id: s.id, p_version: 1, p_data: { closed: true } }))
    await denied(a.rpc('answer_survey', { p_survey: s.id, p_question: 'q2', p_checked: true }), 'PT422')
    await denied(b.rpc('delete_survey', { p_id: s.id }), 'PT404')
  })

  it('タスクに同じプロジェクトのアンケートを紐づけられ、複製とバックアップにも引き継ぐ', async () => {
    const survey = async (c: SupabaseClient, project: string, title: string) => (await ok<any>(c.rpc('save_survey', { p_id: null, p_version: null, p_data: { project_id: project, title, questions: [{ id: 'q1', text: '？' }] } }))).id as string
    const [s1, s2, other] = [await survey(a, P1, '紐1'), await survey(a, P1, '紐2'), await survey(b, P2, '別')]
    const t = await newTask(a, P1, '紐づけ', { survey_ids: [s1, s2] })
    const linked = async (c: SupabaseClient, i: string) => ((await c.from('task_surveys').select('survey_id').eq('task_id', i)).data ?? []).map((x) => x.survey_id).sort()
    expect(await linked(lead, t)).toEqual([s1, s2].sort())
    expect(await linked(b, t)).toEqual([])
    await denied(a.rpc('save_task', { p_id: t, p_version: 1, p_data: { survey_ids: [other] } }), 'PT422')
    await denied(a.from('task_surveys').insert({ task_id: t, survey_id: other, project_id: P1 }), '42501')
    // 1.2.0 の画面からの保存では、紐づけは変わらない
    await task(a, { title: '紐づけ2' }, t, 1)
    expect(await linked(a, t)).toEqual([s1, s2].sort())
    const copy = await ok<string>(a.rpc('duplicate_task', { p_id: t }))
    expect(await linked(a, copy)).toEqual([s1, s2].sort())
    // 削除したアンケートとの紐づけは、復元すると戻る
    await a.rpc('delete_survey', { p_id: s2 })
    await task(a, { survey_ids: [s1] }, t, 2)
    expect(await linked(a, t)).toEqual([s1, s2].sort())
    const backup = await ok<any>(admin.rpc('export_backup'))
    await task(a, { survey_ids: [] }, t, 3)
    expect(await linked(a, t)).toEqual([s2])
    expect((await admin.rpc('import_backup', { p_backup: backup })).error).toBeNull()
    expect(await linked(a, t)).toEqual([s1, s2].sort())
    delete backup.tables.task_surveys
    expect((await admin.rpc('import_backup', { p_backup: backup })).error).toBeNull()
    expect(await linked(a, t)).toEqual([s1, s2].sort())
  })

  it('企画書の添付は、企画書を見られる人だけが読め、他人の場所のファイルは付けられない', async () => {
    const path = `${id.a}/${uid()}.txt`
    expect((await a.storage.from('proposal-files').upload(path, new Blob(['秘密']))).error).toBeNull()
    expect((await b.storage.from('proposal-files').upload(`${id.a}/${uid()}.txt`, new Blob(['x']))).error).toBeTruthy()
    const p = await ok<any>(a.rpc('save_proposal', { p_id: null, p_version: null, p_data: { title: '添付あり', content: {}, files: [{ path, name: '図.txt', size: 6 }] } }))
    expect((await admin.storage.from('proposal-files').download(path)).error).toBeNull()
    expect((await lead.storage.from('proposal-files').download(path)).error).toBeTruthy()
    // 他人のファイルを自分の企画書に付けて読むことはできない
    await denied(b.rpc('save_proposal', { p_id: null, p_version: null, p_data: { title: '盗み見', content: {}, files: [{ path, name: '図.txt', size: 6 }] } }), 'PT422')
    // プロジェクトに入れると、参加メンバーが読める
    await ok(a.rpc('save_proposal', { p_id: p.id, p_version: 1, p_data: { project_id: P1 } }))
    expect((await lead.storage.from('proposal-files').download(path)).error).toBeNull()
    expect((await b.storage.from('proposal-files').download(path)).error).toBeTruthy()
    // 使っている間は消えない
    await a.storage.from('proposal-files').remove([path])
    expect((await a.storage.from('proposal-files').download(path)).error).toBeNull()
    await ok(a.rpc('save_proposal', { p_id: p.id, p_version: 2, p_data: { files: [] } }))
    await a.storage.from('proposal-files').remove([path])
    expect((await a.storage.from('proposal-files').download(path)).error).toBeTruthy()
  })

  it('容量は代表者だけが見られ、分野の絵柄は1.1の呼び出し方では変わらない', async () => {
    const u = await ok<any>(admin.rpc('storage_usage'))
    expect(u.database).toBeGreaterThan(1e6)
    await denied(a.rpc('storage_usage'), 'PT403')
    const f = await ok<string>(admin.rpc('save_field', { p_id: null, p_name: `絵${run}`, p_icon: 'bug' }))
    await ok(admin.rpc('save_field', { p_id: f, p_name: `絵柄${run}` }))
    expect(await row(admin, 'fields', f)).toMatchObject({ name: `絵柄${run}`, icon: 'bug' })
    await denied(a.rpc('save_field', { p_id: f, p_name: 'x', p_icon: 'code' }), 'PT403')
    await admin.rpc('delete_field', { p_id: f })
  })

  it('メモ、ボード、アンケートもバックアップから戻せ、1.1のバックアップも読み込める', async () => {
    const n = (await ok<any>(a.rpc('save_note', { p_id: null, p_version: null, p_data: { project_id: P1, body: '残したいメモ' } }))).id
    const item = uid()
    await a.rpc('save_board', { p_project: P1, p_items: [{ id: item, kind: 'text', body: '残したい付箋', w: 100, h: 50 }] })
    const backup = await ok<any>(admin.rpc('export_backup'))
    await lead.rpc('delete_note', { p_id: n })
    await admin.rpc('purge_item', { p_type: 'note', p_id: n })
    await a.rpc('save_board', { p_project: P1, p_items: [], p_deleted: [item] })
    await ok(admin.rpc('import_backup', { p_backup: backup }).then((r) => ({ ...r, data: r.data ?? true })))
    expect(await row(a, 'project_notes', n)).toMatchObject({ body: '残したいメモ' })
    expect(await row(a, 'board_items', item)).toMatchObject({ body: '残したい付箋' })
    // 1.2 のバックアップには、アンケートの印がない
    const before = structuredClone(backup)
    expect(before.tables.survey_answers.length).toBeGreaterThan(0)
    for (const x of before.tables.survey_answers) delete x.mark
    expect((await admin.rpc('import_backup', { p_backup: before })).error).toBeNull()
    const old = structuredClone(backup)
    for (const k of ['project_notes', 'board_items', 'surveys', 'survey_answers']) delete old.tables[k]
    for (const p of old.tables.proposals) delete p.files
    for (const f of old.tables.fields) delete f.icon
    expect((await admin.rpc('import_backup', { p_backup: old })).error).toBeNull()
  })
})
