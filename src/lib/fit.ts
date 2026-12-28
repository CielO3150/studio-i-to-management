// Windows版で、右側に開いたページの幅を枠に合わせる。
// 枠の幅に合わせて変わるサイトはそのまま、幅が決まっているサイトは縮めて全体を見せ、余った分は左右の中央に置く。

interface Webview extends HTMLElement { setZoomFactor(factor: number): void; executeJavaScript(code: string): Promise<unknown> }
/** これより小さくすると文字が読めないため、入り切らない分は中央を見せて左右に動かせるようにする */
const MIN_ZOOM = 0.5

/** ページの中で実行する。枠の幅と、中身に必要な幅を返す。 */
function measure() {
  const root = document.scrollingElement ?? document.documentElement
  const have = root.clientWidth
  let need = Math.max(root.scrollWidth, document.body?.scrollWidth ?? 0)
  // ページ全体を中の枠で動かすサイト(Googleドキュメントなど)。横に長い表は対象にしない
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    const over = el.scrollWidth - el.clientWidth
    if (over > 8 && over < 900 && el.clientWidth > have * 0.7 && el.clientHeight > innerHeight * 0.5 && /auto|scroll/.test(getComputedStyle(el).overflowX)) need = Math.max(need, have + over)
  }
  return [have, need]
}

/** ページの中で実行する。左に寄ったままの、幅が決まっている中身を中央に置く。入り切らないときは中央を見せる。 */
function center() {
  const body = document.body
  if (!body || document.contentType !== 'text/html') return
  const root = document.scrollingElement ?? document.documentElement
  const have = root.clientWidth
  const adapts = /width\s*=\s*device-width/i.test(document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '')
  const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden' }
  const walk = (el: HTMLElement, depth: number) => {
    const s = getComputedStyle(el)
    if (!/^(block|flow-root|list-item)$/.test(s.display)) return
    const box = el.getBoundingClientRect()
    const left = box.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth)
    const width = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
    const items = ([...el.children] as HTMLElement[]).filter((c) => { const x = getComputedStyle(c); return seen(c) && /^(static|relative)$/.test(x.position) && x.float === 'none' && /^(block|flow-root|table|flex|grid)$/.test(x.display) })
    // 幅が変わるサイトでは、全体を包む要素だけを見る
    if (adapts && items.length !== 1) return
    for (const c of items) {
      const r = c.getBoundingClientRect()
      if (width - r.width <= width * 0.02) { if (depth < 4) walk(c, depth + 1) }
      else if (r.width >= 320 && Math.abs(r.left - left) < 3) { c.style.setProperty('margin-left', 'auto', 'important'); c.style.setProperty('margin-right', 'auto', 'important') }
    }
  }
  walk(body, 0)
  if (!adapts && !body.dataset.studioFit) {
    // 位置を直接決めて並べたページは、文字や画像がある範囲をまとめて中央に置く
    let right = 0, left = have, loose = false
    for (const el of body.querySelectorAll('*')) {
      const own = /^(IMG|TABLE|VIDEO|CANVAS|IFRAME|INPUT)$/.test(el.tagName) || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      const s = getComputedStyle(el)
      if (!seen(el)) continue
      loose ||= s.float === 'left' || s.position === 'absolute' || Boolean(el.closest('table'))
      if (!(own || s.backgroundImage !== 'none' || !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor))) continue
      const r = el.getBoundingClientRect()
      left = Math.min(left, r.left + scrollX); right = Math.max(right, r.right + scrollX)
    }
    if (loose && left < 24 && right >= 320 && right < have * 0.95) {
      body.dataset.studioFit = '1'
      for (const [k, v] of [['position', 'relative'], ['box-sizing', 'border-box'], ['width', `${Math.ceil(right)}px`], ['margin-left', 'auto'], ['margin-right', 'auto']]) body.style.setProperty(k, v, 'important')
    }
  }
  if (root.scrollLeft === 0 && root.scrollWidth - have > 2) root.scrollLeft = (root.scrollWidth - have) / 2
}

export function fitWidth(view: HTMLElement) {
  const v = view as Webview
  let ready = false, turn = 0, zoom = 1
  let settled = 1 // 測り終えて決まった大きさ
  let fixed = false // 縮めても収まらないと分かったページ
  let renew = false // ページや枠の幅が変わったので、最初から測り直す。予約が取り消されても忘れないように、ここで覚えておく
  let timers: number[] = []
  const size = async () => { const r = await v.executeJavaScript(`(${measure})()`); const [have, need] = Array.isArray(r) ? r.map(Number) : []; return have > 0 && need > 0 ? { have, need } : null }
  const set = (n: number) => { zoom = n; v.setZoomFactor(n) }
  const settle = () => new Promise((ok) => setTimeout(ok, 60))
  async function run() {
    if (!ready || !v.clientWidth) return
    const fresh = renew
    renew = false
    const mine = ++turn
    const stale = () => mine !== turn || !v.isConnected
    try {
      if ((await v.executeJavaScript('document.contentType')) === 'application/pdf') {
        // PDFの表示部分は、枠の大きさが変わるまで窓全体の幅で並べてしまう
        if (!fresh) return
        if (zoom !== 1) set(1)
        v.style.width = 'calc(100% - 1px)'; await settle(); v.style.width = '100%'
        return
      }
      if (stale()) return
      if (fresh) { fixed = false; settled = 1 }
      if (zoom !== settled) { set(settled); await settle() }
      let last = Infinity
      // 縮めると並び方が変わるページがあるため、入り切るまで数回測り直す
      for (let i = 0; i < 3 && !fixed; i++) {
        const s = await size()
        if (stale() || !s) return
        const over = s.need / s.have
        if (over <= 1.01) break
        // 縮めても変わらないのは、はみ出した飾りがあるだけのページ
        if (over >= last * 0.98) { fixed = true; set(settled); await settle(); break }
        last = over
        const next = Math.max(MIN_ZOOM, zoom / over)
        if (next === zoom) break
        set(Math.floor(next * 100) / 100)
        await settle()
        if (stale()) return
      }
      if (stale()) return
      settled = zoom
      await v.executeJavaScript(`(${center})()`)
    } catch { /* 別のページへ移った直後は測れない。次の読み込みで合わせる */ }
  }
  const later = (fresh: boolean, ...waits: number[]) => { renew ||= fresh; timers.forEach(clearTimeout); timers = waits.map((ms) => window.setTimeout(() => void run(), ms)) }
  const on: [string, () => void][] = [
    // 拡大の設定はサイトごとに残るため、ページが変わるたびに元へ戻してから測る
    ['dom-ready', () => { ready = true; zoom = 0; later(true, 0, 800) }],
    ['did-stop-loading', () => { later(false, 100, 1500, 4000) }],
    ['did-navigate-in-page', () => later(false, 500)],
  ]
  on.forEach(([k, f]) => v.addEventListener(k, f))
  let width = 0
  const watch = new ResizeObserver(([e]) => { if (width && Math.abs(e.contentRect.width - width) > 1) later(true, 250); width = e.contentRect.width })
  watch.observe(v)
  return () => { turn++; timers.forEach(clearTimeout); watch.disconnect(); on.forEach(([k, f]) => v.removeEventListener(k, f)) }
}
