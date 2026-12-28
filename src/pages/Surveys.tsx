import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, ClipboardPaste, Copy, FileDown, FileUp, Lock, Pencil, Plus, Save, Trash2, Unlock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useDirectory } from '../auth'
import { TaskRows } from '../components/tasks'
import { LinkText } from '../components/text'
import { PopOut } from '../components/popout'
import { Button, cx, Empty, Field, IconButton, LoadError, Loading, Modal, Notice, PageHeader, Panel, Progress, Select, Tabs, Tag, useAction, useFeedback } from '../components/ui'
import { useUnsaved } from '../components/unsaved'
import { useAnswers, useSurveys, useTasks } from '../lib/data'
import { fmtDateTime } from '../lib/date'
import { copyText, download, toCsv } from '../lib/files'
import { AppError, rpc } from '../lib/supabase'
import { MARKS, parseSurvey, people, question, readText, results, resultText, sections, signOf } from '../lib/survey'
import type { Answer, Mark, Question, Survey } from '../lib/types'

export function SurveyTable({ rows, empty }: { rows: Survey[]; empty: string }) {
  const { person } = useDirectory()
  if (!rows.length) return <Empty>{empty}</Empty>
  return (
    <ul className="divide-y divide-line">{rows.map((s) => {
      const steps = sections(s.questions).length
      return (
        <li key={s.id}><Link to={`/projects/${s.project_id}/surveys/${s.id}`} className="grid items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-muted md:grid-cols-[1fr_6rem_9rem]">
          <span className="min-w-0"><span className="block truncate font-medium">{s.title}</span><span className="block truncate text-xs text-sub">{steps > 1 && `${steps}ステップ / `}{s.questions.length}問 / 作成 {person(s.created_by)}</span></span>
          <span><Tag tone={s.closed ? 'gray' : 'green'}>{s.closed ? '締め切り' : '回答受付中'}</Tag></span>
          <span className="text-xs text-sub tabular-nums md:text-right">{fmtDateTime(s.updated_at)}</span>
        </Link></li>
      )
    })}</ul>
  )
}

/** テキストファイルを選ぶか落とすと、そのままアンケートを作って開く */
export function SurveyUpload({ projectId }: { projectId: string }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const { toast: said } = useFeedback()
  const [run, busy] = useAction()
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const upload = async (f: File) => {
    let made = { id: '', steps: 0, count: 0 }
    const ok = await run(async () => {
      if (f.size > 2 * 1048576 || !/\.(txt|md|text)$/i.test(f.name) && !f.type.startsWith('text/')) throw new AppError('テキストファイル（.txt）を選んでください。', 422)
      const r = parseSurvey(await readText(f))
      if (!r.questions.length) throw new AppError('質問を読み取れませんでした。「A. 見出し」の下に「1. 質問」の形で書いてください。', 422)
      if (r.questions.length > 300) throw new AppError('質問は300個までです。ファイルを分けてください。', 422)
      const title = (r.title || f.name.replace(/\.[^.]+$/, '')).slice(0, 200)
      const { id } = await rpc<{ id: string }>('save_survey', { p_id: null, p_version: null, p_data: { project_id: projectId, title, description: r.description, questions: r.questions } })
      made = { id, steps: sections(r.questions).length, count: r.questions.length }
      await qc.invalidateQueries({ queryKey: ['surveys', projectId] })
    })
    if (!ok) return
    said(`${made.steps > 1 ? `${made.steps}ステップ・` : ''}${made.count}問のアンケートを作りました。`)
    void nav(`/projects/${projectId}/surveys/${made.id}`)
  }
  return (
    <div onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) void upload(f) }}
      className={cx('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-dashed p-3', over ? 'border-accent-ink bg-accent-soft' : 'border-line')}>
      <input ref={file} type="file" hidden accept=".txt,.md,text/plain" aria-label="アンケートのテキストファイル" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
      <Button icon={FileUp} busy={busy} onClick={() => file.current?.click()}>テキストから作る</Button>
      <p className="min-w-52 flex-1 text-xs text-sub">テキストファイル（.txt）を選ぶか、ここに落とすと、自動でアンケートになります。「A. 見出し」「B. 見出し」がステップに、「1. 質問」のような番号付きの行が質問になります。</p>
    </div>
  )
}

