// 日付はすべて日本時間で扱い、'YYYY-MM-DD' の文字列で計算する。端末の時差設定に影響されない。
const JST = 9 * 3600e3
const DAY = 86400e3
const WEEK = ['日', '月', '火', '水', '木', '金', '土']

export const dateOf = (iso: string) => new Date(Date.parse(iso) + JST).toISOString().slice(0, 10)
export const timeOf = (iso: string) => new Date(Date.parse(iso) + JST).toISOString().slice(11, 16)
export const toIso = (date: string, time = '00:00') => new Date(`${date}T${time}:00+09:00`).toISOString()
export const today = () => dateOf(new Date().toISOString())
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10)
export const diffDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
export const weekday = (d: string) => new Date(d).getUTCDay()
export const weekdayName = (d: string) => WEEK[weekday(d)]
export const startOfWeek = (d: string) => addDays(d, -weekday(d))
export function addMonths(d: string, n: number) {
  const [y, m, day] = d.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10)
}
export const fmtDate = (d: string | null) => (d ? d.replaceAll('-', '/') : '未設定')
export const fmtShort = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}(${weekdayName(d)})`
export const fmtDateTime = (iso: string) => `${dateOf(iso).replaceAll('-', '/')} ${timeOf(iso)}`
export function fmtAgo(iso: string) {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'たった今'
  if (m < 60) return `${m}分前`
  if (m < 1440) return `${Math.floor(m / 60)}時間前`
  if (m < 10080) return `${Math.floor(m / 1440)}日前`
  return fmtDate(dateOf(iso))
}
