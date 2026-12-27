import { useQueryClient } from '@tanstack/react-query'
import { Download, FileDown, Paperclip, Pencil, Plus, Save, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useParams } from 'react-router'
import { useDirectory } from '../auth'
import { DocText } from '../components/text'
import { Button, Empty, Field, IconButton, LoadError, Loading, Modal, Notice, PageHeader, Panel, SearchBox, useAction, useFeedback } from '../components/ui'
import { refreshSpec, useSpec, useSpecs } from '../lib/data'
import { fmtDateTime } from '../lib/date'
import { download, fmtSize } from '../lib/files'
import { useParamState } from '../lib/params'
import { AppError, rpc, supabase } from '../lib/supabase'
import type { Spec, SpecDetail, SpecFile } from '../lib/types'

const MAX_FILES = 10
const MAX_SIZE = 20 * 1048576
const store = () => supabase.storage.from('spec-files')

export function SpecTable({ rows, empty }: { rows: Spec[]; empty: string }) {
  const { person } = useDirectory()
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <ul className="divide-y divide-line">
      {rows.map((s) => (
        <li key={s.id}><Link to={`/projects/${s.project_id}/specs/${s.id}`} className="grid items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-muted md:grid-cols-[1fr_5rem_9rem]">
          <span className="min-w-0"><span className="block truncate font-medium">{s.title}</span><span className="block truncate text-xs text-sub">最終更新 {person(s.updated_by)}</span></span>
          <span className="flex items-center gap-1 text-xs text-sub">{s.files.length > 0 && <><Paperclip size={13} />添付{s.files.length}件</>}</span>
          <span className="text-xs text-sub tabular-nums md:text-right">{fmtDateTime(s.updated_at)}</span>
        </Link></li>
      ))}
    </ul>
  )
}

export function Specs() {
  const { projectId } = useParams()
  const { projectName } = useDirectory()
  const q = useSpecs()
  const { get, set } = useParamState()
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const text = get('q').trim().toLowerCase()
  const all = q.data.filter((s) => s.project_id === projectId)
  const rows = all.filter((s) => !text || s.title.toLowerCase().includes(text) || s.files.some((f) => f.name.toLowerCase().includes(text))).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  return (
    <>
      <PageHeader title="仕様書" sub={projectName(projectId!)}>
        <Link to={`/projects/${projectId}/specs/new`}><Button variant="primary" icon={Plus} tabIndex={-1}>仕様書を追加</Button></Link>
      </PageHeader>
      {all.length > 0 && <div className="mb-4"><SearchBox className="md:w-72" label="仕様書名・ファイル名で検索" value={get('q')} onChange={(v) => set({ q: v })} /></div>}
      <div className="panel overflow-hidden"><SpecTable rows={rows} empty={all.length ? '条件に合う仕様書はありません。' : '仕様書はまだありません。'} /></div>
    </>
  )
}

const Missing = ({ projectId }: { projectId: string }) => <div className="panel"><Empty action={<Link className="link" to={`/projects/${projectId}/specs`}>仕様書一覧へ</Link>}>仕様書が見つかりません。削除された可能性があります。</Empty></div>

export function SpecEdit() {
  const { projectId, specId } = useParams()
  const q = useSpec(specId ?? '')
  if (!specId) return <Editor projectId={projectId!} />
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  if (!q.data || q.data.project_id !== projectId) return <Missing projectId={projectId!} />
  return <Editor projectId={projectId!} doc={q.data} />
}