export function Surveys() {
  const projectId = useParams().projectId!
  const { projectName } = useDirectory()
  const q = useSurveys(projectId)
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  return (
    <>
      <PageHeader title="アンケート" sub={projectName(projectId)}><Link to={`/projects/${projectId}/surveys/new`}><Button variant="primary" icon={Plus} tabIndex={-1}>アンケートを作成</Button></Link></PageHeader>
      <div className="mb-4"><SurveyUpload projectId={projectId} /></div>
      <div className="panel overflow-hidden"><SurveyTable rows={q.data} empty="アンケートはまだありません。テストプレイの確認項目などを作り、参加メンバー全員で答えられます。" /></div>
    </>
  )
}

const Missing = ({ projectId }: { projectId: string }) => <div className="panel"><Empty action={<Link className="link" to={`/projects/${projectId}/surveys`}>アンケート一覧へ</Link>}>アンケートが見つかりません。削除された可能性があります。</Empty></div>

export function SurveyEdit() {
  const { projectId, surveyId } = useParams()
  const q = useSurveys(projectId!)
  if (!surveyId) return <Editor projectId={projectId!} />
  if (q.isPending) return <Loading />
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />
  const doc = q.data.find((s) => s.id === surveyId)
  return doc ? <Editor projectId={projectId!} doc={doc} /> : <Missing projectId={projectId!} />
}

type Group = { key: string; name: string; items: Question[] }
const toGroups = (list: Question[]): Group[] => sections(list).map((s) => ({ key: s.items[0].q.id, name: s.name, items: s.items.map((i) => i.q) }))
const swap = <T,>(list: T[], i: number, j: number) => { const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; return next }

