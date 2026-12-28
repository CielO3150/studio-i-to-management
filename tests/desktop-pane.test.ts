// Windows版で、右側に開いたページの幅が枠に合うことと、添付ファイルが画面の中で見られることを確認する。
// 準備: npx supabase start、npm run build。実行: DESKTOP_EXE=<electron の実行ファイル> npx vitest run tests/desktop-pane.test.ts
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { files } from './samples'

const PW = 'Correct-Horse-1'
const n = `d${Date.now().toString(36)}`
const META = '<meta name="viewport" content="width=device-width,initial-scale=1">'
const bar = (id: string, style: string) => `<div id="${id}" style="height:300px;background:#9ab;${style}">中身</div>`
const PAGES: Record<string, string> = {
  flexible: `${META}<body style="margin:0">${bar('x', '')}`,
  wide: `<body style="margin:0">${bar('x', 'width:1100px;margin:0 auto')}`,
  narrow: `<body style="margin:0">${bar('x', 'width:360px')}`,
  floating: `<body style="margin:0"><div style="position:absolute;left:0;top:0;width:360px">${bar('x', '')}</div>`,
  huge: `<body style="margin:0">${bar('x', 'width:3000px')}`,
  inner: `${META}<body style="margin:0"><div id="s" style="height:100vh;overflow:auto">${bar('x', 'width:900px;margin:0 auto')}</div>`,
  bleed: `${META}<body style="margin:0">${bar('x', '')}<div style="width:120vw;height:9px;background:red"></div>`,
  // 本文の途中だけが細いサイトは、そのままにする
  article: `${META}<body style="margin:0"><h1>見出し</h1><p id="x" style="width:340px;margin:0;background:#9ab">本文</p>`,
}
let app: ElectronApplication, page: Page, server: Server, base: string, api: SupabaseClient, project: string
const rpc = async <T>(name: string, args: object): Promise<T> => { const { data, error } = await api.rpc(name, args); if (error) throw new Error(error.message); return data }

beforeAll(async () => {
  const exe = process.env.DESKTOP_EXE
  if (!exe) throw new Error('DESKTOP_EXE に実行ファイルを指定してください。')
  const env = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)![0])
  if (!/127\.0\.0\.1|localhost/.test(env.API_URL)) throw new Error('ローカル環境以外では実行しません。')
  const pdf = files()['資料.pdf']
  server = createServer((q, r) => {
    const name = q.url!.slice(1)
    if (name === 'file.pdf') { r.setHeader('Content-Type', 'application/pdf'); r.end(pdf) } else { r.setHeader('Content-Type', 'text/html; charset=utf-8'); r.end(`<!doctype html><title>${name}</title>${PAGES[name] ?? ''}`) }
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const off = { auth: { persistSession: false } }
  const svc = createClient(env.API_URL, env.SECRET_KEY, off)
  await svc.auth.admin.createUser({ email: 'owner@studio.internal', password: PW, email_confirm: true })
  await svc.rpc('bootstrap_admin', { p_email: 'owner@studio.internal', p_name: '代表 太郎' })
  api = createClient(env.API_URL, env.PUBLISHABLE_KEY, off)
  await api.auth.signInWithPassword({ email: 'owner@studio.internal', password: PW })
  await api.rpc('password_changed')
  project = (await rpc<{ id: string }>('save_project', { p_id: null, p_version: null, p_data: { name: `幅 ${n}`, status: 'planning', platforms: [], members: [], summary: [...Object.keys(PAGES), 'file.pdf'].map((k) => `${base}/${k}`).join('\n') } })).id
  app = await _electron.launch({ executablePath: resolve(exe), args: [...(process.env.DESKTOP_ARGS?.split(' ') ?? []), `--user-data-dir=${mkdtempSync(resolve(tmpdir(), 'studio-'))}`] })
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByLabel('ログインID').fill('owner')
  await page.getByLabel('パスワード').fill(PW)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await page.getByText('自分の担当タスク').waitFor()
  await page.goto(`app://studio/projects/${project}`)
}, 90_000)
afterAll(async () => { await app?.evaluate(({ app: a }) => a.exit(0)).catch(() => {}); server?.close() })

type Webview = HTMLElement & { executeJavaScript(code: string): Promise<unknown>; getTitle(): string }
const inside = <T>(code: string) => page.evaluate((c) => (document.querySelector('webview') as Webview).executeJavaScript(c), code) as Promise<T>
const LOOK = `(() => { const r = document.getElementById('x').getBoundingClientRect(), w = document.documentElement.clientWidth, s = document.getElementById('s'); return { left: Math.round(r.left), right: Math.round(w - r.right), page: w, body: Math.round(r.width), scroll: Math.max(document.documentElement.scrollWidth - w, s ? s.scrollWidth - s.clientWidth : 0) } })()`
async function open(name: string) {
  await page.getByRole('link', { name: `${base}/${name}`, exact: true }).click()
  await page.waitForFunction((t) => { try { return (document.querySelector('webview') as Webview).getTitle() === t } catch { return false } }, name)
  await page.waitForTimeout(2400)
  return look()
}
const look = () => inside<{ left: number; right: number; page: number; body: number; scroll: number }>(LOOK)
const pane = () => page.locator('webview').evaluate((e) => e.clientWidth)
const even = (r: { left: number; right: number }) => expect(Math.abs(r.left - r.right)).toBeLessThanOrEqual(3)

