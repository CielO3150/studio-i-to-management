// Excel(.xlsx)を画面で見るための読み取り。値、日付や金額の表し方、文字と背景の色、結合したセルを取り出す。グラフと図形は対象外。
import { unzipSync } from 'fflate'
import SSF from 'ssf'

export interface Cell { text: string; css?: { fontWeight?: number; color?: string; background?: string; textAlign?: 'left' | 'center' | 'right'; whiteSpace?: 'pre-wrap' }; right?: boolean; cols?: number; rows?: number }
/** null は、結合されたほかのセルに含まれる場所 */
export interface Sheet { name: string; rows: (Cell | null)[][]; widths: number[]; cut: boolean }

const MAX_ROWS = 2000
const MAX_COLS = 100
const LIMIT = 200 * 1048576
const kids = (el: Element | undefined | null, name: string) => [...(el?.children ?? [])].filter((c) => c.localName === name)
const kid = (el: Element | undefined | null, name: string) => kids(el, name)[0]
const on = (v: string | null | undefined) => v !== null && v !== undefined && v !== '0' && v !== 'false'

/** "BC12" を [行, 列] にする(0から) */
export function cellAt(ref: string): [number, number] {
  const [, a, n] = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref) ?? ['', 'A', '1']
  return [Number(n) - 1, [...a].reduce((x, c) => x * 26 + c.charCodeAt(0) - 64, 0) - 1]
}
export const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))

/** 濃さの指定(tint)を色に反映する */
function tinted(hex: string, tint: number) {
  const f = (i: number) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint).toString(16).padStart(2, '0') }
  return `#${f(0)}${f(2)}${f(4)}`
}

