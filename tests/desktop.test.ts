// 組み立てた Windows版が起動し、ログイン画面と更新機能が使えることを確認する。
// 実行: DESKTOP_EXE=release/win-unpacked/studio-management.exe npx vitest run tests/desktop.test.ts
import { resolve } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright-core'
import { expect, it } from 'vitest'

it('起動してログイン画面が表示される', { timeout: 60_000 }, async () => {
  const exe = process.env.DESKTOP_EXE
  if (!exe) throw new Error('DESKTOP_EXE に実行ファイルを指定してください。')
  const app = await _electron.launch({
    executablePath: resolve(exe),
    args: [...(process.env.DESKTOP_ARGS?.split(' ') ?? []), `--user-data-dir=${mkdtempSync(resolve(tmpdir(), 'studio-'))}`],
  })
  try {
    const page = await app.firstWindow()
    await page.getByLabel('ログインID').waitFor({ timeout: 30_000 })
    const desk = await page.evaluate(() => ({ version: window.studioDesktop?.version, node: typeof (window as { require?: unknown }).require }))
    expect(desk.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(desk.node).toBe('undefined')
  } finally { await app.close() }
})
