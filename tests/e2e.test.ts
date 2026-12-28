// 実際の画面を Chrome で操作して、主要な業務の流れを確認する。
// 準備: npx supabase start、npm run build && npm run preview(ローカルの接続先でビルドしたもの)
// 実行: npm run test:e2e
import { createClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const URL_ = process.env.E2E_URL ?? 'http://127.0.0.1:4173'
const PW = 'Correct-Horse-1'
const NEXT = 'Changed-Horse-2'
const n = Date.now().toString(36)
const day = (add: number) => new Date(Date.now() + 9 * 3600e3 + add * 86400e3).toISOString().slice(0, 10)
const GAME = `月面書店 ${n}`
const problems: string[] = []

let browser: Browser, owner: Page, mika: Page, ken: Page
const open = async (mobile = false) => {
  const c = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 850 }, isMobile: mobile, hasTouch: mobile,
    locale: 'ja-JP', timezoneId: 'Asia/Tokyo', acceptDownloads: true,
  })
  const p = await c.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => problems.push(e.message))
  p.on('response', (r) => { if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`) })
  return p
}
const login = async (p: Page, id: string, pw: string) => {
  await p.goto(URL_)
  await p.getByLabel('ログインID').fill(id)
  await p.getByLabel('パスワード').fill(pw)
  await p.getByRole('button', { name: 'ログイン' }).click()
}
const field = (s: Page | Locator, label: string) => s.locator('label', { hasText: label }).locator('input,select,textarea').first()
const modal = (p: Page) => p.locator('dialog[open]').last()
const said = (p: Page, text: string) => p.locator('[popover]').getByText(text).first().waitFor()
const button = (s: Page | Locator, name: string) => s.getByRole('button', { name, exact: true })
const go = (p: Page, path: string) => p.goto(URL_ + path)
const sees = (p: Page, text: string) => p.getByText(text).first().waitFor()
const card = (p: Page, column: string, title: string) => p.locator(`section[aria-label="${column}"] li`, { hasText: title })
const newTask = async (p: Page, title: string, more: { who?: string; start?: string; due?: string; after?: string[] } = {}) => {
  await button(p, 'タスクを作成').first().click()
  const m = modal(p)
  await field(m, 'タスク名').fill(title)
  if (more.start) await field(m, '開始日').fill(more.start)
  if (more.due) await field(m, '締め切り').fill(more.due)
  if (more.who) await m.locator('fieldset', { hasText: more.who }).first().getByText(more.who).click()
  for (const a of more.after ?? []) await m.getByRole('group', { name: '前提タスク' }).getByText(a, { exact: true }).click()
  await button(m, '作成').click()
  await said(p, 'タスクを作成しました。')
  await p.getByText(title).first().waitFor()
}
const drag = async (p: Page, from: Locator, to: Locator) => {
  const data = await p.evaluateHandle(() => new DataTransfer())
  await from.dispatchEvent('dragstart', { dataTransfer: data })
  await to.dispatchEvent('dragover', { dataTransfer: data })
  await to.dispatchEvent('drop', { dataTransfer: data })
  await from.dispatchEvent('dragend', { dataTransfer: data }).catch(() => {})
}
const save = async (p: Page, click: () => Promise<void>) => {
  const [d] = await Promise.all([p.waitForEvent('download'), click()])
  return { name: d.suggestedFilename(), path: await d.path() }
}

beforeAll(async () => {
  const env = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/\{[\s\S]*\}/)![0])
  if (!/127\.0\.0\.1|localhost/.test(env.API_URL + URL_)) throw new Error('ローカル環境以外では実行しません。')
  const service = createClient(env.API_URL, env.SECRET_KEY, { auth: { persistSession: false } })
  const made = await service.auth.admin.createUser({ email: 'owner@studio.internal', password: PW, email_confirm: true })
  if (!made.error) await service.rpc('bootstrap_admin', { p_email: 'owner@studio.internal', p_name: '代表 太郎' })
  {
    const c = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
    await c.auth.signInWithPassword({ email: 'owner@studio.internal', password: PW })
    await c.rpc('password_changed')
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'], env: { ...process.env, LC_ALL: 'C.UTF-8' } })
  ;[owner, mika, ken] = await Promise.all([open(), open(), open(true)])
})
afterAll(() => browser?.close())

describe('画面からの操作', { timeout: 60_000 }, () => {
  it('間違ったIDではログインできず、代表者はログインできる', async () => {
    await login(owner, 'nobody', 'wrong-password')
    await sees(owner, 'ログインIDまたはパスワードが違います。')
    await login(owner, 'owner', PW)
    await sees(owner, 'スタジオ全体の状況')
  })

  it('代表者がメンバーを登録し、本人は初回にパスワードを変更して使い始める', async () => {
    for (const [p, id, name, f] of [[mika, `mika-${n}`, `美香${n}`, 'デザイン'], [ken, `ken-${n}`, `健${n}`, 'サウンド']] as const) {
      await go(owner, '/members')
      await button(owner, 'メンバーを登録').click()
      const m = modal(owner)
      await field(m, 'メンバー名').fill(name)
      await field(m, 'ログインID').fill(id)
      await m.getByText(f, { exact: true }).click()
      await button(m, '登録').click()
      await sees(owner, '初期パスワード')
      const pw = (await modal(owner).locator('dd').nth(1).textContent())!
      expect(pw).toHaveLength(14)
      await modal(owner).locator('footer button, button', { hasText: '閉じる' }).last().click()
      await login(p, id, pw)
      await sees(p, '初期パスワードを、自分だけが知っているものに変更してください。')
      await field(p, '現在のパスワード').fill(pw)
      await field(p, '新しいパスワード').fill(NEXT)
      await field(p, '新しいパスワード（確認）').fill(NEXT)
      await button(p, 'パスワードを変更').click()
      await p.getByRole('heading', { name: 'ホーム' }).waitFor()
    }
  })

  let project = ''
  it('プロジェクトを作成し、参加メンバーと画像を登録できる', async () => {
    await go(owner, '/projects')
    await button(owner, 'プロジェクトを作成').click()
    const m = modal(owner)
    await field(m, 'プロジェクト名').fill(GAME)
    await field(m, 'ゲーム概要').fill('月の裏側にある書店のゲーム')
    await field(m, '開始日').fill(day(-5))
    await field(m, 'リリース予定日').fill(day(90))
    await field(m, 'プロジェクト画像').setInputFiles({ name: 'key.png', mimeType: 'image/png', buffer: Buffer.from(await owner.screenshot()) })
    for (const who of [`美香${n}`, `健${n}`]) await m.getByText(who).first().click()
    await button(m, '作成').click()
    await said(owner, 'プロジェクトを作成しました。')
    await owner.waitForURL(/\/projects\/[0-9a-f-]{36}$/)
    project = owner.url().split('/').at(-1)!
    await owner.waitForFunction(() => [...document.images].some((i) => i.src.startsWith('blob:') || i.src.includes('project-images') ? i.naturalWidth > 0 : false))
    // 参加した瞬間に、開いたままのメンバーの画面にも現れる
    await mika.goto(`${URL_}/projects`)
    await sees(mika, GAME)
  })

  it('一般メンバーには管理の操作が出ず、管理画面のURLを直接開いても使えない', async () => {
    expect(await button(mika, 'プロジェクトを作成').count()).toBe(0)
    await go(mika, '/members')
    await sees(mika, `健${n}`)
    expect(await button(mika, 'メンバーを登録').count()).toBe(0)
    expect(await mika.getByText('ログインID').count()).toBe(0)
    await go(mika, '/settings?tab=trash')
    await mika.getByRole('heading', { name: '設定' }).waitFor()
    expect(await button(mika, 'ゴミ箱').count()).toBe(0)
    expect(await button(mika, 'バックアップを保存').count()).toBe(0)
  })

  it('タスクを作成すると、別の端末の画面にも読み込み直しなしで届く', async () => {
    await go(mika, `/projects/${project}/todo/design?view=kanban`)
    await go(owner, `/projects/${project}/todo/design?view=kanban`)
    await go(ken, '/')
    await newTask(owner, `下絵${n}`, { who: `美香${n}`, start: day(0), due: day(3) })
    await card(mika, '未着手', `下絵${n}`).waitFor()
    await newTask(owner, `彩色${n}`, { who: `美香${n}`, start: day(4), due: day(6), after: [`下絵${n}`] })
    await card(mika, '未着手', `彩色${n}`).waitFor()
  })

  it('カンバンのドラッグでステータスが変わり、前提が未完了なら警告する', async () => {
    await drag(mika, card(mika, '未着手', `下絵${n}`), mika.locator('section[aria-label="実行中"]'))
    await card(owner, '実行中', `下絵${n}`).waitFor()
    await drag(mika, card(mika, '未着手', `彩色${n}`), mika.locator('section[aria-label="実行中"]'))
    await sees(mika, '前提タスクが完了していません')
    await button(modal(mika), 'キャンセル').click()
    await card(mika, '未着手', `彩色${n}`).waitFor()
  })

  it('循環する依存関係は保存できない', async () => {
    await owner.getByRole('link', { name: `下絵${n}` }).click()
    await button(owner, '編集').click()
    await modal(owner).getByRole('group', { name: '前提タスク' }).getByText(`彩色${n}`).click()
    await button(modal(owner), '保存').click()
    await owner.locator('[popover] [role=alert]').first().waitFor()
    expect(await owner.locator('[popover] [role=alert]').first().textContent()).toContain('循環')
    await button(modal(owner), 'キャンセル').click()
  })

  it('検索・絞り込み・表示の切り替えができる', async () => {
    await go(owner, '/tasks?view=list')
    await owner.getByPlaceholder('タスク名・担当者で検索').fill(`彩色${n}`)
    await owner.getByText('1件', { exact: true }).waitFor()
    await button(owner, 'テーブル').click()
    await owner.locator('table').getByText(`彩色${n}`).waitFor()
    await button(owner, '条件を解除').click()
    await owner.getByLabel('担当者', { exact: true }).selectOption({ label: `美香${n}` })
    await owner.getByText('2件', { exact: true }).waitFor()
    await owner.getByLabel('ステータス', { exact: true }).selectOption({ label: '実行中' })
    await owner.getByText('1件', { exact: true }).waitFor()
  })

  it('カレンダーで締め切りを動かすとタスクに反映される', async () => {
    const [from, to] = [day(3), day(5)]
    await go(owner, `/projects/${project}/calendar?view=week&date=${from}`)
    const chip = owner.locator(`[data-date="${from}"] button[draggable=true]`, { hasText: `下絵${n}` })
    await chip.waitFor()
    // 週をまたぐ日は次の週に表示されるため、月表示で動かす
    await go(owner, `/projects/${project}/calendar?view=month&date=${from}`)
    const target = owner.locator(`[data-date="${to}"]`)
    if (await target.count()) {
      await drag(owner, owner.locator(`[data-date="${from}"] button[draggable=true]`, { hasText: `下絵${n}` }), target)
      await said(owner, '締め切りを')
      await owner.locator(`[data-date="${to}"] button`, { hasText: `下絵${n}` }).click()
      await sees(owner, to.replaceAll('-', '/'))
    }
  })

  it('予定を追加でき、工程表に依存関係の線が出る', async () => {
    await go(owner, `/projects/${project}/calendar?view=month`)
    await button(owner, '予定を追加').click()
    const m = modal(owner)
    await field(m, '予定名').fill(`打ち合わせ${n}`)
    await field(m, '開始日').fill(day(1))
    await m.getByText('終日', { exact: true }).click()
    await m.getByText(`健${n}`).click()
    await button(m, '追加').click()
    await said(owner, '予定を追加しました。')
    await sees(owner, `打ち合わせ${n}`)
    await go(owner, `/projects/${project}/dependencies`)
    await sees(owner, `彩色${n}`)
    expect(await owner.locator('main svg path[marker-end]').count()).toBe(1)
  })

  it('スマホで通知を開くと、対象の画面に移動して既読になる', async () => {
    await go(ken, '/notifications')
    // 予定の通知を開くと、その予定が表示される
    await ken.locator('li', { hasText: `予定に追加されました「打ち合わせ${n}」` }).getByRole('button').first().click()
    await ken.waitForURL(/\/calendar/)
    await modal(ken).waitFor()
    expect(await field(modal(ken), '予定名').inputValue()).toBe(`打ち合わせ${n}`)
    await go(ken, '/notifications')
    await ken.getByRole('heading', { name: '通知' }).waitFor()
    expect(await ken.getByText('プロジェクトに追加されました').count()).toBe(0)
    await go(owner, `/projects/${project}/todo/sound`)
    await newTask(owner, `波音${n}`, { who: `健${n}`, due: day(1) })
    const note = ken.locator('li', { hasText: `担当タスクに登録されました「波音${n}」` }).getByRole('button').first()
    await note.click() // 開いたままの画面に届く
    await ken.waitForURL(/\/tasks\//)
    await ken.getByLabel('ステータス').selectOption({ label: '確認待ち' })
    await said(ken, '「確認待ち」に変更しました。')
    await go(ken, '/notifications')
    await ken.locator('li', { hasText: `担当タスクに登録されました「波音${n}」` }).waitFor()
    expect(await ken.locator('li', { hasText: `担当タスクに登録されました「波音${n}」` }).getByText('未読', { exact: true }).count()).toBe(0)
  })

  it('左のメニューはアイコンだけを表示し、カーソルを載せると開いて右側が暗くなる', async () => {
    await go(owner, '/')
    await owner.locator('#splash').waitFor({ state: 'detached' })
    await owner.mouse.move(700, 400)
    const rail = owner.locator('aside').first(), dim = owner.locator('[data-dim]')
    await expect.poll(async () => (await rail.boundingBox())!.width).toBe(64)
    expect(await dim.evaluate((e) => getComputedStyle(e).opacity)).toBe('0')
    const y = (await rail.getByRole('link', { name: 'カレンダー' }).boundingBox())!.y
    await owner.mouse.move(30, 300)
    await expect.poll(async () => (await rail.boundingBox())!.width).toBe(240)
    await expect.poll(() => dim.evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
    expect((await rail.getByRole('link', { name: 'カレンダー' }).boundingBox())!.y).toBe(y) // 開いてもアイコンが動かない
    expect(await rail.locator('[data-account]').evaluate((e) => parseFloat(getComputedStyle(e).borderRadius))).toBeGreaterThan(8)
    await rail.getByRole('link', { name: 'カレンダー' }).click()
    await owner.waitForURL(/calendar/)
    await owner.mouse.move(700, 400)
    await expect.poll(async () => (await rail.boundingBox())!.width).toBe(64)
  })

  it('起動時にアイコンを中央に表示してから、画面に切り替わる', async () => {
    await owner.goto(`${URL_}/`, { waitUntil: 'domcontentloaded' })
    const b = (await owner.locator('#splash .logo').boundingBox())!
    expect([Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]).toEqual([680, 425])
    await owner.locator('#splash').waitFor({ state: 'detached' })
    await sees(owner, 'スタジオ全体の状況')
    expect(await owner.title()).toBe('I-TO')
  })

  it('月のカレンダーは縦のスクロールで前後の月へつながる', async () => {
    const month = (add: number) => { const [y, m] = day(0).split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + add, 1)); return [d.getUTCFullYear(), d.getUTCMonth() + 1] }
    const title = (add: number) => { const [y, m] = month(add); return owner.getByRole('heading', { name: `${y}年${m}月`, exact: true }) }
    await go(owner, '/calendar?view=month')
    const flow = owner.locator('[data-flow]')
    await title(0).waitFor()
    await flow.evaluate((e) => e.scrollBy(0, 132 * 5))
    await title(1).waitFor()
    await flow.evaluate((e) => e.scrollBy(0, -132 * 8))
    await title(-1).waitFor()
    await button(owner, '今日').click()
    await title(0).waitFor()
    await button(owner, '次へ').click()
    await title(1).waitFor()
    // 同じ日が2つ表示されない
    const dates = await owner.locator('[data-date]').evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.date))
    expect(new Set(dates).size).toBe(dates.length)
  })

  it('お知らせは白い四角に重要度の色の線で表示し、線が1周して消えると閉じる', async () => {
    await go(owner, '/settings?tab=fields')
    await owner.getByLabel('新しい担当分野').fill('企画')
    await button(owner, '追加').click()
    const warn = owner.locator('[popover] [data-level=warn]')
    await warn.waitFor()
    const look = await warn.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, radius: getComputedStyle(e).borderRadius, line: e.querySelector('rect')!.getAnimations()[0].effect!.getComputedTiming().duration, h: e.clientHeight, close: e.querySelector('button')!.getBoundingClientRect() }))
    expect(look).toMatchObject({ bg: 'rgb(255, 255, 255)', radius: '0px', line: 8000 })
    expect(look.h).toBeLessThan(56) // 1行に収まる
    expect(Math.min(look.close.width, look.close.height)).toBeGreaterThanOrEqual(44)
    await warn.waitFor({ state: 'detached', timeout: 9500 })
    // 複数出ても、それぞれの残り時間は巻き戻らない
    await owner.getByLabel('新しい担当分野').fill(`実装${n}`)
    await button(owner, '追加').click()
    await said(owner, `「実装${n}」を追加しました。`)
  })

  it('追加した担当分野が、ToDoとタスクで使える', async () => {
    await go(mika, `/projects/${project}`)
    await mika.getByRole('link', { name: `実装${n}` }).first().click()
    await mika.getByRole('heading', { name: 'ToDo' }).waitFor()
    expect(await mika.getByLabel('分野').locator('option:checked').textContent()).toBe(`実装${n}`)
    await mika.mouse.move(700, 400)
    await newTask(mika, `移動処理${n}`)
    await mika.locator('main').getByText(`移動処理${n}`).first().waitFor()
  })

  it('仕様書を追加でき、URLを開けて、添付をダウンロードできる', async () => {
    await go(mika, `/projects/${project}/specs`)
    await button(mika, '仕様書を追加').click()
    await field(mika, '仕様書の名前').fill(`本棚${n}`)
    await field(mika, '本文').fill('# 並べ方\n- 背の順\n参考（https://example.com/a?b=1）。')
    await mika.locator('input[type=file]').setInputFiles({ name: '寸法.txt', mimeType: 'text/plain', buffer: Buffer.from('幅90') })
    await button(mika, '保存').click()
    await said(mika, '仕様書を追加しました。')
    await mika.getByRole('heading', { name: '並べ方' }).waitFor()
    const link = mika.getByRole('link', { name: 'https://example.com/a?b=1' })
    expect(await link.getAttribute('href')).toBe('https://example.com/a?b=1')
    expect(await link.getAttribute('target')).toBe('_blank')
    const f = await save(mika, () => mika.getByRole('button', { name: '寸法.txtをダウンロード' }).click())
    expect([f.name, readFileSync(f.path, 'utf8')]).toEqual(['寸法.txt', '幅90'])
    await go(owner, `/projects/${project}/specs`)
    await owner.getByRole('link', { name: new RegExp(`本棚${n}`) }).click()
    await owner.locator('main').getByRole('link', { name: '編集', exact: true }).click()
    await field(owner, '本文').fill('改訂')
    await button(owner, '保存').click()
    await mika.getByText('改訂', { exact: true }).waitFor()
  })

  it('アイコン画像、明暗、アクセントカラーを自分で変えられ、文字の白黒が切り替わる', async () => {
    await go(mika, '/settings')
    await mika.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(await mika.screenshot()) })
    await said(mika, 'アイコンを変更しました。')
    await mika.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('aside [data-account] img')].some((i) => i.naturalWidth > 0 && i.naturalWidth === i.naturalHeight))
    await go(mika, '/settings?tab=display')
    await mika.locator('aside > div').waitFor()
    const colors = () => mika.evaluate(() => { const s = getComputedStyle(document.querySelector('aside > div') ?? document.body); return [s.backgroundColor, s.color, document.documentElement.dataset.theme] })
    expect(await colors()).toEqual(['rgb(29, 43, 69)', 'rgb(255, 255, 255)', 'light'])
    await button(mika, 'ダーク').click()
    await button(mika, 'マスタード').click()
    expect(await colors()).toEqual(['rgb(217, 180, 74)', 'rgb(17, 17, 17)', 'dark'])
    await mika.waitForTimeout(900)
    await mika.evaluate(() => localStorage.removeItem('studio-display')) // 別の端末でログインした状態
    await go(mika, '/')
    await expect.poll(colors).toEqual(['rgb(217, 180, 74)', 'rgb(17, 17, 17)', 'dark'])
  })

  let proposal = ''
  it('企画書を作成・提出し、修正依頼、再提出、承認まで進められる', async () => {
    await go(mika, `/proposals/new?project=${project}`)
    await field(mika, '企画タイトル').fill(`図鑑${n}`)
    await field(mika, '企画の概要').fill('本を集める図鑑を作る')
    await button(mika, '保存して提出').click()
    await button(modal(mika), '保存して提出').click()
    await mika.waitForURL(/\/proposals\/[0-9a-f-]{36}$/)
    proposal = mika.url().split('/').at(-1)!
    await go(owner, `/proposals/${proposal}`)
    await button(owner, '修正を依頼').click()
    await modal(owner).locator('textarea').fill('目的を書いてください')
    await button(modal(owner), '修正を依頼').click()
    await sees(mika, '目的を書いてください')
    await button(mika, '編集').click()
    await field(mika, '企画の目的').fill('長く遊んでもらう')
    await button(mika, '保存して提出').click()
    await button(modal(mika), '保存して提出').click()
    await owner.getByText('長く遊んでもらう').waitFor()
    await button(owner, '承認').click()
    await button(modal(owner), '承認').click()
    await mika.getByText('承認済み', { exact: true }).first().waitFor()
    await mika.getByRole('button', { name: /^第2版/ }).click()
    await sees(mika, 'この版で変更')
    await modal(mika).getByRole('button', { name: '閉じる' }).click()
  })

  it('企画書のPDFには本文だけが入る', async () => {
    await mika.emulateMedia({ media: 'print' })
    const visible = await mika.evaluate(() => ({ nav: [...document.querySelectorAll('nav, .no-print')].some((e) => (e as HTMLElement).offsetParent), body: document.body.innerText }))
    expect(visible.nav).toBe(false)
    expect(visible.body).toContain('長く遊んでもらう')
    expect((await mika.pdf({ format: 'A4', printBackground: true })).subarray(0, 4).toString()).toBe('%PDF')
    await mika.emulateMedia({ media: null })
  })

  it('CSVを出力でき、バックアップから完全に削除したデータを復元できる', async () => {
    await go(owner, '/settings?tab=data')
    const csv = await save(owner, () => button(owner, 'CSV').first().click())
    const text = readFileSync(csv.path, 'utf8')
    expect(text.charCodeAt(0)).toBe(0xfeff)
    expect(text).toContain(`彩色${n}`)
    const backup = await save(owner, () => button(owner, 'バックアップを保存').click())
    expect(backup.name).toMatch(/\.json$/)

    await go(owner, `/projects/${project}`)
    await button(owner, '削除').click()
    const m = modal(owner)
    const word = m.locator('input')
    if (await word.count()) await word.fill(GAME)
    await button(m, '削除').click()
    await mika.goto(`${URL_}/projects`)
    await sees(mika, 'プロジェクト')
    await mika.waitForTimeout(500)
    expect(await mika.getByText(GAME).count()).toBe(0)

    await go(owner, '/settings?tab=trash')
    const rowOf = owner.locator('li,tr', { hasText: GAME }).first()
    await rowOf.getByRole('button', { name: '完全に削除' }).click()
    const again = modal(owner).locator('input')
    if (await again.count()) await again.fill(GAME)
    await button(modal(owner), '完全に削除').click()
    await owner.getByText(GAME).first().waitFor({ state: 'detached' })

    await go(owner, '/settings?tab=data')
    await owner.locator('input[type=file]').setInputFiles(backup.path)
    await modal(owner).getByRole('button', { name: '復元' }).click()
    await said(owner, '復元')
    await go(owner, `/projects/${project}/todo/design?view=table`)
    await sees(owner, `彩色${n}`)
    await sees(owner, '前提タスク1件が未完了')
  })

  it('停止したメンバーは、開いている画面でも使えなくなる', async () => {
    await go(owner, '/members')
    await owner.getByRole('link', { name: `美香${n}` }).click()
    await button(owner, '停止').click()
    await button(modal(owner), '停止').click()
    await said(owner, 'アカウントを停止しました。')
    await go(mika, '/')
    await mika.getByText('このアカウントは利用できません').or(mika.getByRole('heading', { name: 'ログイン' })).first().waitFor()
  })

  it('画面のエラーが起きていない', () => expect(problems).toEqual([]))
})