function Editor({ projectId, doc }: { projectId: string; doc?: Survey }) {
  const { projectName } = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [base] = useState(doc)
  const [title, setTitle] = useState(doc?.title ?? '')
  const [description, setDescription] = useState(doc?.description ?? '')
  const [groups, setGroups] = useState<Group[]>(() => (doc ? toGroups(doc.questions) : [{ key: 'first', name: '', items: [question()] }]))
  const [dirty, setDirty] = useState(false)
  const [paste, setPaste] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const leaving = useUnsaved(dirty)
  const change = (next: Group[]) => { setGroups(next); setDirty(true) }
  const patch = (g: Group, v: Partial<Group>) => change(groups.map((x) => (x === g ? { ...x, ...v } : x)))
  const filled = groups.flatMap((g) => g.items.filter((q) => q.text.trim()).map((q) => ({ ...q, section: g.name.trim(), text: q.text.trim() })))
  const load = async (text: string) => {
    const r = parseSurvey(text)
    if (!r.questions.length) return void run(async () => { throw new AppError('質問を読み取れませんでした。1行に1つずつ質問を書いてください。', 422) })
    if (filled.length && !(await confirm({ title: '質問を入れ替えますか？', body: `いまの${filled.length}問を、読み取った${r.questions.length}問に入れ替えます。すでに集まった回答は、結果に表示されなくなります。`, ok: '入れ替える' }))) return
    setTitle(title || r.title.slice(0, 200))
    setDescription(description || r.description)
    change(toGroups(r.questions))
    setPaste(null)
  }
  const save = async () => {
    let id = base?.id
    const ok = await run(async () => {
      id = (await rpc<{ id: string }>('save_survey', { p_id: base?.id ?? null, p_version: base?.version ?? null, p_data: { project_id: projectId, title, description, questions: filled } })).id
      await qc.invalidateQueries({ queryKey: ['surveys', projectId] })
    }, 'アンケートを保存しました。')
    if (!ok) return
    leaving.current = true
    void nav(`/projects/${projectId}/surveys/${id}`, { replace: true })
  }
  let no = 0
  return (
    <>
    <form onSubmit={(e) => { e.preventDefault(); void save() }}>
      <PageHeader title={base ? 'アンケートを編集' : 'アンケートを作成'} sub={projectName(projectId)}>
        <Button onClick={() => void nav(-1)}>キャンセル</Button>
        <Button type="submit" variant="primary" icon={Save} busy={busy}>保存</Button>
      </PageHeader>
      <div className="mx-auto max-w-4xl space-y-5">
        {base && doc && doc.version !== base.version && <Notice>編集中に、ほかのメンバーがこのアンケートを更新しました。入力した内容を控えてから、画面を読み込み直してください。</Notice>}
        <Panel>
          <div className="space-y-4">
            <Field label="アンケートの名前" required><input className="input" required maxLength={200} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} /></Field>
            <Field label="説明"><textarea className="input field-sizing-content min-h-20" maxLength={10000} value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true) }} /></Field>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={file} type="file" hidden accept=".txt,.md,.csv,text/plain" aria-label="質問のファイル" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readText(f).then(load) }} />
              <Button icon={FileUp} onClick={() => file.current?.click()}>テキストファイルから取り込む</Button>
              <Button icon={ClipboardPaste} onClick={() => setPaste('')}>文章を貼り付ける</Button>
            </div>
          </div>
        </Panel>
        {groups.map((g, gi) => (
          <section key={g.key} className="panel" aria-label={g.name || `ステップ${gi + 1}`}>
            <div className="flex items-center gap-1 border-b border-line p-3">
              <input className="input font-medium" aria-label={`ステップ${gi + 1}の見出し`} placeholder="見出し（なくても可）" maxLength={200} value={g.name} onChange={(e) => patch(g, { name: e.target.value })} />
              <IconButton icon={ArrowUp} label="ステップを上へ" disabled={!gi} onClick={() => change(swap(groups, gi, gi - 1))} />
              <IconButton icon={ArrowDown} label="ステップを下へ" disabled={gi === groups.length - 1} onClick={() => change(swap(groups, gi, gi + 1))} />
              <IconButton icon={Trash2} label="ステップを削除" disabled={groups.length === 1} onClick={() => void (async () => { if (!g.items.some((q) => q.text.trim()) || await confirm({ title: 'ステップを削除しますか？', body: `中の質問${g.items.length}問も削除します。`, ok: '削除', danger: true })) change(groups.filter((x) => x !== g)) })()} />
            </div>
            <ol className="space-y-2 p-3">{g.items.map((q, i) => (
              <li key={q.id} className="flex items-start gap-1">
                <span className="w-7 shrink-0 pt-1.5 text-right text-sm text-sub tabular-nums">{++no}.</span>
                <textarea className="input field-sizing-content" rows={1} maxLength={1000} aria-label={`質問${no}`} value={q.text} onChange={(e) => patch(g, { items: g.items.map((x) => (x === q ? { ...x, text: e.target.value } : x)) })} />
                <IconButton icon={ArrowUp} label="質問を上へ" disabled={!i} onClick={() => patch(g, { items: swap(g.items, i, i - 1) })} />
                <IconButton icon={ArrowDown} label="質問を下へ" disabled={i === g.items.length - 1} onClick={() => patch(g, { items: swap(g.items, i, i + 1) })} />
                <IconButton icon={Trash2} label="質問を削除" onClick={() => patch(g, { items: g.items.filter((x) => x !== q) })} />
              </li>
            ))}</ol>
            <div className="px-3 pb-3 pl-11"><Button small icon={Plus} onClick={() => patch(g, { items: [...g.items, question()] })}>質問を追加</Button></div>
          </section>
        ))}
        <Button icon={Plus} onClick={() => { const q = question(); change([...groups, { key: q.id, name: '', items: [q] }]) }}>ステップを追加</Button>
      </div>
    </form>
    {paste !== null && <Modal wide title="文章から質問を作る" onClose={() => setPaste(null)} onSubmit={() => void load(paste)} footer={<><Button onClick={() => setPaste(null)}>キャンセル</Button><Button type="submit" variant="primary" disabled={!paste.trim()}>質問にする</Button></>}>
      <Field label="文章" hint="「A. 見出し」でステップに分かれ、「8. 質問」のような番号付きの行、または1行ずつが質問になります。"><textarea className="input min-h-72" autoFocus value={paste} onChange={(e) => setPaste(e.target.value)} /></Field>
    </Modal>}
    </>
  )
}