export function readXlsx(data: Uint8Array): Sheet[] {
  let total = 0
  const parts = unzipSync(data, { filter: (f) => /^xl\/(workbook|styles|sharedStrings|theme\/theme1|worksheets\/[^/]+|_rels\/workbook)\.xml/.test(f.name) && (total += f.originalSize) <= LIMIT })
  const xml = (path: string) => (parts[path] ? new DOMParser().parseFromString(new TextDecoder().decode(parts[path]), 'application/xml').documentElement : null)
  const book = xml('xl/workbook.xml')
  if (!book) throw new Error('workbook')
  const paths = new Map(kids(xml('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => { const t = r.getAttribute('Target')!; return [r.getAttribute('Id'), t.startsWith('/') ? t.slice(1) : `xl/${t}`] }))
  const date1904 = on(kid(book, 'workbookPr')?.getAttribute('date1904'))

  // ふりがな(rPh)は除く
  const plain = (el: Element) => [...el.children].map((c) => (c.localName === 't' ? c.textContent : c.localName === 'r' ? kids(c, 't').map((t) => t.textContent).join('') : '')).join('')
  const strings = kids(xml('xl/sharedStrings.xml'), 'si').map(plain)

  const scheme = xml('xl/theme/theme1.xml')?.getElementsByTagNameNS('*', 'clrScheme')[0]
  const theme = [...(scheme?.children ?? [])].map((c) => c.children[0]?.getAttribute('lastClr') ?? c.children[0]?.getAttribute('val') ?? '000000')
  ;[theme[0], theme[1], theme[2], theme[3]] = [theme[1], theme[0], theme[3], theme[2]]
  const color = (el: Element | undefined) => {
    const rgb = el?.getAttribute('rgb')?.slice(-6) ?? theme[Number(el?.getAttribute('theme') ?? -1)]
    return rgb && /^[0-9a-f]{6}$/i.test(rgb) ? tinted(rgb, Number(el!.getAttribute('tint') ?? 0)) : undefined
  }
  const styles = xml('xl/styles.xml')
  const formats = new Map(kids(kid(styles, 'numFmts'), 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode')!]))
  const fonts = kids(kid(styles, 'fonts'), 'font').map((f) => ({ bold: Boolean(kid(f, 'b')) && kid(f, 'b').getAttribute('val') !== '0', color: color(kid(f, 'color')) }))
  const fills = kids(kid(styles, 'fills'), 'fill').map((f) => { const p = kid(f, 'patternFill'); return p?.getAttribute('patternType') === 'solid' ? color(kid(p, 'fgColor')) : undefined })
  const looks = kids(kid(styles, 'cellXfs'), 'xf').map((x) => {
    const id = Number(x.getAttribute('numFmtId') ?? 0)
    const font = fonts[Number(x.getAttribute('fontId') ?? 0)]
    const align = kid(x, 'alignment')
    const h = align?.getAttribute('horizontal')
    const css: Cell['css'] = {}
    if (font?.bold) css.fontWeight = 600
    if (font?.color && font.color !== '#000000') css.color = font.color
    const fill = fills[Number(x.getAttribute('fillId') ?? 0)]
    if (fill) css.background = fill
    if (h === 'left' || h === 'center' || h === 'right') css.textAlign = h
    if (on(align?.getAttribute('wrapText'))) css.whiteSpace = 'pre-wrap'
    // 14 は「パソコンの設定に合わせた日付」なので、日本の並びにする
    return { format: id === 14 ? 'yyyy/m/d' : id === 22 ? 'yyyy/m/d h:mm' : formats.get(id) ?? id, css: Object.keys(css).length ? css : undefined }
  })
  const shown = (v: number, format: string | number) => { try { return String(SSF.format(format, v, { date1904 })).trim() } catch { return String(v) } }

  return kids(kid(book, 'sheets'), 'sheet').filter((s) => !/idden/.test(s.getAttribute('state') ?? '')).flatMap((s) => {
    const id = [...s.attributes].find((a) => a.localName === 'id' && a.prefix)?.value ?? null
    const sheet = xml(paths.get(id) ?? '')
    if (!sheet) return []
    const rows: (Cell | null)[][] = []
    let cut = false
    let r = -1
    for (const row of kids(kid(sheet, 'sheetData'), 'row')) {
      r = row.hasAttribute('r') ? Number(row.getAttribute('r')) - 1 : r + 1
      if (r >= MAX_ROWS) { cut = true; break }
      let c = -1
      for (const cell of kids(row, 'c')) {
        c = cell.hasAttribute('r') ? cellAt(cell.getAttribute('r')!)[1] : c + 1
        const raw = kid(cell, 'v')?.textContent ?? ''
        const type = cell.getAttribute('t') ?? 'n'
        const look = looks[Number(cell.getAttribute('s') ?? 0)]
        const text = type === 's' ? strings[Number(raw)] ?? '' : type === 'inlineStr' ? plain(kid(cell, 'is')) : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : type === 'n' && raw !== '' ? shown(Number(raw), look?.format ?? 0) : raw
        if (!text && !look?.css?.background) continue
        if (c >= MAX_COLS) { cut = true; break }
        ;(rows[r] ??= [])[c] = { text, css: look?.css, right: type === 'n' }
      }
    }
    const width = rows.reduce((m, x) => Math.max(m, x?.length ?? 0), 0)
    const full = Array.from(rows, (x) => Array.from({ length: width }, (_, i): Cell | null => x?.[i] ?? { text: '' }))
    for (const m of kids(kid(sheet, 'mergeCells'), 'mergeCell')) {
      const [a, b = a] = m.getAttribute('ref')!.split(':')
      const [r1, c1] = cellAt(a), [r2, c2] = cellAt(b)
      const top = full[r1]?.[c1]
      if (!top) continue
      const bottom = Math.min(r2, full.length - 1), end = Math.min(c2, width - 1)
      for (let y = r1; y <= bottom; y++) for (let x = c1; x <= end; x++) full[y][x] = null
      full[r1][c1] = { ...top, rows: bottom - r1 + 1, cols: end - c1 + 1 }
    }
    const widths = Array.from({ length: width }, () => 72)
    for (const c of kids(kid(sheet, 'cols'), 'col'))
      for (let i = Number(c.getAttribute('min')) - 1; i < Math.min(Number(c.getAttribute('max')), width); i++) widths[i] = Math.max(24, Math.min(600, Math.round(Number(c.getAttribute('width') ?? 9) * 7.5 + 5)))
    return [{ name: s.getAttribute('name') ?? '', rows: full, widths, cut }]
  })
}

/** CSV を1枚の表にする。区切りは、カンマかタブ。 */
export function readCsv(text: string, sep = ','): Sheet[] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) { if (ch !== '"') cell += ch; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (ch === '"' && !cell) quoted = true
    else if (ch === sep) { rows.at(-1)!.push(cell); cell = '' }
    else if (ch === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) }
    else if (ch !== '\r') cell += ch
  }
  rows.at(-1)!.push(cell)
  if (rows.at(-1)!.length === 1 && !rows.at(-1)![0]) rows.pop()
  const width = Math.min(MAX_COLS, rows.reduce((m, r) => Math.max(m, r.length), 0))
  return [{ name: '', cut: rows.length > MAX_ROWS || rows.some((r) => r.length > MAX_COLS), widths: Array.from({ length: width }, (_, i) => Math.max(72, Math.min(360, 20 + 13 * rows.slice(0, 50).reduce((m, r) => Math.max(m, r[i]?.length ?? 0), 0)))),
    rows: rows.slice(0, MAX_ROWS).map((r) => Array.from({ length: width }, (_, i) => ({ text: r[i] ?? '', right: /^-?[\d,]+(\.\d+)?%?$/.test(r[i] ?? '') }))) }]
}