function Editor({ projectId, doc }: { projectId: string; doc?: SpecDetail }) {
  const { projectName } = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm, fail } = useFeedback()
  const [run, busy] = useAction()
  // 編集を始めた時点の版を覚えておき、途中でほかの人が保存した場合は上書きせずに知らせる
  const [base] = useState(doc)
  const [title, setTitle] = useState(doc?.title ?? '')
  const [body, setBody] = useState(doc?.body ?? '')
  const [kept, setKept] = useState<SpecFile[]>(doc?.files ?? [])
  const [added, setAdded] = useState<File[]>([])
  const [dirty, setDirty] = useState(false)
  const leaving = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void confirm({ title: '保存していない内容があります', body: 'このまま移動すると、入力した内容は失われます。', ok: '破棄して移動', danger: true }).then((ok) => (ok ? blocker.proceed() : blocker.reset()))
  }, [blocker, confirm])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])
  const pick = (list: File[]) => {
    const big = list.find((f) => f.size > MAX_SIZE)
    if (big) return fail(new AppError(`「${big.name}」は20 MBを超えているため添付できません。`, 422))
    if (kept.length + added.length + list.length > MAX_FILES) return fail(new AppError(`添付は${MAX_FILES}個までです。`, 422))
    setAdded([...added, ...list])
    setDirty(true)
  }
  const save = async () => {
    let id = base?.id
    const uploaded: string[] = []
    const ok = await run(async () => {
      try {
        const files = [...kept]
        for (const f of added) {
          const ext = /\.([A-Za-z0-9]{1,8})$/.exec(f.name)?.[1].toLowerCase() ?? 'bin'
          const path = `${projectId}/${crypto.randomUUID()}.${ext}`
          const { error } = await store().upload(path, f, { contentType: f.type || 'application/octet-stream' })
          if (error) throw new AppError(`「${f.name}」を保存できませんでした。通信を確認して、もう一度お試しください。`)
          uploaded.push(path)
          files.push({ path, name: f.name, size: f.size })
        }
        id = (await rpc<{ id: string }>('save_spec', { p_id: base?.id ?? null, p_version: base?.version ?? null, p_data: { project_id: projectId, title, body, files } })).id
      } catch (e) {
        if (uploaded.length) await store().remove(uploaded)
        throw e
      }
      const gone = (base?.files ?? []).filter((f) => !kept.some((k) => k.path === f.path)).map((f) => f.path)
      if (gone.length) await store().remove(gone)
    }, base ? '仕様書を保存しました。' : '仕様書を追加しました。')
    if (!ok) return
    leaving.current = true
    await refreshSpec(qc, id!)
    void nav(`/projects/${projectId}/specs/${id}`, { replace: true })
  }
  const row = (key: string, name: string, size: number, drop: () => void) => (
    <li key={key} className="flex items-center gap-2 py-1 pr-1 pl-3"><Paperclip size={15} className="shrink-0 text-sub" /><span className="min-w-0 flex-1 break-all">{name}</span><span className="shrink-0 text-xs text-sub tabular-nums">{fmtSize(size)}</span>
      <IconButton icon={X} label={`${name}を外す`} onClick={() => { drop(); setDirty(true) }} /></li>
  )
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save() }}>
      <PageHeader title={base ? '仕様書を編集' : '仕様書を追加'} sub={projectName(projectId)}>
        <Button onClick={() => void nav(-1)}>キャンセル</Button>
        <Button type="submit" variant="primary" icon={Save} busy={busy}>保存</Button>
      </PageHeader>
      {base && doc && doc.version !== base.version && <div className="mb-4"><Notice>編集中に、ほかのメンバーがこの仕様書を更新しました。入力した内容を控えてから、画面を読み込み直してください。</Notice></div>}
      <div className="panel mx-auto max-w-4xl space-y-6 p-5 md:p-8">
        <Field label="仕様書の名前" required><input className="input" required maxLength={200} autoFocus={!base} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} /></Field>
        <Field label="本文" hint="行の先頭に「# 」を付けると見出し、「- 」を付けると箇条書きになります">
          <textarea className="input field-sizing-content min-h-96 leading-7!" maxLength={200000} value={body} onChange={(e) => { setBody(e.target.value); setDirty(true) }} />
        </Field>
        <div>
          <div className="mb-1 text-xs font-medium text-sub">添付ファイル</div>
          {kept.length + added.length > 0 && <ul className="mb-2 divide-y divide-line rounded-md border border-line">
            {kept.map((f) => row(f.path, f.name, f.size, () => setKept(kept.filter((x) => x !== f))))}
            {added.map((f, i) => row(`new-${i}-${f.name}`, f.name, f.size, () => setAdded(added.filter((x) => x !== f))))}
          </ul>}
          <input ref={picker} type="file" multiple hidden aria-label="添付ファイル" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) pick(list) }} />
          <Button icon={Paperclip} onClick={() => picker.current?.click()}>ファイルを追加</Button>
          <p className="mt-1.5 text-xs text-sub">PDF、Word、Excel、画像など。1つ20 MB、10個まで。</p>
        </div>
      </div>
    </form>
  )
}

