import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useMe } from '../auth'
import { AuthFrame } from '../components/Layout'
import { Button, Field, Notice, useAction } from '../components/ui'
import { AppError, loginEmail, rpc, setKeepLogin, supabase } from '../lib/supabase'

export function Login() {
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [keep, setKeep] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    setError('')
    setKeepLogin(keep)
    const { error: e } = await supabase.auth.signInWithPassword({ email: loginEmail(id), password: pw })
    setBusy(false)
    if (!e) return
    setError(
      e.code === 'invalid_credentials' || e.code === 'validation_failed' ? 'ログインIDまたはパスワードが違います。'
        : e.code === 'user_banned' ? 'このアカウントは停止されています。代表者に確認してください。'
          : e.status === 429 ? '試行回数が多すぎます。しばらく待ってから、もう一度お試しください。'
            : '通信できませんでした。接続を確認して、もう一度お試しください。')
  }
  return (
    <AuthFrame title="ログイン">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        {error && <div role="alert"><Notice>{error}</Notice></div>}
        <Field label="ログインID"><input className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus value={id} onChange={(e) => setId(e.target.value)} /></Field>
        <Field label="パスワード"><input className="input" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-(--accent)" checked={keep} onChange={(e) => setKeep(e.target.checked)} />ログイン状態を維持する</label>
        <Button type="submit" variant="primary" busy={busy} className="w-full">ログイン</Button>
        <p className="text-xs text-sub">IDとパスワードは代表者が発行します。忘れた場合は、代表者に再発行を依頼してください。</p>
      </form>
    </AuthFrame>
  )
}

export function PasswordForm({ done }: { done?: () => void }) {
  const me = useMe()
  const qc = useQueryClient()
  const [run, busy] = useAction()
  const [f, setF] = useState({ now: '', next: '', again: '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = () => run(async () => {
    if (f.next.length < 10) throw new AppError('新しいパスワードは10文字以上にしてください。')
    if (f.next !== f.again) throw new AppError('確認用のパスワードが一致しません。')
    if (f.next === f.now) throw new AppError('いまと違うパスワードにしてください。')
    const check = await supabase.auth.signInWithPassword({ email: loginEmail(me.loginId), password: f.now })
    if (check.error) throw new AppError('現在のパスワードが違います。')
    const { error } = await supabase.auth.updateUser({ password: f.next })
    if (error) throw new AppError(error.code === 'weak_password' ? 'パスワードが簡単すぎます。別のものにしてください。' : 'パスワードを変更できませんでした。')
    await rpc('password_changed')
    // ほかの端末に残っているログインを無効にする
    await supabase.auth.signOut({ scope: 'others' })
    setF({ now: '', next: '', again: '' })
    await qc.invalidateQueries({ queryKey: ['me'] })
    done?.()
  }, 'パスワードを変更しました。')
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <input type="text" autoComplete="username" value={me.loginId} readOnly hidden />
      <Field label="現在のパスワード"><input className="input" type="password" autoComplete="current-password" required value={f.now} onChange={set('now')} /></Field>
      <Field label="新しいパスワード" hint="10文字以上"><input className="input" type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={f.next} onChange={set('next')} /></Field>
      <Field label="新しいパスワード（確認）"><input className="input" type="password" autoComplete="new-password" required value={f.again} onChange={set('again')} /></Field>
      <Button type="submit" variant="primary" busy={busy}>パスワードを変更</Button>
    </form>
  )
}

export const FirstPassword = () => (
  <AuthFrame title="パスワードの変更">
    <p className="mb-4">初期パスワードを、自分だけが知っているものに変更してください。</p>
    <PasswordForm />
    <button type="button" className="link mt-4 text-xs" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>ログアウト</button>
  </AuthFrame>
)