export function SurveyPage() {
  const { projectId, surveyId } = useParams()
  const q = useSurveys(projectId!)
  const a = useAnswers(surveyId!)
  if (q.isPending || a.isPending) return <Loading />
  if (q.error ?? a.error) return <LoadError error={q.error ?? a.error} retry={() => { void q.refetch(); void a.refetch() }} />
  const s = q.data!.find((x) => x.id === surveyId)
  return s ? <Detail key={s.id} s={s} answers={a.data!} /> : <Missing projectId={projectId!} />
}

function Detail({ s, answers }: { s: Survey; answers: Answer[] }) {
  const dir = useDirectory()
  const qc = useQueryClient()
  const nav = useNavigate()
  const { confirm } = useFeedback()
  const [run, busy] = useAction()
  const [tab, setTab] = useState<'answer' | 'result'>(s.closed ? 'result' : 'answer')
  const who = people(answers)
  const linked = (useTasks().data ?? []).filter((t) => t.surveys.some((x) => x.survey_id === s.id))
  const mine = answers.filter((x) => x.profile_id === dir.me.id)
  const finished = s.questions.filter((q) => mine.some((x) => x.question_id === q.id && settled(x))).length
  const base = `/projects/${s.project_id}/surveys`
  const refresh = () => qc.invalidateQueries({ queryKey: ['surveys', s.project_id] })
  const remove = async () => {
    if (!(await confirm({ title: 'アンケートを削除しますか？', body: `「${s.title}」と${who.length}人の回答を削除します。代表者がゴミ箱から復元できます。`, ok: '削除', danger: true }))) return
    if (await run(() => rpc('delete_survey', { p_id: s.id }), 'アンケートを削除しました。')) { void nav(base); await refresh() }
  }
  const close = () => run(async () => { await rpc('save_survey', { p_id: s.id, p_version: s.version, p_data: { closed: !s.closed } }); await refresh() }, s.closed ? '回答の受付を再開しました。' : '回答を締め切りました。')
  return (
    <>
      <PageHeader title={s.title} sub={<span className="flex flex-wrap items-center gap-2"><Tag tone={s.closed ? 'gray' : 'green'}>{s.closed ? '締め切り' : '回答受付中'}</Tag>{s.questions.length}問 / 回答 {who.length}人<Link className="link" to={base}>アンケート一覧</Link></span>}>
        <PopOut name={s.title} />
        {(s.created_by === dir.me.id || dir.canManage(s.project_id)) && <Button variant="danger" icon={Trash2} busy={busy} onClick={() => void remove()}>削除</Button>}
        <Button icon={s.closed ? Unlock : Lock} busy={busy} onClick={() => void close()}>{s.closed ? '受付を再開' : '締め切る'}</Button>
        <Link to={`${base}/${s.id}/edit`}><Button icon={Pencil} tabIndex={-1}>編集</Button></Link>
      </PageHeader>
      <div className="max-w-5xl">
        {s.description && <div className="panel mb-4 p-4 break-words whitespace-pre-wrap"><LinkText>{s.description}</LinkText></div>}
        {linked.length > 0 && <div className="mb-4"><Panel title="紐づいているタスク" flush><TaskRows tasks={linked} empty="" /></Panel></div>}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Tabs label="表示の切り替え" value={tab} items={{ answer: '自分の回答', result: '結果' }} onChange={setTab} />
          {tab === 'answer' && <div className="w-64"><Progress done={finished} total={s.questions.length} label="答えた質問" /></div>}
        </div>
        {tab === 'answer' ? <Answers s={s} mine={mine} /> : <Results s={s} answers={answers} who={who} />}
      </div>
    </>
  )
}