export function SpecPage() {
  const { projectId, specId } = useParams()
  const q = useSpec(specId!)
  const dir = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [old, setOld] = useState<SpecDetail['spec_versions'][number] | null>(null)
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const s = q.data
  if (!s || s.project_id !== projectId) return <Missing projectId={projectId!} />
  const remove = async () => {
    if (!(await confirm({ title: '仕様書を削除しますか？', body: `「${s.title}」を削除します。代表者がゴミ箱から復元できます。`, ok: '削除', danger: true }))) return
    if (await run(() => rpc('delete_spec', { p_id: s.id }), '仕様書を削除しました。')) { void nav(`/projects/${projectId}/specs`); await refreshSpec(qc, s.id) }
  }
  const open = (f: SpecFile) => run(async () => {
    const { data, error } = await store().download(f.path)
    if (error) throw new AppError(`「${f.name}」をダウンロードできませんでした。`)
    download(f.name, data)
  })
  const pdf = async () => {
    if (window.studioDesktop) return void run(() => window.studioDesktop!.savePdf(`${s.title}.pdf`))
    const before = document.title
    document.title = s.title
    print()
    document.title = before
  }
  return (
    <>
      <PageHeader title="仕様書" sub={<Link className="link" to={`/projects/${projectId}/specs`}>{dir.projectName(projectId!)}の仕様書一覧</Link>}>
        {(s.created_by === dir.me.id || dir.canManage(s.project_id)) && <Button variant="danger" icon={Trash2} busy={busy} onClick={() => void remove()}>削除</Button>}
        <Button icon={FileDown} onClick={() => void pdf()}>PDF出力</Button>
        <Link to={`/projects/${projectId}/specs/${s.id}/edit`}><Button variant="primary" icon={Pencil} tabIndex={-1}>編集</Button></Link>
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_21rem] print:block">
        <article className="panel print-plain min-w-0 p-5 md:p-8">
          <h2 className="mb-2 text-2xl leading-snug font-bold break-words">{s.title}</h2>
          <p className="mb-6 border-b border-line pb-3 text-xs text-sub">{dir.projectName(s.project_id)} / 作成 {dir.person(s.created_by)} / 最終更新 {dir.person(s.updated_by)} {fmtDateTime(s.updated_at)}</p>
          {s.body ? <DocText>{s.body}</DocText> : <p className="text-sub">本文はありません。{s.files.length > 0 && '添付ファイルを確認してください。'}</p>}
        </article>
        <aside className="no-print min-w-0 space-y-5">
          <Panel title="添付ファイル" flush>
            {!s.files.length ? <Empty>添付ファイルはありません。</Empty> : <ul className="divide-y divide-line">{s.files.map((f) => (
              <li key={f.path}><button type="button" disabled={busy} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted" onClick={() => void open(f)}>
                <Download size={16} className="shrink-0 text-sub" /><span className="min-w-0 flex-1 break-all">{f.name}</span><span className="shrink-0 text-xs text-sub tabular-nums">{fmtSize(f.size)}</span></button></li>
            ))}</ul>}
          </Panel>
          <Panel title="変更履歴" flush>
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">{s.spec_versions.map((v) => (
              <li key={v.id}><button type="button" className="w-full px-4 py-2.5 text-left hover:bg-muted" onClick={() => setOld(v)}>
                <span className="flex justify-between"><span className="font-medium">第{v.version_no}版</span><span className="text-xs text-sub tabular-nums">{fmtDateTime(v.created_at)}</span></span><span className="text-xs text-sub">{dir.person(v.edited_by)}</span></button></li>
            ))}</ul>
          </Panel>
        </aside>
      </div>
      {old && <Modal wide title={`第${old.version_no}版（${fmtDateTime(old.created_at)}）`} onClose={() => setOld(null)}>
        <h3 className="mb-4 text-lg font-bold">{old.title}</h3>
        {old.body ? <DocText>{old.body}</DocText> : <p className="text-sub">本文はありません。</p>}
      </Modal>}
    </>
  )
}
