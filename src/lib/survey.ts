import type { Answer, Mark, Question, Survey } from './types'

const newId = () => crypto.randomUUID().slice(0, 8)
export const question = (section = '', text = ''): Question => ({ id: newId(), section, text })

const HEAD = [
  /^(?:ステップ|STEP|Step)?\s*[【［[（(]?\s*([A-ZＡ-Ｚ])\s*[】］\]）).．、:：]\s*(.*)$/, // 「A. 見出し」「【A】見出し」「A）見出し」
  /^(?:ステップ|STEP)\s*([A-Z0-9Ａ-Ｚ０-９]{1,2})(?:[.．、:：\s]\s*(.*))?$/i, // 「ステップA 見出し」「STEP 1」
  /^([A-ZＡ-Ｚ])$/, // 「A」だけの行
]
const MARK = /^[■●◆#]+\s*(\S.*)$/
const ITEM = [
  /^[QＱ]\s*[.．:：]\s*(\S.*)$/, // 「Q. 質問」
  /^(?:Q|Ｑ|問|質問)?\s*[0-9０-９]{1,3}\s*[.．、)）:：]\s*(\S.*)$/i, // 「8. 質問」「Q8. 質問」
  /^(?:[（(【［[]\s*[0-9０-９]{1,3}\s*[）)】］\]]|[\u2460-\u2473]|(?:Q|Ｑ|問|質問)\s*[0-9０-９]{1,3}(?=\s))\s*(\S.*)$/i, // 「(8) 質問」「⑧質問」「問8 質問」
]
const match = (list: RegExp[], line: string) => { for (const r of list) { const m = r.exec(line); if (m) return m } return null }

/**
 * 文章から質問を取り出す。「A. 見出し」から次の見出しまでを1つのステップとし、「8. 質問」か、番号のないステップでは1行ずつを質問とする。
 * 最初の見出しより前と、番号付きの質問が終わったあとの文章は、説明に入れる。
 */
export function parseSurvey(text: string): { title: string; description: string; questions: Question[] } {
  const steps: { key: string; items: Question[] }[] = []
  const before: string[] = []
  const after: string[] = []
  let section: string | null = null
  let numbered = false
  let open = false // 直前の行が、番号付きの質問か
  const add = (q: Question) => { if (!steps.length) steps.push({ key: '', items: [] }); steps.at(-1)!.items.push(q) }
  for (const raw of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { open = false; continue }
    const item = match(ITEM, line)
    const head = item ? null : match(HEAD, line)
    const mark = item || head ? null : MARK.exec(line)
    const last = steps.at(-1)?.items.at(-1)
    if (head || mark) {
      section = mark ? mark[1] : line
      steps.push({ key: head ? head[1].normalize('NFKC').toUpperCase().padStart(2) : '', items: [] })
      numbered = false
    } else if (item) { add(question(section ?? '', item[1])); numbered = true }
    // 質問のすぐ下に続く行は、その質問の続き
    else if (last && (/^[※＊*]/.test(line) || open)) last.text += `\n${line}`
    else if (section === null && !numbered) before.push(line)
    else if (!numbered) add(question(section ?? '', line))
    else after.push(line)
    open = Boolean(item) || (open && !head && !mark)
  }
  const filled = steps.filter((s) => s.items.length)
  // すべてのステップに A、B、C が付いていれば、書かれた順番によらず A から並べる
  if (filled.every((s) => s.key)) filled.sort((a, b) => a.key.localeCompare(b.key))
  const questions = filled.flatMap((s) => s.items)
  // 見出しも番号もない文章は、最初の行を名前、残りを質問とみなす
  if (!questions.length) return { title: before[0] ?? '', description: '', questions: before.slice(1).map((l) => question('', l)) }
  return { title: before[0] ?? '', description: [...before.slice(1), ...(after.length ? ['', ...after] : [])].join('\n').trim(), questions }
}

/** テキストファイルを読む。Windows のメモ帳で使われる文字の形式にも対応する。 */
export async function readText(file: Blob) {
  const data = await file.arrayBuffer()
  const head = new Uint8Array(data.slice(0, 2))
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return new TextDecoder('shift_jis').decode(data) }
}

/** ステップが続いている質問をまとめる */
export function sections(list: Question[]) {
  const out: { name: string; items: { q: Question; no: number }[] }[] = []
  list.forEach((q, i) => {
    if (!out.length || out.at(-1)!.name !== q.section) out.push({ name: q.section, items: [] })
    out.at(-1)!.items.push({ q, no: i + 1 })
  })
  return out
}

export const MARKS: { id: Mark; sign: string; name: string }[] = [
  { id: 'ok', sign: '○', name: 'まる' }, { id: 'partial', sign: '△', name: 'さんかく' }, { id: 'ng', sign: '×', name: 'ばつ' }, { id: 'unchecked', sign: '−', name: '未確認' },
]
export const signOf = (mark: Mark | '') => MARKS.find((m) => m.id === mark)?.sign ?? ''

const answered = (a: Answer) => Boolean(a.mark || a.note.trim())
export interface Result { q: Question; no: number; marks: Record<Mark, string[]>; notes: { name: string; mark: Mark | ''; note: string }[] }
/** 質問ごとに、付けられた印と書かれた回答をまとめる。確認用のチェックは含めない。only を渡すと1人分にする。 */
export function results(s: Survey, answers: Answer[], person: (id: string) => string, only?: string): Result[] {
  return s.questions.map((q, i) => {
    const mine = answers.filter((a) => a.question_id === q.id && (!only || a.profile_id === only))
    const by = (m: Mark) => mine.filter((a) => a.mark === m).map((a) => person(a.profile_id))
    return { q, no: i + 1, marks: { ok: by('ok'), partial: by('partial'), ng: by('ng'), unchecked: by('unchecked') }, notes: mine.filter((a) => a.note.trim()).map((a) => ({ name: person(a.profile_id), mark: a.mark, note: a.note.trim() })) }
  })
}
export const people = (answers: Answer[]) => [...new Set(answers.filter(answered).map((a) => a.profile_id))]

export function resultText(s: Survey, list: Result[], who: string, at: string) {
  const lines = [s.title, `対象: ${who}`, `出力: ${at}`, '印: ○ まる、△ さんかく、× ばつ、− 未確認', '']
  let section = ''
  for (const r of list) {
    if (r.q.section !== section) { section = r.q.section; lines.push('', section) }
    lines.push(`${r.no}. ${r.q.text}`)
    for (const m of MARKS) if (r.marks[m.id].length) lines.push(`    ${m.sign} ${r.marks[m.id].length}人: ${r.marks[m.id].join('、')}`)
    for (const n of r.notes) lines.push(`    ${n.name}${n.mark && `（${signOf(n.mark)}）`}: ${n.note.replace(/\n/g, '\n      ')}`)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n'
}
