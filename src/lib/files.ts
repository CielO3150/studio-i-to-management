import { AppError } from './supabase'

/** 画像をWebPに縮小する。square を指定すると、中央を正方形に切り抜く。 */
export async function shrinkImage(file: File, size = 1200, square = false): Promise<Blob> {
  const img = await createImageBitmap(file)
  const scale = Math.min(1, size / (square ? Math.min(img.width, img.height) : Math.max(img.width, img.height)))
  const canvas = document.createElement('canvas')
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale)
  canvas.width = square ? Math.min(w, h) : w
  canvas.height = square ? Math.min(w, h) : h
  canvas.getContext('2d')!.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
  return new Promise((ok, ng) => canvas.toBlob((b) => (b ? ok(b) : ng(new Error('画像を変換できません'))), 'image/webp', 0.82))
}

export const fmtSize = (n: number) => (!n ? '0 KB' : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`)

export function download(name: string, body: string | Blob, type = '') {
  const url = URL.createObjectURL(typeof body === 'string' ? new Blob([body], { type }) : body)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

/** Excel で文字化けしない BOM 付き CSV。数式として実行される先頭文字は ' で無効にする。 */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text) } catch { throw new AppError('コピーできませんでした。ダウンロードを使ってください。') }
}
