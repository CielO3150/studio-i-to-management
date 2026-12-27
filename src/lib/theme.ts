// 明暗とアクセントカラー。色の値は CSS 変数に入れ、画面側は index.css の名前(accent など)で使う。
export type Theme = 'light' | 'dark' | 'system'
export interface Display { theme: Theme; accent: string }
export const DEFAULT_DISPLAY: Display = { theme: 'light', accent: '#1d2b45' }
export const THEMES: Record<Theme, string> = { light: 'ライト', dark: 'ダーク', system: '端末の設定に合わせる' }
export const ACCENTS: [string, string][] = [
  ['#1d2b45', 'ネイビー'], ['#33373e', 'グラファイト'], ['#28543f', 'グリーン'], ['#1f5c66', 'ティール'], ['#8c2f2f', 'レッド'],
  ['#6a3d5b', 'プラム'], ['#9a5b1f', 'ブラウン'], ['#d9b44a', 'マスタード'], ['#a9c4dc', 'ペールブルー'],
]

type Rgb = [number, number, number]
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb
function luminance(c: Rgb) {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
/** 目標の差がつくまで、色を to に近づける */
const until = (c: Rgb, against: Rgb, to: Rgb, ratio: number) => {
  let t = 0
  while (t < 1 && contrast(mix(c, to, t), against) < ratio) t += 0.04
  return mix(c, to, Math.min(t, 1))
}

const WHITE: Rgb = [255, 255, 255], BLACK: Rgb = [17, 17, 17]
/** アクセントカラーから、上に載せる文字の白黒と、周辺の色を決める */
export function palette(accent: string, dark: boolean): Record<string, string> {
  const surface: Rgb = dark ? [30, 33, 39] : WHITE
  const ink = dark ? WHITE : BLACK
  // 暗い背景に沈む色は、見分けられる明るさまで上げる
  const base = dark ? until(parse(accent), surface, WHITE, 1.35) : parse(accent)
  const on = contrast(base, WHITE) >= contrast(base, BLACK) ? WHITE : BLACK
  const soft = mix(surface, base, dark ? 0.22 : 0.07)
  return {
    '--accent': hex(base), '--accent-hover': hex(mix(base, on, 0.12)), '--on-accent': hex(on),
    '--accent-soft': hex(soft), '--accent-line': hex(mix(mix(surface, base, 0.3), ink, 0.06)),
    '--accent-ink': hex(until(base, soft, ink, 5)),
  }
}

const KEY = 'studio-display'
const VALID = /^#[0-9a-f]{6}$/
export function savedDisplay(): Display {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Display>
    return { theme: d.theme && d.theme in THEMES ? d.theme : 'light', accent: d.accent && VALID.test(d.accent) ? d.accent : DEFAULT_DISPLAY.accent }
  } catch { return DEFAULT_DISPLAY }
}
const system = matchMedia('(prefers-color-scheme: dark)')
export function applyDisplay(d: Display) {
  localStorage.setItem(KEY, JSON.stringify(d))
  const dark = d.theme === 'dark' || (d.theme === 'system' && system.matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  const colors = palette(d.accent, dark)
  for (const [k, v] of Object.entries(colors)) root.style.setProperty(k, v)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors['--accent'])
}
export function startDisplay() {
  applyDisplay(savedDisplay())
  system.addEventListener('change', () => applyDisplay(savedDisplay()))
}