/** 「未確認」だけの質問は、まだ答えていないものとして数える */
const settled = (a: Answer) => Boolean((a.mark && a.mark !== 'unchecked') || a.note.trim())

function Answers({ s, mine }: { s: Survey; mine: Answer[] }) {
  const steps = sections(s.questions)
  const [at, setAt] = useState(0)
  const now = Math.min(at, steps.length - 1)
  const top = useRef<HTMLDivElement>(null)
  const go = (i: number) => { setAt(i); requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' })) }
  const answered = (q: Question) => mine.some((x) => x.question_id === q.id && settled(x))
  return (
    <div ref={top} className="scroll-mt-4">
      {s.closed ? <div className="mb-4"><Notice>回答を締め切っています。</Notice></div> : <p className="mb-3 text-xs text-sub">回答は入力するたびに自動で保存します。左のチェックは自分の確認用で、結果には入りません。</p>}
      {steps.length > 1 && (
        <ol aria-label="ステップ" className="mb-4 grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">{steps.map((g, i) => {
          const done = g.items.filter(({ q }) => answered(q)).length
          return (
            <li key={g.items[0].q.id}><button type="button" aria-current={i === now ? 'step' : undefined} onClick={() => setAt(i)}
              className={cx('h-full w-full rounded-md border px-3 py-2 text-left', i === now ? 'border-accent-ink bg-accent-soft' : 'border-line bg-surface hover:bg-muted')}>
              <span className="flex items-center justify-between gap-2 text-xs text-sub tabular-nums">ステップ{i + 1}<span className="flex items-center gap-1">{done === g.items.length && <Check size={13} className="text-ok" />}{done} / {g.items.length}</span></span>
              <span className={cx('line-clamp-2 text-sm', i === now && 'font-bold')}>{g.name || '見出しなし'}</span>
            </button></li>
          )
        })}</ol>
      )}
      {/* 入力中の回答が消えないように、ほかのステップも隠したまま残す */}
      {steps.map((g, i) => (
        <div key={g.items[0].q.id} hidden={i !== now}><Panel title={g.name || undefined} flush>
          <ul className="divide-y divide-line">{g.items.map(({ q, no }) => <AnswerRow key={q.id} survey={s} q={q} no={no} saved={mine.find((x) => x.question_id === q.id)} />)}</ul>
        </Panel></div>
      ))}
      {steps.length > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <Button disabled={!now} onClick={() => go(now - 1)}>前のステップ</Button>
          <span className="text-sm text-sub tabular-nums">{now + 1} / {steps.length}</span>
          <Button variant="primary" disabled={now === steps.length - 1} onClick={() => go(now + 1)}>次のステップ</Button>
        </div>
      )}
    </div>
  )
}

