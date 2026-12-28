// Windows版の本体。画面は Web 版と同じ dist を読み込み、オンラインの Supabase に接続する。
const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } = require('electron')
const { autoUpdater } = require('electron-updater')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ORIGIN = 'app://studio'
const DIST = path.join(__dirname, '..', 'dist')
const CHECK_EVERY = 4 * 60 * 60 * 1000
const local = app.isPackaged ? '' : ' http://127.0.0.1:* ws://127.0.0.1:*'
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "media-src 'self' blob:",
  `img-src 'self' data: blob: https://*.supabase.co${local}`,
  `connect-src 'self' https://*.supabase.co wss://*.supabase.co${local}`,
  "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ')

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
if (!app.requestSingleInstanceLock()) app.quit()

let win = null

// 画面のファイルを返す。ファイルがないパスは画面の URL とみなして index.html を返す。
async function serve(request) {
  const url = new URL(request.url)
  if (url.host !== 'studio') return new Response('Not found', { status: 404 })
  let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)))
  const inside = file.startsWith(DIST + path.sep)
  if (!inside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(url.pathname)) return new Response('Not found', { status: 404 })
    file = path.join(DIST, 'index.html')
  }
  const res = await net.fetch(pathToFileURL(file).toString())
  const headers = new Headers(res.headers)
  headers.set('Content-Security-Policy', CSP)
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(res.body, { status: res.status, headers })
}

const boundsFile = (name) => path.join(app.getPath('userData'), `${name}.json`)
function savedBounds(name) {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(name), 'utf8'))
    if (b.width >= 300 && b.height >= 240) return b
  } catch { /* 初回は既定の大きさで開く */ }
  return {}
}

const isOurs = (url) => url === ORIGIN || url.startsWith(`${ORIGIN}/`)
const isWeb = (url) => /^https?:\/\//.test(url)
const openOutside = (url) => { if (isWeb(url)) void shell.openExternal(url) }
// 並べて開くページは、アプリのデータと切り離した領域で表示する
const PAGES = 'persist:pages'

function newWindow(name, size) {
  const { width, height, maximized } = savedBounds(name)
  const w = new BrowserWindow({
    ...size, width: width ?? size.width, height: height ?? size.height, show: false,
    title: 'I-TO', backgroundColor: '#f5f6f8', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false, webviewTag: true, additionalArguments: [`--studio-version=${app.getVersion()}`],
    },
  })
  if (maximized) w.maximize()
  w.once('ready-to-show', () => w.show())
  w.on('close', () => {
    const b = w.getNormalBounds()
    try { fs.writeFileSync(boundsFile(name), JSON.stringify({ width: b.width, height: b.height, maximized: w.isMaximized() })) } catch { /* 次回は既定の大きさ */ }
  })
  // 保存していない入力があるときの確認
  w.webContents.on('will-prevent-unload', (event) => {
    const leave = dialog.showMessageBoxSync(w, {
      type: 'warning', buttons: ['画面に戻る', '破棄して閉じる'], defaultId: 0, cancelId: 0,
      message: '保存していない内容があります。', detail: 'このまま閉じると、入力した内容は失われます。',
    }) === 1
    if (leave) event.preventDefault()
  })
  // 外部のページはアプリの中では開かず、いつものブラウザで開く
  w.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  w.webContents.on('will-navigate', (event, url) => { if (!isOurs(url)) { event.preventDefault(); openOutside(url) } })
  // 右側に並べて開くページ。アプリの機能には触れさせず、http と https だけを表示する。plugins は PDF を表示するために使う
  w.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, plugins: true })
    if (!isWeb(params.src) || params.partition !== PAGES) event.preventDefault()
  })
  w.webContents.on('did-attach-webview', (_event, page) => {
    // 新しいタブで開くリンクは、同じ場所に表示する
    page.setWindowOpenHandler(({ url }) => { if (isWeb(url)) void page.loadURL(url).catch(() => {}); return { action: 'deny' } })
    const guard = (event, url) => { if (!isWeb(url)) event.preventDefault() }
    page.on('will-navigate', guard)
    page.on('will-redirect', guard)
  })
  return w
}
function createWindow() {
  win = newWindow('window', { width: 1360, height: 860, minWidth: 400, minHeight: 500 })
  win.on('closed', () => { win = null })
  void win.loadURL(`${ORIGIN}/`)
}

// ほかのアプリの上に出し続ける。Windows ではタスクバーや、枠なしで全画面にしたゲームより手前になる
const pin = (w, on) => { w.setAlwaysOnTop(on, 'screen-saver'); return w.isAlwaysOnTop() }
const others = new Map()
function openWindow(target, pinned) {
  const url = new URL(target, `${ORIGIN}/`)
  if (!target.startsWith('/') || url.host !== 'studio' || url.protocol !== 'app:') throw new Error('forbidden')
  // 同じものを開いているときは、その窓を手前に出す
  let w = others.get(url.href)
  if (!w) {
    w = newWindow('popout', { width: 480, height: 720, minWidth: 320, minHeight: 260 })
    others.set(url.href, w)
    w.on('closed', () => others.delete(url.href))
    void w.loadURL(url.href)
  } else { if (w.isMinimized()) w.restore(); w.focus() }
  if (pinned) pin(w, true)
}

