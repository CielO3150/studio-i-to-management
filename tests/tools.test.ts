// 1.2 で追加した道具(メモ、ホワイトボード、アンケート、Wordの取り込み、並べて開く画面、容量)を Chrome で操作して確認する。
// 準備は tests/e2e.test.ts と同じ。実行: npm run test:e2e
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { strToU8, zipSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { files } from './samples'

const URL_ = process.env.E2E_URL ?? 'http://127.0.0.1:4173'
const PW = 'Correct-Horse-1'
const n = `t${Date.now().toString(36)}`
const problems: string[] = []
let browser: Browser, owner: Page, mika: Page, api: SupabaseClient, project: string
const rpc = async <T>(name: string, args: object): Promise<T> => { const { data, error } = await api.rpc(name, args); if (error) throw new Error(error.message); return data }
const open = async (id: string, mobile = false) => {
  const c = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await c.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => problems.push(e.message))
  // 外部のページの代わり
  await c.route('https://guide.example.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>外部の資料</h1>' }))
  await p.goto(URL_)
  await p.getByLabel('ログインID').fill(id)
  await p.getByLabel('パスワード').fill(PW)
  await p.getByRole('button', { name: 'ログイン' }).click()
  await p.getByRole('heading', { name: 'ホーム' }).or(p.getByText('自分の担当タスク')).first().waitFor()
  return p
}
const go = (p: Page, path: string) => p.goto(URL_ + path)
const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const said = (p: Page, text: string) => p.locator('[popover]').getByText(text).first().waitFor()
const modal = (p: Page) => p.locator('dialog[open]').last()
const save = async (p: Page, click: () => Promise<void>) => { const [d] = await Promise.all([p.waitForEvent('download'), click()]); return { name: d.suggestedFilename(), text: readFileSync(await d.path(), 'utf8') } }
const center = async (l: Locator) => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const }
const pull = async (p: Page, from: readonly [number, number], to: readonly [number, number]) => { await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await p.mouse.move(...to, { steps: 4 }); await p.mouse.up() }

beforeAll(async () => {
  const env = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)![0])
  if (!/127\.0\.0\.1|localhost/.test(env.API_URL + URL_)) throw new Error('ローカル環境以外では実行しません。')
  const off = { auth: { persistSession: false } }
  const service = createClient(env.API_URL, env.SECRET_KEY, off)
  const made = await service.auth.admin.createUser({ email: 'owner@studio.internal', password: PW, email_confirm: true })
  if (!made.error) await service.rpc('bootstrap_admin', { p_email: 'owner@studio.internal', p_name: '代表 太郎' })
  api = createClient(env.API_URL, env.PUBLISHABLE_KEY, off)
  const { error } = await api.auth.signInWithPassword({ email: 'owner@studio.internal', password: PW })
  if (error) throw error
  await rpc('password_changed', {})
  const { data, error: failed } = await api.functions.invoke('admin-members', { body: { action: 'create', login_id: `mika-${n}`, password: PW, data: { name: `美香${n}`, field_ids: ['design'] } } })
  if (failed) throw failed
  const user = createClient(env.API_URL, env.PUBLISHABLE_KEY, off)
  await user.auth.signInWithPassword({ email: `mika-${n}@studio.internal`, password: PW })
  await user.rpc('password_changed')
  const me = (await api.auth.getUser()).data.user!.id
  project = (await rpc<{ id: string }>('save_project', { p_id: null, p_version: null, p_data: { name: `道具箱 ${n}`, status: 'release_prep', summary: '資料 https://guide.example.com/start を読む', members: [{ id: me, role: 'lead' }, { id: data.id, role: 'member' }] } })).id
  await rpc('save_proposal', { p_id: null, p_version: null, p_data: { title: `企画${n}`, project_id: project, content: { overview: '概要' } } })
  await rpc('save_spec', { p_id: null, p_version: null, p_data: { title: `仕様${n}`, project_id: project, body: '| 階層 | 内容 |\n| 1 | 森 |', files: [] } })
  for (const p of ['urgent', 'high', 'normal', 'low']) await rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: project, field_id: 'design', title: `${p}${n}`, priority: p } })
  browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'], env: { ...process.env, LC_ALL: 'C.UTF-8' } })
  ;[owner, mika] = await Promise.all([open('owner'), open(`mika-${n}`)])
}, 60000)
afterAll(() => browser?.close())

