import { useQueryClient } from '@tanstack/react-query'
import { Copy, FileDown, FileUp, Pencil, Plus, Save, Send, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useDirectory } from '../auth'
import { FilePanel, FilePicker, removeFiles, uploadFiles } from '../components/files'
import { LinkText } from '../components/text'
import { Button, Empty, Field, LoadError, Loading, Modal, Notice, PageHeader, Panel, ProposalStatusTag, SearchBox, Select, useAction, useFeedback } from '../components/ui'
import { PopOut } from '../components/popout'
import { useUnsaved } from '../components/unsaved'
import { refreshProposal, useProposal, useProposals } from '../lib/data'
import { dateOf, fmtDate, fmtDateTime } from '../lib/date'
import { PROPOSAL_SECTIONS, PROPOSAL_STATUS } from '../lib/labels'
import { useParamState } from '../lib/params'
import { rpc } from '../lib/supabase'
import type { Proposal, ProposalContent, ProposalDetail, SpecFile } from '../lib/types'

export function ProposalTable({ rows, empty }: { rows: Proposal[]; empty: string }) {
  const { person, projectName } = useDirectory()
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <ul className="divide-y divide-line">
      {rows.map((p) => (
        <li key={p.id}><Link to={`/proposals/${p.id}`} className="grid items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-muted md:grid-cols-[1fr_7rem_9rem]">
          <span className="min-w-0"><span className="block truncate font-medium">{p.title}</span><span className="block truncate text-xs text-sub">{projectName(p.project_id) || '新規企画'} / {person(p.created_by)}</span></span>
          <ProposalStatusTag status={p.status} />
          <span className="text-xs text-sub tabular-nums md:text-right">{fmtDateTime(p.updated_at)}</span>
        </Link></li>
      ))}
    </ul>
  )
}