const MARK_TONE: Record<Mark, string> = { ok: 'tone-green', partial: 'tone-amber', ng: 'tone-red', unchecked: 'tone-gray' }
function AnswerRow({ survey, q, no, saved }: { survey: Survey; q: Question; no: number; saved?: Answer }) {
  const { me } = useDirectory()
  const qc = useQueryClient()
  const { fail } = useFeedback()
  const [checked, setChecked] = useState(saved?.checked ?? false)
  const [mark, setMark] = useState<Mark | ''>(saved?.mark ?? '')
  const [note, setNote] = useState(saved?.note ?? '')
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'failed'>('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const waiting = useRef<{ p_checked?: boolean; p_mark?: Mark | ''; p_note?: string }>({})
  const chain = useRef(Promise.resolve())
  const flush = () => {
    clearTimeout(timer.current)
    const patch = waiting.current
    if (!Object.keys(patch).length) return
    waiting.current = {}
    setState('saving')
    // 同じ質問への保存は、順番が入れ替わらないように1つずつ送る
    chain.current = chain.current.then(async () => {
      try {
        await rpc('answer_survey', { p_survey: survey.id, p_question: q.id, ...patch })
        qc.setQueryData<Answer[]>(['answers', survey.id], (list = []) => {
          const old = list.find((x) => x.question_id === q.id && x.profile_id === me.id)
          const next = { question_id: q.id, profile_id: me.id, checked: patch.p_checked ?? old?.checked ?? false, mark: patch.p_mark ?? old?.mark ?? '', note: patch.p_note ?? old?.note ?? '', updated_at: new Date().toISOString() }
          return old ? list.map((x) => (x === old ? next : x)) : [...list, next]
        })
        setState('saved')
      } catch (e) {
        waiting.current = { ...patch, ...waiting.current }
        setState('failed')
        fail(e)
      }
    })
  }
  const latest = useRef(flush)
  latest.current = flush
  // 画面を移るときに、保存待ちの入力を送る
  useEffect(() => () => latest.current(), [])
  useEffect(() => {
    if (state !== 'failed') return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [state])
  const id = `q-${q.id}`
  return (
    <li className={cx('px-4 py-3', checked && 'bg-accent-soft')}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" title="自分の確認用（結果には入りません）" className="mt-0.5 size-5 shrink-0 accent-(--accent)" disabled={survey.closed} checked={checked} onChange={(e) => { setChecked(e.target.checked); waiting.current.p_checked = e.target.checked; flush() }} />
        <span id={id} className="min-w-0 flex-1 break-words whitespace-pre-wrap"><span className="mr-1.5 text-sub tabular-nums">{no}.</span>{q.text}</span>
      </label>
      <div className="mt-2 flex flex-wrap items-start gap-x-3 gap-y-2 pl-8">
        <div role="group" aria-label={`質問${no}の印`} className="flex shrink-0 gap-1">{MARKS.map((m) => (
          <button key={m.id} type="button" aria-label={m.name} title={m.name} aria-pressed={mark === m.id} disabled={survey.closed}
            onClick={() => { const next = mark === m.id ? '' : m.id; setMark(next); waiting.current.p_mark = next; flush() }}
            className={cx('tone size-9 rounded-md border text-lg leading-none font-bold disabled:opacity-60', mark === m.id ? `${MARK_TONE[m.id]} border-2! text-(--tone)` : 'border-line! bg-surface! text-sub hover:bg-hover!')}>{m.sign}</button>
        ))}</div>
        <div className="flex min-w-44 flex-1 items-start gap-2">
        <textarea aria-label={`質問${no}の回答`} aria-describedby={id} placeholder="入力" rows={1} className="input field-sizing-content" maxLength={5000} disabled={survey.closed} value={note}
          onChange={(e) => { setNote(e.target.value); waiting.current.p_note = e.target.value; clearTimeout(timer.current); timer.current = setTimeout(() => latest.current(), 800) }} onBlur={flush} />
        <span aria-live="polite" className="w-20 shrink-0 pt-2 text-xs whitespace-nowrap text-sub">{state === 'saving' ? '保存中' : state === 'saved' ? <span className="flex items-center gap-1"><Check size={13} className="text-ok" />保存済み</span> : state === 'failed' && <button type="button" className="text-danger underline" onClick={flush}>再送する</button>}</span>
        </div>
      </div>
    </li>
  )
}

function Results({ s, answers, who }: { s: Survey; answers: Answer[]; who: string[] }) {
  const { person } = useDirectory()
  const [run, busy] = useAction()
  const [only, setOnly] = useState('')
  const list = results(s, answers, person, only || undefined)
  const label = only ? person(only) : `全員（${who.length}人）`
  const text = () => resultText(s, list, label, fmtDateTime(new Date().toISOString()))
  const name = `${s.title.replace(/[\\/:*?"<>|]/g, '_')}_結果`
  // 回答は1人ずつの列にして、Excelで比べられるようにする
  const csv = () => {
    const ids = only ? [only] : who
    const get = (q: string, p: string) => answers.find((a) => a.question_id === q && a.profile_id === p)
    return toCsv([['番号', 'ステップ', '質問', ...MARKS.map((m) => `${m.sign} ${m.name}`), ...ids.flatMap((p) => [`${person(p)} 印`, `${person(p)} 入力`])],
      ...list.map((r) => [r.no, r.q.section, r.q.text, ...MARKS.map((m) => r.marks[m.id].length), ...ids.flatMap((p) => [signOf(get(r.q.id, p)?.mark ?? ''), get(r.q.id, p)?.note ?? ''])])])
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select className="w-auto!" label="回答した人" empty="全員の結果" value={only} options={who.map((id) => ({ id, name: person(id) }))} onChange={setOnly} />
        <Button icon={Copy} busy={busy} onClick={() => void run(() => copyText(text()), '結果をコピーしました。')}>結果をコピー</Button>
        <Button icon={FileDown} onClick={() => download(`${name}.txt`, text(), 'text/plain;charset=utf-8')}>テキストで保存</Button>
        <Button icon={FileDown} onClick={() => download(`${name}.csv`, csv(), 'text/csv')}>CSVで保存</Button>
      </div>
      {!who.length ? <div className="panel"><Empty>回答はまだありません。</Empty></div> : <div className="space-y-5">{sections(s.questions).map((g) => (
        <Panel key={g.items[0].q.id} title={g.name || undefined} flush>
          <ul className="divide-y divide-line">{g.items.map(({ no }) => {
            const r = list[no - 1]
            return (
              <li key={r.q.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"><p className="min-w-52 flex-1 break-words whitespace-pre-wrap"><span className="mr-1.5 text-sub tabular-nums">{no}.</span>{r.q.text}</p>
                  <span className="flex gap-1">{MARKS.filter((m) => !only || r.marks[m.id].length).map((m) => (
                    <span key={m.id} title={r.marks[m.id].join('、') || undefined} className={cx('tone inline-flex h-6 items-center gap-1 rounded-sm border px-1.5 text-xs tabular-nums', r.marks[m.id].length ? `${MARK_TONE[m.id]} text-(--tone)` : 'border-line! bg-surface! text-sub/60')}><span className="text-sm font-bold"><span aria-hidden="true">{m.sign}</span><span className="sr-only">{m.name}</span></span>{!only && `${r.marks[m.id].length}人`}</span>
                  ))}</span></div>
                {!only && MARKS.some((m) => r.marks[m.id].length) && <p className="mt-1 text-xs text-sub">{MARKS.filter((m) => r.marks[m.id].length).map((m) => `${m.sign} ${r.marks[m.id].join('、')}`).join(' / ')}</p>}
                {r.notes.length > 0 && <dl className="mt-2 space-y-1.5 rounded-md bg-muted px-3 py-2">{r.notes.map((n) => <div key={n.name} className="grid gap-x-3 md:grid-cols-[8rem_1fr]"><dt className="truncate text-xs leading-6 text-sub">{n.name}</dt><dd className="min-w-0 break-words whitespace-pre-wrap"><LinkText>{n.note}</LinkText></dd></div>)}</dl>}
              </li>
            )
          })}</ul>
        </Panel>
      ))}</div>}
    </>
  )
}