describe('右側に開くページの幅', { timeout: 30_000 }, () => {
  it('幅が変わるサイトは、枠の幅いっぱいに表示する', async () => {
    const r = await open('flexible')
    expect(Math.abs(r.page - (await pane()))).toBeLessThan(3)
    expect(r).toMatchObject({ left: 0, right: 0, scroll: 0 })
  })
  it('枠より広いサイトは、縮めて全体を見せる', async () => {
    const r = await open('wide')
    expect(r.scroll).toBeLessThanOrEqual(2); expect(r.body).toBe(1100); even(r)
  })
  it('枠の幅を変えると、合わせ直す', async () => {
    const before = await pane()
    await page.getByRole('separator').press('ArrowRight')
    await page.getByRole('separator').press('ArrowRight')
    await page.waitForTimeout(1200)
    expect(await pane()).toBeLessThan(before)
    const r = await look()
    expect(r.scroll).toBeLessThanOrEqual(2); even(r)
  })
  it.each(['narrow', 'floating'])('左に寄ったままの細いサイトは、中央に置く(%s)', async (name) => {
    const r = await open(name)
    expect(r.body).toBe(360); expect(r.left).toBeGreaterThan(50); even(r)
  })
  it('縮めても入り切らないサイトは、中央を見せる', async () => {
    const r = await open('huge')
    expect(r.scroll).toBeGreaterThan(100); expect(r.left).toBeLessThan(0); even(r)
  })
  it('中の枠で動かすサイトも、縮めて全体を見せる', async () => {
    const r = await open('inner')
    expect(r.scroll).toBeLessThanOrEqual(2); expect(r.body).toBe(900)
  })
  it('幅が変わるサイトは、はみ出した飾りや細い段落があっても崩さない', async () => {
    expect(Math.abs((await open('bleed')).page - (await pane()))).toBeLessThan(3)
    expect((await open('article')).left).toBe(0)
  })
  it('PDFのURLも、その場に表示する', async () => {
    await page.getByRole('link', { name: `${base}/file.pdf`, exact: true }).click()
    await page.waitForTimeout(2500)
    expect(await inside('document.contentType')).toBe('application/pdf')
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  })
})

it('資料を別の窓で開き、最前面に固定できる', { timeout: 30_000 }, async () => {
  const survey = (await rpc<{ id: string }>('save_survey', { p_id: null, p_version: null, p_data: { project_id: project, title: `固定 ${n}`, questions: [{ id: 'q1', section: '', text: '見やすいですか。' }] } })).id
  await page.goto(`app://studio/projects/${project}/surveys/${survey}`)
  const open = async (name: string) => { const [w] = await Promise.all([app.waitForEvent('window', (x) => x.url().includes('window=1')), page.getByRole('button', { name, exact: true }).click()]); w.setDefaultTimeout(10_000); return w }
  const top = async (w: Page) => (await app.browserWindow(w)).evaluate((b) => (b as unknown as { isAlwaysOnTop(): boolean }).isAlwaysOnTop())
  const w = await open('最前面に固定して開く')
  await w.getByRole('heading', { name: `固定 ${n}` }).waitFor()
  expect(await w.getByRole('navigation').count()).toBe(0)
  expect(await top(w)).toBe(true)
  await w.getByRole('button', { name: 'まる' }).click()
  await w.getByText('保存済み').waitFor()
  await w.getByRole('button', { name: '固定を外す' }).click()
  await w.getByRole('button', { name: '最前面に固定' }).waitFor()
  expect(await top(w)).toBe(false)
  if (process.env.SHOT_WINDOW) await w.screenshot({ path: process.env.SHOT_WINDOW })
  // 同じものをもう一度開くと、窓を増やさずに手前へ出す
  await page.getByRole('button', { name: '別の窓で開く' }).click()
  await page.waitForTimeout(500)
  expect(app.windows().filter((x) => x.url().startsWith('app:'))).toHaveLength(2)
  await w.close()
  // URL も別の窓で開ける。アプリの外のアドレスは受け付けない
  await page.goto(`app://studio/projects/${project}`)
  await page.getByRole('link', { name: `${base}/wide`, exact: true }).click()
  const url = await open('別の窓で開く')
  await url.locator('webview').waitFor()
  expect(await url.locator('webview').evaluate((e) => [e.clientWidth, e.clientHeight > 500])).toEqual([await url.evaluate(() => innerWidth), true])
  // 右側に残すと、同じサイトの拡大率を取り合うため、別の窓へ移したら閉じる
  await page.locator('webview').waitFor({ state: 'detached' })
  await url.waitForTimeout(2400)
  const seen = await url.evaluate((c) => (document.querySelector('webview') as Webview).executeJavaScript(c), LOOK) as { left: number; right: number }
  expect(seen.left).toBeLessThan(0); even(seen)
  if (process.env.SHOT_WINDOW) { await url.screenshot({ path: `${process.env.SHOT_WINDOW}.url.png` }) }
  await url.close()
  await expect(page.evaluate(() => window.studioDesktop!.openWindow('//example.com/', false))).rejects.toThrow()
})

it('添付ファイルを、ダウンロードせずに画面の中で見られる', { timeout: 60_000 }, async () => {
  await page.goto(`app://studio/projects/${project}/specs/new`)
  const all = files()
  await page.getByLabel('添付ファイル').setInputFiles(Object.entries(all).map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer })))
  const view = page.getByRole('complementary', { name: '開いているファイル' })
  const show = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await show('資料.pdf')
  await view.getByRole('img', { name: '1ページ' }).locator('canvas').waitFor()
  await show('表.xlsx')
  await view.getByRole('cell', { name: '1,234' }).waitFor()
  await show('効果音.wav')
  await expect.poll(() => view.locator('audio').evaluate((a: HTMLAudioElement) => a.readyState)).toBeGreaterThan(0)
  await show('説明.docx')
  await view.getByText('Wordの本文').waitFor()
})