export function Proposals() {
  const { projectId } = useParams()
  const q = useProposals()
  const { projects, profiles, projectById, me } = useDirectory()
  const { get, set: setAll } = useParamState()
  const set = (k: string, v: string) => setAll({ [k]: v })
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const text = get('q').trim().toLowerCase()
  const project = projectId ?? get('project')
  const rows = q.data.filter((p) =>
    (!project || (project === 'none' ? !p.project_id : p.project_id === project)) && (!get('status') || p.status === get('status'))
    && (!get('author') || p.created_by === get('author')) && (!text || p.title.toLowerCase().includes(text)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const wait = me.admin ? q.data.filter((p) => ['submitted', 'reviewing'].includes(p.status) && (!projectId || p.project_id === projectId)).length : 0
  const authors = profiles.filter((p) => q.data.some((x) => x.created_by === p.id))
  const w = 'md:w-auto md:max-w-48'
  return (
    <>
      <PageHeader title="企画書" sub={projectId ? projectById.get(projectId)?.name : wait ? `確認が必要な企画書が${wait}件あります` : undefined}>
        <Link to={`/proposals/import${projectId ? `?project=${projectId}` : ''}`}><Button icon={FileUp} tabIndex={-1}>Wordから取り込む</Button></Link>
        <Link to={`/proposals/new${projectId ? `?project=${projectId}` : ''}`}><Button variant="primary" icon={Plus} tabIndex={-1}>企画書を作成</Button></Link>
      </PageHeader>
      <div className="mb-4 grid grid-cols-2 gap-2 md:flex">
        <SearchBox className="col-span-2 md:w-64" label="企画タイトルで検索" value={get('q')} onChange={(v) => set('q', v)} />
        {!projectId && <Select className={w} label="プロジェクト" empty="全プロジェクト" options={[...projects, { id: 'none', name: '新規企画' }]} value={get('project')} onChange={(v) => set('project', v)} />}
        <Select className={w} label="作成者" empty="全作成者" options={authors} value={get('author')} onChange={(v) => set('author', v)} />
        <Select className={w} label="ステータス" empty="全ステータス" options={PROPOSAL_STATUS} value={get('status')} onChange={(v) => set('status', v)} />
      </div>
      <div className="panel overflow-hidden"><ProposalTable rows={rows} empty={q.data.length ? '条件に合う企画書はありません。' : '企画書はまだありません。'} /></div>
    </>
  )
}

export function ProposalEdit() {
  const { proposalId } = useParams()
  const q = useProposal(proposalId ?? '')
  const { me } = useDirectory()
  if (!proposalId) return <Editor />
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  if (!q.data) return <Missing />
  if (!canEdit(q.data, me)) return <div className="panel"><Empty action={<Link className="link" to={`/proposals/${proposalId}`}>企画書に戻る</Link>}>この企画書は編集できません。編集できるのは、下書きまたは修正依頼中の作成者と、代表者です。</Empty></div>
  return <Editor doc={q.data} />
}
const canEdit = (p: Proposal, me: { id: string; admin: boolean }) => me.admin || (p.created_by === me.id && ['draft', 'revision_requested'].includes(p.status))
const Missing = () => <div className="panel"><Empty action={<Link className="link" to="/proposals">企画書一覧へ</Link>}>企画書が見つかりません。削除されたか、閲覧する権限がありません。</Empty></div>

function Editor({ doc }: { doc?: ProposalDetail }) {
  const [params] = useSearchParams()
  const { projects, me } = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  // 編集を始めた時点の版を覚えておき、途中でほかの人が保存した場合は上書きせずに知らせる
  const [base] = useState(doc)
  const [title, setTitle] = useState(doc?.title ?? '')
  const [project, setProject] = useState(doc ? (doc.project_id ?? '') : (params.get('project') ?? ''))
  const [content, setContent] = useState<ProposalContent>(doc?.content ?? {})
  const [dirty, setDirty] = useState(false)
  const [kept, setKept] = useState<SpecFile[]>(doc?.files ?? [])
  const [added, setAdded] = useState<File[]>([])
  const leaving = useUnsaved(dirty)
  const touch = <T,>(f: (v: T) => void) => (v: T) => { f(v); setDirty(true) }
  const save = async (submit: boolean) => {
    if (submit && !(await confirm({ title: '企画書を提出しますか？', body: '提出後は、代表者が確認を終えるまで編集できません。', ok: '保存して提出' }))) return
    let id = base?.id
    const saved = await run(async () => {
      const uploaded = await uploadFiles('proposal-files', me.id, added)
      let r: { id: string; version: number }
      try {
        r = await rpc('save_proposal', { p_id: base?.id ?? null, p_version: base?.version ?? null, p_data: { title, project_id: project, content, files: [...kept, ...uploaded] } })
      } catch (e) {
        await removeFiles('proposal-files', uploaded)
        throw e
      }
      id = r.id
      await removeFiles('proposal-files', (base?.files ?? []).filter((f) => !kept.some((k) => k.path === f.path)))
      leaving.current = true
      if (submit) await rpc('submit_proposal', { p_id: r.id, p_version: r.version, p_submit: true })
    }, submit ? '企画書を提出しました。' : '企画書を保存しました。')
    if (saved || (leaving.current && id)) { await refreshProposal(qc, id!); void nav(`/proposals/${id}`, { replace: true }) }
  }
  const mine = !base || base.created_by === me.id
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'submit') }}>
      <PageHeader title={base ? '企画書を編集' : '企画書を作成'} sub={base?.title}>
        <Button onClick={() => void nav(-1)}>キャンセル</Button>
        <Button type="submit" value="save" icon={Save} busy={busy}>保存</Button>
        {mine && (!base || ['draft', 'revision_requested'].includes(base.status)) && <Button type="submit" value="submit" variant="primary" icon={Send} busy={busy}>保存して提出</Button>}
      </PageHeader>
      {base && doc && doc.version !== base.version && <div className="mb-4"><Notice>編集中に、ほかのメンバーがこの企画書を更新しました。入力した内容を控えてから、画面を読み込み直してください。</Notice></div>}
      {base?.status === 'revision_requested' && base.proposal_reviews[0] && <div className="mb-4"><Notice><p className="font-medium">修正依頼</p><p className="whitespace-pre-wrap"><LinkText>{base.proposal_reviews[0].comment}</LinkText></p></Notice></div>}
      <div className="panel mx-auto max-w-4xl space-y-6 p-5 md:p-8">
        <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
          <Field label="企画タイトル" required><input className="input" required maxLength={200} value={title} onChange={(e) => touch(setTitle)(e.target.value)} /></Field>
          <Field label="対象プロジェクト" hint={project ? '参加メンバー全員が閲覧できます' : '自分と代表者だけが閲覧できます'}><Select value={project} empty="新規企画（未定）" options={projects} onChange={touch(setProject)} /></Field>
        </div>
        {PROPOSAL_SECTIONS.map((s, i) => (
          <Field key={s.key} label={`${i + 1}. ${s.label}`} hint={s.hint}>
            <textarea className={`input field-sizing-content ${s.key === 'details' ? 'min-h-48' : 'min-h-24'}`} value={content[s.key] ?? ''} onChange={(e) => touch(setContent)({ ...content, [s.key]: e.target.value })} />
          </Field>
        ))}
        <FilePicker bucket="proposal-files" kept={kept} added={added} onChange={(k, a) => { setKept(k); setAdded(a); setDirty(true) }} />
      </div>
    </form>
  )
}