function handle(channel, job) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isOurs(event.senderFrame?.url ?? '')) throw new Error('forbidden')
    return job(event.sender, ...args)
  })
}

handle('window:open', (_contents, target, pinned) => openWindow(target, pinned))
handle('window:pin', (contents, on) => pin(BrowserWindow.fromWebContents(contents), on))
handle('window:pinned', (contents) => BrowserWindow.fromWebContents(contents).isAlwaysOnTop())
handle('pdf:save', async (contents, name) => {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'I-TO.pdf'
  const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(contents), {
    defaultPath: path.join(app.getPath('documents'), safe), filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (canceled || !filePath) return false
  const pdf = await contents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })
  await fs.promises.writeFile(filePath, pdf)
  return true
})

// オンライン更新 ------------------------------------------------------------
// 新しいバージョンを裏側でダウンロードし、「再起動して更新」を押したとき、またはアプリを終了したときに入れ替える。
let update = { state: 'idle' }
const setUpdate = (next) => {
  update = next
  win?.webContents.send('update:state', update)
}
autoUpdater.autoDownload = true
autoUpdater.autoInstallOnAppQuit = true
autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }))
autoUpdater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }))
autoUpdater.on('download-progress', (p) => setUpdate({ state: 'downloading', version: update.version, percent: Math.round(p.percent) }))
autoUpdater.on('update-not-available', () => setUpdate({ state: 'latest' }))
autoUpdater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }))
autoUpdater.on('error', (e) => setUpdate({ state: 'error', reason: reasonOf(e) }))

// 失敗した理由を、直し方が違うものごとに分ける
function reasonOf(e) {
  const text = `${e?.code ?? ''} ${e?.message ?? ''}`
  if (/net::ERR_|ENOTFOUND|ETIMEDOUT|ECONN|EAI_AGAIN/.test(text)) return 'offline'
  if (/404|NOT_FOUND|NO_PUBLISHED_VERSIONS|No published versions/i.test(text)) return 'missing'
  if (/sha512|checksum/i.test(text)) return 'broken'
  return 'other'
}
// インストーラーを配布しているページ。作成時に決まった配布先(app-update.yml)から求める。
function downloadPage() {
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8')
    const get = (key) => new RegExp(`^${key}: *['"]?([\\w.-]+)`, 'm').exec(yml)?.[1]
    if (get('owner') && get('repo')) return `https://github.com/${get('owner')}/${get('repo')}/releases/latest`
  } catch { /* 開発中は配布先がない */ }
  return null
}

let checkedAt = 0
async function check() {
  if (!app.isPackaged || ['checking', 'downloading', 'ready'].includes(update.state)) return
  checkedAt = Date.now()
  try { await autoUpdater.checkForUpdates() } catch { /* error イベントで画面に知らせる */ }
}
handle('update:check', () => check())
handle('update:state', () => update)
handle('update:install', () => { if (update.state === 'ready') autoUpdater.quitAndInstall(true, true) })
handle('update:page', () => { const url = downloadPage(); if (url) openOutside(url) })

Menu.setApplicationMenu(Menu.buildFromTemplate([
  { label: '編集', submenu: [
    { role: 'undo', label: '元に戻す' }, { role: 'redo', label: 'やり直す' }, { type: 'separator' },
    { role: 'cut', label: '切り取り' }, { role: 'copy', label: 'コピー' }, { role: 'paste', label: '貼り付け' }, { role: 'selectAll', label: 'すべて選択' }] },
  { label: '表示', submenu: [
    { role: 'reload', label: '再読み込み' }, { type: 'separator' },
    { role: 'zoomIn', label: '拡大', accelerator: 'CmdOrCtrl+=' }, { role: 'zoomOut', label: '縮小' }, { role: 'resetZoom', label: '標準の大きさ' },
    { type: 'separator' }, { role: 'togglefullscreen', label: '全画面表示' }] },
]))

app.on('second-instance', () => { if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.focus() } })
app.on('window-all-closed', () => app.quit())
void app.whenReady().then(() => {
  protocol.handle('app', serve)
  session.defaultSession.setPermissionRequestHandler((_c, permission, done) => done(permission === 'clipboard-sanitized-write'))
  const pages = session.fromPartition(PAGES)
  pages.setPermissionRequestHandler((_c, permission, done) => done(permission === 'fullscreen'))
  pages.setPermissionCheckHandler(() => false)
  createWindow()
  void check()
  // 通信できずに失敗したときは、4時間を待たずに確認し直す
  setInterval(() => { if (update.state === 'error' || Date.now() - checkedAt >= CHECK_EVERY) void check() }, 15 * 60 * 1000)
})