describe('1.2 で追加した機能', { timeout: 40000 }, () => {
  it('ログアウトのマークは、メニューを開いているときだけ表示する', async () => {
    await owner.mouse.move(900, 500)
    const logout = owner.getByRole('button', { name: 'ログアウト' })
    await logout.waitFor({ state: 'detached' })
    await owner.locator('aside').hover()
    await logout.waitFor()
    await owner.mouse.move(900, 500)
    await logout.waitFor({ state: 'detached' })
  })

  it('URLを押すと右側に並べて開き、幅の調整、拡大、ブラウザで開く操作ができる', async () => {
    await go(owner, `/projects/${project}`)
    await owner.getByRole('link', { name: 'https://guide.example.com/start' }).click()
    const pane = owner.getByRole('complementary', { name: '開いているページ' })
    await pane.waitFor()
    await owner.frameLocator('iframe').getByText('外部の資料').waitFor()
    const width = async () => (await pane.boundingBox())!.width
    const before = await width()
    // 左側の画面は、右側のページに隠れない
    expect((await owner.locator('#main').boundingBox())!.width).toBeLessThanOrEqual(1440 - before)
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const [x, y] = await center(owner.getByRole('separator'))
    await pull(owner, [x, y], [x + 200, y])
    expect(Math.abs((await width()) - (before - 200))).toBeLessThan(8)
    await owner.getByRole('separator').press('ArrowLeft')
    expect(Math.abs((await width()) - (before - 160))).toBeLessThan(8)
    // 幅が変わらないサイトのために、PC向けの幅で並べて縮める
    const frame = () => owner.locator('iframe').evaluate((e: HTMLIFrameElement) => ({ page: e.clientWidth, seen: Math.round(e.getBoundingClientRect().width), box: e.parentElement!.clientWidth }))
    expect((await frame()).page).toBe((await frame()).box)
    await button(owner, 'PC向けの幅で表示').click()
    await expect.poll(async () => Math.abs((await frame()).page - 1280)).toBeLessThan(2)
    expect(Math.abs((await frame()).seen - (await frame()).box)).toBeLessThan(2)
    await button(owner, '枠に合わせた幅で表示').click()
    await button(owner, '大きく表示').click()
    expect(await width()).toBeGreaterThan(1300)
    await button(owner, '元の大きさに戻す').click()
    const [tab] = await Promise.all([owner.context().waitForEvent('page'), pane.getByRole('button', { name: 'ブラウザで開く' }).first().click()])
    expect(tab.url()).toContain('guide.example.com')
    await tab.close()
    await button(owner, 'ページを閉じる').click()
    await pane.waitFor({ state: 'detached' })
  })

  it('添付ファイルを、ダウンロードせずに画面の中で見られる', async () => {
    await go(owner, `/projects/${project}/specs/new`)
    await owner.getByLabel('仕様書の名前').fill(`添付${n}`)
    await owner.getByLabel('本文').fill('添付の確認')
    await owner.getByLabel('添付ファイル').setInputFiles(Object.entries(files()).map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer })))
    const view = owner.getByRole('complementary', { name: '開いているファイル' })
    // 保存する前でも中身を確かめられる
    await button(owner, '名簿.csv').click()
    await view.getByRole('cell', { name: '名前' }).waitFor()
    await owner.getByRole('button', { name: '保存', exact: true }).click()
    await owner.getByRole('heading', { name: `添付${n}` }).waitFor()
    const show = (name: string) => owner.getByRole('button', { name: new RegExp(`^${name}\\s*\\d`) }).click()
    await show('資料.pdf')
    await view.getByRole('img', { name: '2ページ' }).locator('canvas').waitFor()
    await show('表.xlsx')
    const cell = (name: string) => view.getByRole('cell', { name, exact: true })
    for (const text of ['体験版', '素材', '1,234', '2027年1月15日', '25%', '2027/1/15']) await cell(text).waitFor()
    expect(await cell('体験版').evaluate((e: HTMLTableCellElement) => [e.colSpan, e.rowSpan])).toEqual([3, 2])
    expect(await view.getByRole('tab').allTextContents()).toEqual(['予算', '担当'])
    await view.getByRole('tab', { name: '担当' }).click()
    await cell('佐藤').waitFor()
    await show('説明.docx')
    await view.getByText('Wordの本文').waitFor()
    await button(view as Locator, '拡大').click()
    await view.getByText('125%').waitFor()
    await show('効果音.wav')
    await view.locator('audio').waitFor()
    await show('古い.doc')
    await view.getByText('Word（.docx）で保存し直すと見られます').waitFor()
    expect((await save(owner, () => view.getByRole('button', { name: 'ダウンロード' }).first().click())).name).toBe('古い.doc')
    await button(owner, 'ファイルを閉じる').click()
    await view.waitFor({ state: 'detached' })
    expect((await save(owner, () => button(owner, '名簿.csvをダウンロード').click())).name).toBe('名簿.csv')
    // スマートフォンでは画面いっぱいに開き、別の画面へ移ると閉じる
    const phone = await open('owner', true)
    await go(phone, new URL(owner.url()).pathname)
    await phone.getByRole('button', { name: /^資料.pdf\s*\d/ }).click()
    const full = phone.getByRole('complementary', { name: '開いているファイル' })
    await full.getByRole('img', { name: '1ページ' }).locator('canvas').waitFor()
    expect((await full.boundingBox())!.width).toBe(390)
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.SHOT) await phone.screenshot({ path: process.env.SHOT })
    await phone.goBack()
    await full.waitFor({ state: 'detached' })
    await phone.context().close()
  })

  it('タスクは優先度ごと、プロジェクトは状態ごとに、枠と背景の色が変わる', async () => {
    await go(owner, `/projects/${project}/todo/design?view=list`)
    const look = (p: string) => owner.locator(`li[data-priority=${p}]`).first().evaluate((e) => { const s = getComputedStyle(e); return `${s.backgroundColor}/${s.borderTopColor}/${s.borderTopWidth}` })
    const all = await Promise.all(['urgent', 'high', 'normal', 'low'].map(look))
    expect(new Set(all).size).toBe(4)
    expect(all.every((a) => a.endsWith('/1px'))).toBe(true)
    await go(owner, `/projects/${project}`)
    await owner.getByText('リリース準備中').first().waitFor()
  })

  it('メモを追加すると、ほかのメンバーの画面にも届き、編集と削除ができる', async () => {
    await Promise.all([go(owner, `/projects/${project}/notes`), go(mika, `/projects/${project}/notes`)])
    await mika.waitForTimeout(1200)
    await owner.getByLabel('新しいメモ').fill(`買い出し${n}`)
    await button(owner, 'メモを追加').click()
    await mika.getByText(`買い出し${n}`).waitFor()
    await button(mika, 'メモを編集').click()
    await mika.getByLabel('メモの内容').fill(`買い出し済み${n}`)
    await button(mika, '保存').click()
    await owner.getByText(`買い出し済み${n}`).waitFor()
    expect(await button(mika, 'メモを削除').count()).toBe(0)
    await button(owner, 'メモを削除').click()
    await button(modal(owner), '削除').click()
    await mika.getByText(`買い出し済み${n}`).waitFor({ state: 'detached' })
  })

  it('ホワイトボードに置いて、線でつなぎ、囲みで動かし、ほかの画面にも届く', async () => {
    await Promise.all([go(owner, `/projects/${project}/board`), go(mika, `/projects/${project}/board`)])
    await mika.getByText('参加メンバー全員で同時に編集できます').waitFor()
    await mika.waitForTimeout(1200)
    const item = (p: Page, kind: string) => p.locator(`[data-item][data-kind=${kind}]`)
    await owner.getByRole('button', { name: 'テキスト', exact: true }).click()
    await owner.locator('textarea').fill(`導入${n}`)
    await owner.keyboard.press('Escape')
    await item(mika, 'text').getByText(`導入${n}`).waitFor()
    await pull(owner, await center(item(owner, 'text')), [400, 420])
    const place = async (kind: string, name: string, to: [number, number]) => {
      await button(owner, '企画書・仕様書').click()
      await modal(owner).getByRole('button', { name }).click()
      await pull(owner, await center(item(owner, kind)), to)
    }
    await place('proposal', `企画${n}`, [800, 350])
    await place('spec', `仕様${n}`, [800, 560])
    await button(owner, '線でつなぐ').click()
    await owner.mouse.click(...(await center(item(owner, 'text'))))
    await owner.getByText('つなぐ相手を選んでください').waitFor()
    await owner.mouse.click(...(await center(item(owner, 'proposal'))))
    await button(owner, '選ぶ・動かす').click()
    // 部品の横の印からも引ける
    await item(owner, 'proposal').click({ position: { x: 20, y: 20 } })
    await pull(owner, await center(owner.locator('[data-link]')), await center(item(owner, 'spec')))
    expect(await owner.locator('svg [data-item]').count()).toBe(2)
    await mika.waitForFunction(() => document.querySelectorAll('svg [data-item]').length === 2)
    await item(mika, 'proposal').getByText(`企画${n}`).waitFor()

    // 囲みの中の部品は、囲みと一緒に動く
    await button(owner, '囲み').click()
    await owner.locator('textarea').fill('第1章')
    await owner.keyboard.press('Enter')
    const frame = (await item(owner, 'frame').boundingBox())!
    await pull(owner, await center(item(owner, 'spec')), [frame.x + 160, frame.y + 200])
    const at = async () => (await item(owner, 'spec').boundingBox())!
    const from = await at()
    await pull(owner, [frame.x + 100, frame.y + 16], [frame.x + 160, frame.y + 76])
    const moved = await at()
    expect(Math.round(moved.x - from.x)).toBeGreaterThan(40)
    await button(owner, '元に戻す').click()
    expect(Math.abs((await at()).x - from.x)).toBeLessThan(2)

    // 部品を消すと、つながった線も消え、元に戻せる
    await owner.mouse.click(...(await center(item(owner, 'text'))))
    await owner.keyboard.press('Delete')
    expect(await owner.locator('svg [data-item]').count()).toBe(1)
    await mika.waitForFunction(() => document.querySelectorAll('svg [data-item]').length === 1)
    await button(owner, '元に戻す').click()
    await mika.waitForFunction(() => document.querySelectorAll('svg [data-item]').length === 2)
    await owner.getByText('保存済み').waitFor()
    await owner.reload()
    await item(owner, 'text').getByText(`導入${n}`).waitFor()
    expect(await owner.locator('svg [data-item]').count()).toBe(2)
  })

  it('アンケートを文章から作り、チェックと回答を付けて、結果をコピー・保存できる', async () => {
    await go(owner, `/projects/${project}/surveys/new`)
    await button(owner, '文章を貼り付ける').click()
    await modal(owner).locator('textarea').fill(`確認項目${n}\n\n説明の文。\n\nA. 最初\n\n迷わず始められましたか。\n何秒で分かりましたか。\n\nB. 面白さ\n3. 笑った場面はどこですか。\n※時刻も書いてください。\n\n使った環境：機種`)
    await button(modal(owner), '質問にする').click()
    await expect.poll(() => owner.getByLabel('アンケートの名前').inputValue()).toBe(`確認項目${n}`)
    expect(await owner.getByLabel('質問3').inputValue()).toBe('笑った場面はどこですか。\n※時刻も書いてください。')
    await button(owner, '保存').click()
    await said(owner, 'アンケートを保存しました。')
    await owner.getByRole('heading', { name: `確認項目${n}` }).waitFor()
    await go(mika, new URL(owner.url()).pathname)
    const mark = (p: Page, no: number, name: string) => p.getByRole('group', { name: `質問${no}の印` }).getByRole('button', { name, exact: true })
    await mika.getByRole('checkbox').nth(0).check()
    await mark(mika, 1, 'まる').click()
    await mark(mika, 2, 'ばつ').click()
    // もう一度押すと外れ、別の印を押すと入れ替わる
    await mark(mika, 2, 'ばつ').click()
    expect(await mark(mika, 2, 'ばつ').getAttribute('aria-pressed')).toBe('false')
    await mark(mika, 2, '未確認').click()
    expect(await mika.getByRole('group', { name: '質問1の印' }).getByRole('button').allTextContents()).toEqual(['○', '△', '×', '−'])
    await button(mika, '次のステップ').click()
    await mika.getByLabel('質問3の回答').fill('店員が笑った所')
    await mika.getByText('保存済み').nth(2).waitFor()
    await owner.getByRole('checkbox').nth(1).check()
    await owner.getByText('保存済み').waitFor()
    await button(owner, '結果').click()
    // 確認用のチェックだけを付けた人は、回答した人に数えない
    await owner.getByText('3問 / 回答 1人').waitFor()
    await owner.getByText('店員が笑った所').waitFor()
    await button(owner, '結果をコピー').click()
    await said(owner, '結果をコピーしました。')
    const copied = await owner.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain(`1. 迷わず始められましたか。\n    ○ 1人: 美香${n}`)
    expect(copied).toContain(`− 1人: 美香${n}`)
    expect(copied).not.toContain('チェック')
    expect(copied).not.toContain('代表 太郎')
    expect(copied).toContain(`美香${n}: 店員が笑った所`)
    const txt = await save(owner, () => button(owner, 'テキストで保存').click())
    expect(txt.name).toBe(`確認項目${n}_結果.txt`)
    const csv = await save(owner, () => button(owner, 'CSVで保存').click())
    expect(csv.text).toContain('○ まる,△ さんかく,× ばつ,− 未確認')
    expect(csv.text).toContain('迷わず始められましたか。,1,0,0,0,○,')
    expect(csv.text).not.toContain('チェック')
    await button(owner, '締め切る').click()
    await said(owner, '回答を締め切りました。')
    await mika.getByText('回答を締め切っています。').waitFor()
    await mika.reload()
    await button(mika, '自分の回答').click()
    expect(await mika.getByRole('checkbox').nth(0).isChecked()).toBe(true)
    expect(await mika.getByRole('checkbox').nth(0).isDisabled()).toBe(true)
    expect(await mark(mika, 1, 'まる').getAttribute('aria-pressed')).toBe('true')
    expect(await mark(mika, 1, 'まる').isDisabled()).toBe(true)
  })

  it('テキストファイルをアップロードすると、ステップに分かれたアンケートができ、タスクに紐づけられる', async () => {
    await go(owner, `/projects/${project}`)
    await owner.getByLabel('アンケートのテキストファイル').setInputFiles({ name: '確認.txt', mimeType: 'text/plain', buffer: Buffer.from(`試遊${n}\n\n説明。\n\nA. 最初\n楽しいですか。\n難しいですか。\n\nB. 不具合\n3. 止まりましたか。\n4. 重いですか。`) })
    await said(owner, '2ステップ・4問のアンケートを作りました。')
    await owner.getByRole('heading', { name: `試遊${n}` }).waitFor()
    const at = new URL(owner.url()).pathname
    const steps = owner.getByRole('list', { name: 'ステップ' }).getByRole('button')
    expect(await steps.count()).toBe(2)
    expect(await owner.getByRole('checkbox').count()).toBe(2)
    await owner.getByLabel('質問1の回答').fill('楽しい')
    await button(owner, '次のステップ').click()
    await owner.getByText('止まりましたか。').waitFor()
    expect(await owner.getByText('楽しいですか。').isVisible()).toBe(false)
    await steps.nth(0).getByText('1 / 2').waitFor()
    await steps.nth(0).click()
    expect(await owner.getByLabel('質問1の回答').inputValue()).toBe('楽しい')
    // 読み取れないファイルは作らずに知らせる
    await go(owner, `/projects/${project}/surveys`)
    await owner.getByLabel('アンケートのテキストファイル').setInputFiles({ name: '空.txt', mimeType: 'text/plain', buffer: Buffer.from('題だけ') })
    await said(owner, '質問を読み取れませんでした。')

    await go(owner, `/projects/${project}/todo?field=design`)
    await button(owner, 'タスクを作成').click()
    await modal(owner).getByLabel('タスク名').fill(`試遊会${n}`)
    await modal(owner).getByRole('group', { name: 'アンケート' }).getByText(`試遊${n}`).click()
    await button(modal(owner), '作成').click()
    await owner.getByRole('link', { name: `試遊会${n}` }).click()
    await owner.locator('main').getByRole('link', { name: `試遊${n}` }).click()
    await owner.waitForURL(`**${at}`)
    await owner.getByRole('link', { name: `試遊会${n}` }).waitFor()
  })

  it('ToDoは1つの画面にまとまり、分野で絞り込める', async () => {
    await rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: project, field_id: 'sound', title: `効果音${n}` } })
    await go(owner, `/projects/${project}`)
    const menu = owner.getByRole('navigation', { name: 'メインメニュー' })
    expect(await menu.getByRole('link', { name: 'サウンド' }).count()).toBe(0)
    await menu.getByRole('link', { name: 'ToDo' }).click()
    await owner.getByRole('heading', { name: 'ToDo' }).waitFor()
    await owner.mouse.move(900, 500)
    await owner.getByText(`効果音${n}`).waitFor()
    await owner.getByText(`urgent${n}`).waitFor()
    await owner.getByLabel('分野').selectOption({ label: 'サウンド' })
    await owner.getByText(`urgent${n}`).waitFor({ state: 'detached' })
    await owner.getByText(`効果音${n}`).waitFor()
    await button(owner, '条件を解除').click()
    await owner.getByText(`urgent${n}`).waitFor()
  })

  it('プロジェクトの画面は決まった順に並び、期限が近い未完了のタスクだけを赤で囲む', async () => {
    const day = (d: number) => new Date(Date.now() + 9 * 3600e3 + d * 864e5).toISOString().slice(0, 10)
    for (const [title, due_date, status] of [['近い', day(3), 'todo'], ['遅れ', day(-2), 'todo'], ['遠い', day(20), 'todo'], ['済み', day(1), 'done']])
      await rpc('save_task', { p_id: null, p_version: null, p_data: { project_id: project, field_id: 'design', title: `${title}${n}`, due_date, status } })
    await go(owner, `/projects/${project}`)
    await owner.locator('[data-soon]').getByText(`近い${n}`).waitFor()
    expect((await owner.locator('[data-soon] [data-title]').allTextContents())).toEqual([`遅れ${n}`, `近い${n}`])
    const heads = (await owner.locator('main h2').allTextContents()).map((t) => t.replace(/（.*/, ''))
    expect(heads.slice(0, 5)).toEqual(['未完了のタスク', '仕様書', 'アンケート', 'ホワイトボード', '企画書'])
    expect(heads).not.toContain('期限が近いタスク')
  })

  it('アンケートや資料を別のタブで開くと、メニューのない画面になる', async () => {
    await go(owner, `/projects/${project}/surveys`)
    await owner.getByRole('link', { name: new RegExp(`試遊${n}`) }).click()
    const [tab] = await Promise.all([owner.context().waitForEvent('page'), button(owner, '別のタブで開く').click()])
    tab.setDefaultTimeout(8000)
    await tab.getByRole('heading', { name: `試遊${n}` }).waitFor()
    expect(await tab.getByRole('navigation').count()).toBe(0)
    await tab.getByRole('group', { name: '質問1の印' }).getByRole('button', { name: 'さんかく' }).click()
    await tab.getByText('保存済み').waitFor()
    // 中で別の画面へ移って読み込み直しても、メニューは出ない
    await tab.getByRole('link', { name: 'アンケート一覧' }).click()
    await tab.getByRole('heading', { name: 'アンケート', exact: true }).waitFor()
    await tab.reload()
    await tab.getByRole('heading', { name: 'アンケート', exact: true }).waitFor()
    expect(await tab.getByRole('navigation').count()).toBe(0)
    await button(tab, 'いつもの画面に戻す').click()
    await tab.getByRole('navigation').first().waitFor()
    await tab.close()
    // 添付ファイルも別のタブで開ける
    await go(owner, `/projects/${project}/specs`)
    await owner.getByRole('link', { name: new RegExp(`添付${n}`) }).click()
    await owner.getByRole('button', { name: /^表.xlsx\s*\d/ }).click()
    const [sheet] = await Promise.all([owner.context().waitForEvent('page'), button(owner.getByRole('complementary', { name: '開いているファイル' }), '別のタブで開く').click()])
    await sheet.getByRole('cell', { name: '素材', exact: true }).waitFor({ timeout: 8000 })
    expect(await sheet.getByRole('navigation').count()).toBe(0)
    await sheet.close()
  })

  it('プロジェクトの画面でホワイトボードを見られ、その場で編集できる', async () => {
    await go(owner, `/projects/${project}`)
    const text = owner.locator('[data-item][data-kind=text]')
    await text.getByText(`導入${n}`).waitFor()
    expect(await button(owner, 'テキスト').count()).toBe(0)
    // 押すまではページが普通にスクロールする
    const [x, y] = await center(owner.locator('[data-board]'))
    await owner.mouse.move(x, y)
    await owner.mouse.wheel(0, 200)
    await expect.poll(() => owner.evaluate(() => scrollY)).toBeGreaterThan(100)
    await button(owner, 'ここで編集する').click()
    await owner.getByRole('button', { name: 'テキスト', exact: true }).click()
    await owner.locator('textarea').fill(`概要から${n}`)
    await owner.keyboard.press('Escape')
    await owner.getByText('保存済み').waitFor()
    await owner.getByRole('heading', { name: `道具箱 ${n}` }).click()
    await button(owner, 'ここで編集する').waitFor()
    await owner.reload()
    await text.getByText(`概要から${n}`).waitFor()
  })

  it('Wordの企画書を、タブごとに企画書と仕様書へ分けて取り込み、もう一度取り込むと入れ替える', async () => {
    const p = (t: string, more = '') => `<w:p>${more}<w:r>${t.split('\t').map((x) => `<w:t>${x}</w:t>`).join('<w:tab/>')}</w:r></w:p>`
    const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const doc = (goal: string) => Buffer.from(zipSync({
      'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${
        p(`冬の街${n}`)}${p('01. 基本情報')}${p('制作期間\t3ヵ月')}${p('ターゲット層\t10代')}${p('02. 企画概要')}${p('　雪の街を歩く。')}${p('03. 制作目的')}${p(goal)}${p('05. ゲームジャンル')}${p('謎解き')}<w:p><w:pPr><w:sectPr/></w:pPr></w:p>${
        p('主人公')}<w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p><w:tbl><w:tr>${cell('階層')}${cell('内容')}</w:tr><w:tr>${cell('1')}${cell('レンガ')}</w:tr></w:tbl><w:sectPr/></w:body></w:document>`),
      'word/_rels/document.xml.rels': strToU8('<Relationships><Relationship Id="rId9" Target="media/image1.png"/></Relationships>'),
      'word/media/image1.png': new Uint8Array(png),
    }))
    const load = async (goal: string) => {
      await go(owner, `/proposals/import?project=${project}`)
      await owner.locator('input[type=file]').setInputFiles({ name: `冬の街${n}.docx`, mimeType: 'application/octet-stream', buffer: doc(goal) })
      await button(owner, '2件を取り込む').waitFor()
    }
    await load('物語を試す')
    await button(owner, '2件を取り込む').click()
    await said(owner, '取り込みました。')
    await owner.getByRole('link', { name: new RegExp(`冬の街${n}`) }).click()
    await owner.getByText('物語を試す').waitFor()
    await owner.getByText('雪の街を歩く。').waitFor()
    await owner.getByRole('button', { name: new RegExp(`冬の街${n}\\.docxを`) }).waitFor()
    await go(owner, `/projects/${project}/specs`)
    await owner.getByRole('link', { name: new RegExp(`冬の街${n} タブ2`) }).click()
    await owner.getByRole('cell', { name: 'レンガ' }).waitFor()
    await owner.getByRole('img', { name: `冬の街${n} 画像1.png` }).waitFor()

    await load('目的を変えた')
    expect(await owner.getByText('内容を入れ替えます').count()).toBe(2)
    await button(owner, '2件を取り込む').click()
    await said(owner, '取り込みました。')
    expect(await owner.getByRole('link', { name: new RegExp(`冬の街${n}`) }).count()).toBe(1)
    await owner.getByRole('link', { name: new RegExp(`冬の街${n}`) }).click()
    await owner.getByText('目的を変えた').waitFor()
    await owner.getByText('第2版').waitFor()
    expect(await owner.getByRole('button', { name: new RegExp(`冬の街${n}\\.docxを`) }).count()).toBe(1)
  })

  it('担当分野のアイコンを選べ、容量は代表者だけが見られる', async () => {
    await go(owner, '/settings?tab=fields')
    await owner.getByLabel('新しい担当分野').fill(`検証${n}`)
    await button(owner, '虫（デバッグ）').click()
    await button(owner, '追加').click()
    await said(owner, `担当分野「検証${n}」を追加しました。`)
    const { data } = await api.from('fields').select('id,icon').eq('name', `検証${n}`).single()
    expect(data!.icon).toBe('bug')
    await rpc('delete_field', { p_id: data!.id })
    await button(owner, '容量').click()
    await owner.getByRole('progressbar', { name: '文字のデータ' }).waitFor()
    await owner.getByText('企画書の添付', { exact: true }).waitFor()
    await go(mika, '/settings?tab=usage')
    await mika.getByText('自分の情報').waitFor()
    expect(await button(mika, '容量').count()).toBe(0)
  })

  it('スマホでも、ホワイトボードとアンケートがはみ出さず、URLは新しいタブで開く', async () => {
    const p = await open(`mika-${n}`, true)
    for (const path of ['notes', 'board', 'surveys', 'specs']) {
      await go(p, `/projects/${project}/${path}`)
      await p.locator('h1').waitFor()
      await p.waitForTimeout(300)
      expect(await p.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390)
    }
    await go(p, `/projects/${project}`)
    const [tab] = await Promise.all([p.context().waitForEvent('page'), p.getByRole('link', { name: 'https://guide.example.com/start' }).tap()])
    expect(tab.url()).toContain('guide.example.com')
    await p.context().close()
  })

  it('画面のエラーが起きていない', () => expect(problems).toEqual([]))
})