export function ProposalPage() {
  const { proposalId } = useParams()
  const q = useProposal(proposalId!)
  const dir = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [review, setReview] = useState<'revision_requested' | 'approved' | 'rejected' | null>(null)
  const [comment, setComment] = useState('')
  const [old, setOld] = useState<ProposalDetail['proposal_versions'][number] | null>(null)
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const p = q.data
  if (!p) return <Missing />
  const act = async (job: () => Promise<unknown>, done: string) => { const ok = await run(job, done); await refreshProposal(qc, p.id); return ok }
  const mine = p.created_by === dir.me.id
  const reviewable = dir.me.admin && ['submitted', 'reviewing'].includes(p.status)
  const send = (action: string, note = '') => rpc('review_proposal', { p_id: p.id, p_version: p.version, p_action: action, p_comment: note })
  const pdf = async () => {
    if (window.studioDesktop) await run(() => window.studioDesktop!.savePdf(`${p.title}.pdf`))
    else {
      const before = document.title
      document.title = p.title
      print()
      document.title = before
    }
  }
  const remove = async () => {
    if (!(await confirm({ title: '企画書を削除しますか？', body: `「${p.title}」を削除します。代表者がゴミ箱から復元できます。`, ok: '削除', danger: true }))) return
    if (await act(() => rpc('delete_proposal', { p_id: p.id }), '企画書を削除しました。')) void nav('/proposals')
  }
  const duplicate = () => run(async () => {
    const id = await rpc<string>('duplicate_proposal', { p_id: p.id })
    await refreshProposal(qc, id)
    void nav(`/proposals/${id}/edit`)
  }, '企画書を複製しました。')
  const LABEL = { revision_requested: '修正を依頼', approved: '承認', rejected: '却下' }
  return (
    <>
      <PageHeader title="企画書" sub={<ProposalStatusTag status={p.status} />}>
        <PopOut name={p.title} />
        {(dir.me.admin || (mine && p.status !== 'approved')) && <Button variant="danger" icon={Trash2} onClick={() => void remove()}>削除</Button>}
        <Button icon={Copy} busy={busy} onClick={() => void duplicate()}>複製</Button>
        <Button icon={FileDown} onClick={() => void pdf()}>PDF出力</Button>
        {mine && p.status === 'submitted' && <Button icon={Undo2} busy={busy} onClick={() => void act(() => rpc('submit_proposal', { p_id: p.id, p_version: p.version, p_submit: false }), '提出を取り下げました。')}>取り下げ</Button>}
        {canEdit(p, dir.me) && <Link to={`/proposals/${p.id}/edit`}><Button icon={Pencil} tabIndex={-1}>編集</Button></Link>}
        {mine && ['draft', 'revision_requested'].includes(p.status) && <Button variant="primary" icon={Send} busy={busy} onClick={() => void act(() => rpc('submit_proposal', { p_id: p.id, p_version: p.version, p_submit: true }), '企画書を提出しました。')}>提出</Button>}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_21rem] print:block">
        <article className="panel print-plain min-w-0 p-5 md:p-8">
          <h2 className="mb-4 text-2xl leading-snug font-bold break-words">{p.title}</h2>
          <dl className="mb-7 grid grid-cols-[8rem_1fr] gap-y-1 border-y border-line py-3 text-sm sm:grid-cols-[6rem_1fr_8rem_1fr]">
            <dt className="text-sub">企画者</dt><dd>{dir.person(p.created_by)}</dd><dt className="text-sub">対象プロジェクト</dt><dd>{dir.projectName(p.project_id) || '新規企画'}</dd>
            <dt className="text-sub">作成日</dt><dd className="tabular-nums">{fmtDate(dateOf(p.created_at))}</dd><dt className="text-sub">最終更新日</dt><dd className="tabular-nums">{fmtDate(dateOf(p.updated_at))}</dd>
            <dt className="text-sub">ステータス</dt><dd>{PROPOSAL_STATUS[p.status]}</dd>
          </dl>
          <Body content={p.content} />
        </article>
        <aside className="no-print min-w-0 space-y-5">
          {reviewable && (
            <Panel title="企画書の確認">
              <div className="grid gap-2">
                {p.status === 'submitted' && <Button busy={busy} onClick={() => void act(() => send('reviewing'), '「確認中」にしました。')}>確認を始める</Button>}
                <Button variant="primary" onClick={() => { setComment(''); setReview('approved') }}>承認</Button>
                <Button onClick={() => { setComment(''); setReview('revision_requested') }}>修正を依頼</Button>
                <Button variant="danger" onClick={() => { setComment(''); setReview('rejected') }}>却下</Button>
              </div>
            </Panel>
          )}
          <FilePanel bucket="proposal-files" files={p.files} />
          <Panel title="確認の記録" flush>
            {!p.proposal_reviews.length ? <Empty>確認の記録はまだありません。</Empty> : <ul className="divide-y divide-line">{p.proposal_reviews.map((r) => (
              <li key={r.id} className="px-4 py-2.5"><div className="flex justify-between gap-2"><ProposalStatusTag status={r.action} /><span className="text-xs text-sub tabular-nums">{fmtDateTime(r.created_at)}</span></div>
                <div className="text-xs text-sub">{dir.person(r.reviewer_id)}</div>{r.comment && <p className="mt-1 break-words whitespace-pre-wrap"><LinkText>{r.comment}</LinkText></p>}</li>
            ))}</ul>}
          </Panel>
          <Panel title="変更履歴" flush>
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">{p.proposal_versions.map((v) => (
              <li key={v.id}><button type="button" className="w-full px-4 py-2.5 text-left hover:bg-muted" onClick={() => setOld(v)}>
                <span className="flex justify-between"><span className="font-medium">第{v.version_no}版</span><span className="text-xs text-sub tabular-nums">{fmtDateTime(v.created_at)}</span></span><span className="text-xs text-sub">{dir.person(v.edited_by)}</span></button></li>
            ))}</ul>
          </Panel>
        </aside>
      </div>
      {review && (
        <Modal title={`企画書を${LABEL[review]}`} onClose={() => setReview(null)} onSubmit={() => void act(() => send(review, comment), `企画書を${LABEL[review]}しました。`).then((ok) => ok && setReview(null))}
          footer={<><Button onClick={() => setReview(null)}>キャンセル</Button><Button type="submit" variant={review === 'rejected' ? 'danger' : 'primary'} busy={busy}>{LABEL[review]}</Button></>}>
          <Field label={review === 'revision_requested' ? '修正してほしい内容' : 'コメント（任意）'} required={review === 'revision_requested'} hint="作成者は、企画書の「確認の記録」で見られます">
            <textarea className="input min-h-32" autoFocus required={review === 'revision_requested'} maxLength={5000} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
        </Modal>
      )}
      {old && <Modal wide title={`第${old.version_no}版（${fmtDateTime(old.created_at)}）`} onClose={() => setOld(null)}>
        <h3 className="mb-4 text-lg font-bold">{old.title}</h3>
        <Body content={old.content} previous={p.proposal_versions.find((v) => v.version_no === old.version_no - 1)?.content} />
      </Modal>}
    </>
  )
}

function Body({ content, previous }: { content: ProposalContent; previous?: ProposalContent }) {
  return (
    <div className="space-y-6">
      {PROPOSAL_SECTIONS.map((s, i) => {
        const changed = previous && (previous[s.key] ?? '') !== (content[s.key] ?? '')
        return (
          <section key={s.key}>
            <h3 className="mb-1 font-bold">{i + 1}. {s.label}{changed && <span className="ml-2 rounded-sm border border-accent-line bg-accent-soft px-1.5 text-xs font-normal">この版で変更</span>}</h3>
            <p className="break-words whitespace-pre-wrap">{content[s.key] ? <LinkText>{content[s.key]}</LinkText> : <span className="text-sub">未記入</span>}</p>
            {changed && <details className="mt-1 text-xs text-sub"><summary className="cursor-pointer">変更前を表示</summary><p className="mt-1 break-words whitespace-pre-wrap">{previous[s.key] || '未記入'}</p></details>}
          </section>
        )
      })}
    </div>
  )
}
