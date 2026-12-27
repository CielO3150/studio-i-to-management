// Word の企画書を読み取る。Google ドキュメントのタブは Word に書き出すと「セクション」になるため、セクションごとに分ける。
import { unzipSync } from 'fflate'
import { PROPOSAL_SECTIONS } from './labels'
import { AppError } from './supabase'

export interface DocTab { lines: string[]; images: File[] }
export interface Doc { name: string; file: File; tabs: DocTab[] }

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const LIMIT = 100 * 1048576
const isDocx = (name: string) => /\.docx$/i.test(name) && !/(^|\/)(~\$|\._|__MACOSX)/.test(name)
const TYPE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

function open(data: Uint8Array, want: (name: string) => boolean) {
  let total = 0
  return unzipSync(data, { filter: (f) => want(f.name) && (total += f.originalSize) <= LIMIT })
}
/** Windows で作った zip の日本語のファイル名を読めるようにする */
function zipName(raw: string) {
  if (![...raw].some((c) => c >= '\x80') || [...raw].some((c) => c > '\xff')) return raw
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('shift_jis').decode(bytes) }
}

/** 選んだ .docx と、.zip の中の .docx をすべて読む */
export async function readDocs(files: File[]): Promise<Doc[]> {
  const docs: Doc[] = []
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer())
    try {
      if (isDocx(f.name)) docs.push(parse(f, data))
      else if (/\.zip$/i.test(f.name)) {
        for (const [raw, body] of Object.entries(open(data, isDocx)))
          docs.push(parse(new File([body as Uint8Array<ArrayBuffer>], zipName(raw).split('/').pop()!, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), body))
      } else throw new AppError(`「${f.name}」は取り込めません。Word（.docx）か、Wordをまとめたzipを選んでください。`, 422)
    } catch (e) {
      throw e instanceof AppError ? e : new AppError(`「${f.name}」を読み取れませんでした。壊れていないか確認してください。`, 422)
    }
  }
  if (!docs.length) throw new AppError('Word（.docx）のファイルが見つかりませんでした。', 422)
  return docs.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
}

function parse(file: File, data: Uint8Array): Doc {
  const name = file.name.replace(/\.docx$/i, '')
  const parts = open(data, (n) => /^word\/(document\.xml|_rels\/document\.xml\.rels|media\/)/.test(n))
  const xml = (path: string) => {
    const d = new DOMParser().parseFromString(new TextDecoder().decode(parts[path]), 'application/xml')
    if (!parts[path] || d.querySelector('parsererror')) throw new Error(path)
    return d
  }
  const targets = new Map([...xml('word/_rels/document.xml.rels').querySelectorAll('Relationship')].map((r) => [r.getAttribute('Id'), `word/${r.getAttribute('Target')}`]))
  const tabs: DocTab[] = [{ lines: [], images: [] }]
  let count = 0
  const picture = (id: string | null) => {
    const path = targets.get(id) ?? ''
    const type = TYPE[path.split('.').pop()!.toLowerCase()]
    if (!parts[path] || !type) return ''
    const label = `${name} 画像${++count}.${path.split('.').pop()!.toLowerCase()}`
    tabs.at(-1)!.images.push(new File([parts[path] as Uint8Array<ArrayBuffer>], label, { type }))
    return `（${label}）`
  }
  const text = (el: Element) => {
    let out = ''
    for (const x of el.getElementsByTagName('*')) {
      if (x.namespaceURI === W && x.localName === 't') out += x.textContent
      else if (x.namespaceURI === W && x.localName === 'tab' && x.parentElement?.localName === 'r') out += '\t'
      else if (x.namespaceURI === W && x.localName === 'br') out += '\n'
      else if (x.localName === 'blip') out += picture([...x.attributes].find((a) => a.localName === 'embed')?.value ?? null)
    }
    return out
  }
  const walk = (parent: Element) => {
    for (const el of parent.children) {
      if (el.namespaceURI !== W) continue
      const lines = tabs.at(-1)!.lines
      if (el.localName === 'p') {
        lines.push(...text(el).split('\n').map((l) => l.replace(/^[\t 　]+|[\t 　]+$/g, '').replace(/\t+/g, '　')))
        if (el.querySelector('sectPr')) tabs.push({ lines: [], images: [] })
      } else if (el.localName === 'tbl') {
        const rows = [...el.getElementsByTagNameNS(W, 'tr')].map((r) => [...r.children].filter((c) => c.localName === 'tc').map((c) => text(c).trim().replace(/[\n|]/g, ' ')))
        lines.push(...rows.filter((r) => r.some(Boolean)).map((r) => `| ${r.join(' | ')} |`))
      } else if (el.localName === 'sdt') [...el.children].filter((c) => c.localName === 'sdtContent').forEach(walk)
    }
  }
  walk(xml('word/document.xml').getElementsByTagNameNS(W, 'body')[0])
  return { name, file, tabs: tabs.filter((t) => t.images.length || t.lines.some(Boolean)) }
}

