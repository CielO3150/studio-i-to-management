import type { Answer, Question, Survey } from './types'

const newId = () => crypto.randomUUID().slice(0, 8)
export const question = (section = '', text = ''): Question => ({ id: newId(), section, text })

/**
 * 文章から質問を取り出す。「A. 見出し」で区分を分け、「8. 質問」か、番号のない区分では1行ずつを質問とする。
 * 最初の見出しより前と、番号付きの質問が終わったあとの文章は、説明に入れる。
 */
export function parseSurvey(text: string): { title: string; description: string; questions: Question[] } {
  const questions: Question[] = []
  const before: string[] = []
  const after: string[] = []
  let section: string | null = null
  let numbered = false
  for (const raw of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const head = /^(?:[A-ZＡ-Ｚ][.．、)）]|[■●◆#]+)\s*(\S.*)$/.exec(line)
    const item = /^(?:Q\s*)?[0-9０-９]{1,3}\s*[.．、)）:：]\s*(\S.*)$/i.exec(line)
    if (head) { section = /^[A-ZＡ-Ｚ]/.test(line) ? line : head[1]; numbered = false }
    else if (item) { questions.push(question(section ?? '', item[1])); numbered = true }
    else if (/^[※＊*]/.test(line) && questions.length) questions.at(-1)!.text += `\n${line}`
    else if (section === null && !numbered) before.push(line)
    else if (!numbered) questions.push(question(section ?? '', line))
    else after.push(line)
  }
  // 見出しも番号もない文章は、最初の行を名前、残りを質問とみなす
  if (!questions.length) return { title: before[0] ?? '', description: '', questions: before.slice(1).map((l) => question('', l)) }
  return { title: before[0] ?? '', description: [...before.slice(1), ...(after.length ? ['', ...after] : [])].join('\n').trim(), questions }
}

/** 区分が続いている質問をまとめる */
export function sections(list: Question[]) {
  const out: { name: string; items: { q: Question; no: number }[] }[] = []
  list.forEach((q, i) => {
    if (!out.length || out.at(-1)!.name !== q.section) out.push({ name: q.section, items: [] })
    out.at(-1)!.items.push({ q, no: i + 1 })
  })
  return out
}

export interface Result { q: Question; no: number; checked: string[]; notes: { name: string; note: string }[] }
/** 質問ごとに、印を付けた人と書かれた回答をまとめる。only を渡すと1人分にする。 */
export function results(s: Survey, answers: Answer[], person: (id: string) => string, only?: string): Result[] {
  return s.questions.map((q, i) => {
    const mine = answers.filter((a) => a.question_id === q.id && (!only || a.profile_id === only))
    return { q, no: i + 1, checked: mine.filter((a) => a.checked).map((a) => person(a.profile_id)), notes: mine.filter((a) => a.note.trim()).map((a) => ({ name: person(a.profile_id), note: a.note.trim() })) }
  })
}
export const people = (answers: Answer[]) => [...new Set(answers.filter((a) => a.checked || a.note.trim()).map((a) => a.profile_id))]

export function resultText(s: Survey, list: Result[], who: string, at: string) {
  const lines = [s.title, `対象: ${who}`, `出力: ${at}`, '']
  let section = ''
  for (const r of list) {
    if (r.q.section !== section) { section = r.q.section; lines.push('', section) }
    lines.push(`${r.checked.length ? '[x]' : '[ ]'} ${r.no}. ${r.q.text}`)
    if (r.checked.length) lines.push(`    チェック: ${r.checked.join('、')}`)
    for (const n of r.notes) lines.push(`    ${n.name}: ${n.note.replace(/\n/g, '\n      ')}`)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n'
}
