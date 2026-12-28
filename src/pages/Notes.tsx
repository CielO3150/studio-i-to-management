import { useQueryClient } from '@tanstack/react-query'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useDirectory } from '../auth'
import { LinkText } from '../components/text'
import { Avatar, Button, Empty, IconButton, LoadError, Loading, PageHeader, SearchBox, useAction, useFeedback } from '../components/ui'
import { PopOut } from '../components/popout'
import { useUnsaved } from '../components/unsaved'
import { useNotes } from '../lib/data'
import { fmtDateTime } from '../lib/date'
import { copyText } from '../lib/files'
import { rpc } from '../lib/supabase'
import type { Note } from '../lib/types'

/** プロジェクトの参加メンバー全員で使うメモ */
export function Notes() {
  const projectId = useParams().projectId!
  const { projectName, person, profileOf, me, canManage } = useDirectory()
  const q = useNotes(projectId)
  const qc = useQueryClient()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [text, setText] = useState('')
  const [edit, setEdit] = useState<{ note: Note; body: string } | null>(null)
  const [find, setFind] = useState('')
  useUnsaved(Boolean(text.trim()) || Boolean(edit && edit.body !== edit.note.body))
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const save = async (note: Note | null, body: string) => {
    const ok = await run(() => rpc('save_note', { p_id: note?.id ?? null, p_version: note?.version ?? null, p_data: { project_id: projectId, body } }), note ? 'メモを保存しました。' : 'メモを追加しました。')
    await qc.invalidateQueries({ queryKey: ['notes', projectId] })
    return ok
  }
  const remove = async (n: Note) => {
    if (!(await confirm({ title: 'メモを削除しますか？', body: '代表者がゴミ箱から復元できます。', ok: '削除', danger: true }))) return
    await run(() => rpc('delete_note', { p_id: n.id }), 'メモを削除しました。')
    await qc.invalidateQueries({ queryKey: ['notes', projectId] })
  }
  const word = find.trim().toLowerCase()
  const rows = q.data.filter((n) => !word || n.body.toLowerCase().includes(word) || person(n.created_by).toLowerCase().includes(word))
  return (
    <>
      <PageHeader title="メモ" sub={projectName(projectId)}><PopOut name="メモ" /></PageHeader>
      <div className="max-w-4xl space-y-4">
        <form className="panel p-4" onSubmit={(e) => { e.preventDefault(); void save(null, text).then((ok) => { if (ok) setText('') }) }}>
          <textarea aria-label="新しいメモ" placeholder="思いついたことや決まったことを書く" className="input field-sizing-content min-h-24" maxLength={10000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-2 flex justify-end"><Button type="submit" variant="primary" icon={Plus} busy={busy} disabled={!text.trim()}>メモを追加</Button></div>
        </form>
        {q.data.length > 5 && <SearchBox className="md:w-72" label="メモを検索" value={find} onChange={setFind} />}
        {!rows.length ? <div className="panel"><Empty>{q.data.length ? '条件に合うメモはありません。' : 'メモはまだありません。参加メンバー全員が見て書き込めます。'}</Empty></div> : (
          <ul className="space-y-3">{rows.map((n) => (
            <li key={n.id} className="panel p-4">
              <div className="mb-2 flex items-center gap-2">
                <Avatar profile={profileOf(n.created_by)} size={26} />
                <span className="min-w-0 flex-1 text-xs text-sub"><span className="mr-2 text-sm font-medium text-ink">{person(n.created_by)}</span><span className="tabular-nums">{fmtDateTime(n.created_at)}</span>{n.version > 1 && <span className="ml-2">{person(n.updated_by)}が{fmtDateTime(n.updated_at)}に編集</span>}</span>
                {edit?.note.id !== n.id && <span className="-my-1 flex">
                  <IconButton icon={Copy} label="メモをコピー" onClick={() => void run(() => copyText(n.body), 'コピーしました。')} />
                  <IconButton icon={Pencil} label="メモを編集" onClick={() => setEdit({ note: n, body: n.body })} />
                  {(n.created_by === me.id || canManage(projectId)) && <IconButton icon={Trash2} label="メモを削除" disabled={busy} onClick={() => void remove(n)} />}
                </span>}
              </div>
              {edit?.note.id === n.id ? (
                <form onSubmit={(e) => { e.preventDefault(); void save(edit.note, edit.body).then((ok) => { if (ok) setEdit(null) }) }}>
                  <textarea aria-label="メモの内容" className="input field-sizing-content min-h-24" autoFocus maxLength={10000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
                  <div className="mt-2 flex justify-end gap-2"><Button onClick={() => setEdit(null)}>キャンセル</Button><Button type="submit" variant="primary" busy={busy} disabled={!edit.body.trim()}>保存</Button></div>
                </form>
              ) : <p className="break-words whitespace-pre-wrap"><LinkText>{n.body}</LinkText></p>}
            </li>
          ))}</ul>
        )}
      </div>
    </>
  )
}
