import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const configured = Boolean(url && key)

// 「ログイン状態を維持する」を外した場合は、ブラウザを閉じると消える sessionStorage に保存する。
const KEEP = 'studio-keep-login'
export const setKeepLogin = (keep: boolean) => localStorage.setItem(KEEP, keep ? '1' : '0')
const store = () => (localStorage.getItem(KEEP) === '0' ? sessionStorage : localStorage)
const storage = {
  getItem: (k: string) => store().getItem(k),
  setItem: (k: string, v: string) => store().setItem(k, v),
  removeItem: (k: string) => {
    localStorage.removeItem(k)
    sessionStorage.removeItem(k)
  },
}

export const supabase = createClient(url || 'http://localhost', key || 'missing', {
  auth: { storage, storageKey: 'studio-auth', detectSessionInUrl: false },
})

const LOGIN_DOMAIN = 'studio.internal'
export const loginEmail = (id: string) => `${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`

export class AppError extends Error {
  constructor(message: string, public status = 0) {
    super(message)
  }
}

// PTxxx はデータベース関数が返す日本語メッセージ。それ以外は内部情報を出さず、定型文にする。
export function toAppError(e: { code?: string; message?: string }): AppError {
  const status = /^PT(\d{3})$/.exec(e.code ?? '')?.[1]
  if (status) return new AppError(e.message ?? '', Number(status))
  if (e.code === '23514' || e.code === '22P02' || e.code === '22007' || e.code === '22008')
    return new AppError('入力内容の形式または文字数を確認してください。', 422)
  if (e.code === 'PGRST301' || e.code === 'PGRST303') return new AppError('ログインの有効期限が切れました。ログインし直してください。', 401)
  if (!navigator.onLine || /fetch|network/i.test(e.message ?? '')) return new AppError('通信できません。接続を確認して、もう一度お試しください。')
  console.error(e)
  return new AppError('処理できませんでした。時間をおいてもう一度お試しください。')
}

export async function rpc<T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw toAppError(error)
  return data as T
}

export async function adminMembers(body: Record<string, unknown>): Promise<{ id?: string }> {
  const { data, error } = await supabase.functions.invoke('admin-members', { body })
  if (!error) return data
  const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
  throw new AppError(detail?.error ?? '処理できませんでした。時間をおいてもう一度お試しください。')
}