const HEAD = /^[0-9０-９]{1,2}\s*[.．]\s*(\S.*)$/
// 企画書の見出しに含まれる言葉と、システムの項目
const MAP: [RegExp, string][] = [
  [/企画概要|概要/, 'overview'], [/目的/, 'purpose'], [/背景|理由/, 'background'], [/ターゲット/, 'target'], [/コンセプト/, 'concept'],
  [/ジャンル|対応環境|システム|内容|特徴|画面/, 'details'], [/チーム|役割|人員|体制/, 'people'], [/スケジュール|日程/, 'schedule'],
  [/開発環境|ツール|素材|機材/, 'materials'], [/予算|費用/, 'budget'], [/目標|公開|成果/, 'outcome'], [/問題|リスク/, 'risks'],
]
const known = (line: string) => { const h = HEAD.exec(line)?.[1]; return h && (/基本情報/.test(h) || MAP.some(([r]) => r.test(h))) ? h : null }
/** 「01. 基本情報」のような番号付きの見出しが並んでいれば企画書とみなす */
export const looksLikeProposal = (t: DocTab) => t.lines.filter(known).length >= 3
export const bodyOf = (t: DocTab) => t.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()

/** 番号付きの見出しで分け、システムの企画書の項目に当てはめる */
export function toProposal(t: DocTab, fallback: string): { title: string; content: Record<string, string> } {
  const out: Record<string, string[]> = {}
  const put = (key: string, ...text: string[]) => { (out[key] ??= []).push(...text) }
  const front: string[] = []
  const groups: { head: string; body: string[] }[] = []
  for (const l of t.lines) {
    const head = known(l)
    if (head) groups.push({ head: head.trim(), body: [] })
    else if (groups.length) groups.at(-1)!.body.push(l)
    else if (l) front.push(l)
  }
  let title = front.find((l) => !/^[0-9０-９]{4}年|[:：]/.test(l)) ?? ''
  put('notes', ...front.filter((l) => l !== title))
  for (const { head, body } of groups) {
    const lines = body.join('\n').trim().split('\n').filter((l, i, a) => l || a[i - 1])
    if (!lines.some(Boolean)) continue
    if (/基本情報/.test(head)) {
      for (const l of lines) {
        const [, key, value] = /^(\S+?)\s+(.+)$/.exec(l) ?? []
        if (key && /ターゲット/.test(key)) put('target', value)
        else if (l) put('overview', key ? `${key}: ${value}` : l)
        if (key && /タイトル/.test(key) && !title && value !== '未定') title = value
      }
      put('overview', '')
    } else {
      const key = MAP.find(([r]) => r.test(head))?.[1] ?? 'notes'
      // 複数の見出しが同じ項目に入るときは、元の見出しを残す
      if (key === 'details' || out[key]?.some(Boolean) && key !== 'overview') put(key, ...(out[key]?.length ? [''] : []), `【${head}】`)
      put(key, ...lines)
    }
  }
  const content = Object.fromEntries(PROPOSAL_SECTIONS.flatMap((s) => { const v = out[s.key]?.join('\n').trim(); return v ? [[s.key, v]] : [] }))
  // 「タイトル(仮)」のような仮の名前より、ファイルの名前の方が分かりやすい
  if (!title || /^(ゲーム)?タイトル|未定/.test(title)) title = fallback.replace(/の?企画書$/, '') || fallback
  return { title, content }
}
