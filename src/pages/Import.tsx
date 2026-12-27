import { useQueryClient } from '@tanstack/react-query'
import { FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useDirectory } from '../auth'
import { removeFiles, uploadFiles } from '../components/files'
import { Button, cx, Empty, Field, Notice, PageHeader, Panel, Select, useAction } from '../components/ui'
import { useUnsaved } from '../components/unsaved'
import { useProposals, useSpecs } from '../lib/data'
import { bodyOf, looksLikeProposal, readDocs, toProposal, type Doc } from '../lib/docx'
import { AppError, rpc, supabase, toAppError } from '../lib/supabase'
import type { SpecFile } from '../lib/types'

type Kind = 'proposal' | 'spec' | 'skip'
interface Item { tab: number; kind: Kind; title: string; done?: boolean }
interface Row { doc: Doc; project: string; items: Item[] }
const NEW = 'new'

/** Word の企画書をまとめて登録する。1つのファイルに複数のタブがあれば、企画書と仕様書に分ける。 */
export function DocImport() {
  const { projects, me } = useDirectory()
  const [params] = useSearchParams()
  const proposals = useProposals().data ?? []
  const specs = useSpecs().data ?? []
  const qc = useQueryClient()
  const nav = useNavigate()
  const [run, busy] = useAction()
  const picker = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<Row[]>([])
  const leaving = useUnsaved(rows.some((r) => r.items.some((i) => !i.done && i.kind !== 'skip')))

  const pick = (files: File[]) => run(async () => {
    const docs = await readDocs(files)
    const { data, error } = await supabase.from('specs').select('title,body,project_id').is('deleted_at', null)
    if (error) throw toAppError(error)
    // 名前を変えて登録済みの仕様書も、本文が同じなら同じものとして扱う
    const registered = (body: string) => data.find((s) => body && s.body === body)
    setRows(docs.map((doc) => {
      const items = doc.tabs.map((t, tab): Item => looksLikeProposal(t)
        ? { tab, kind: 'proposal', title: toProposal(t, doc.name).title }
        : { tab, kind: 'spec', title: registered(bodyOf(t))?.title ?? `${doc.name} ${doc.tabs.length > 1 ? `タブ${tab + 1}` : ''}`.trim() })
      const title = items.find((i) => i.kind === 'proposal')?.title
      const home = doc.tabs.map((t) => registered(bodyOf(t))?.project_id).find(Boolean)
      const same = projects.find((p) => p.id === home) ?? projects.find((p) => [doc.name, title].includes(p.name))
      return { doc, project: params.get('project') ?? same?.id ?? (items.some((i) => i.kind === 'spec') && me.admin ? NEW : ''), items }
    }))
  })
  const patch = (r: Row, v: Partial<Row>) => setRows((list) => list.map((x) => (x === r ? { ...x, ...v } : x)))
  const patchItem = (r: Row, tab: number, v: Partial<Item>) => patch(r, { items: r.items.map((i) => (i.tab === tab ? { ...i, ...v } : i)) })
  // 同じ名前のものがあれば、増やさずに内容を入れ替える
  const existing = (i: Item, project: string) => i.kind === 'proposal'
    ? proposals.find((p) => p.title === i.title.trim() && (p.project_id ?? '') === (project === NEW ? '' : project) && (me.admin || (p.created_by === me.id && ['draft', 'revision_requested'].includes(p.status))))
    : specs.find((s) => s.title === i.title.trim() && s.project_id === project)
  const missing = rows.some((r) => !r.project && r.items.some((i) => i.kind === 'spec'))

  const save = () => run(async () => {
    for (const r of rows) {
      const items = r.items.filter((i) => i.kind !== 'skip' && !i.done)
      if (!items.length) continue
      const main = items.find((i) => i.kind === 'proposal')
      if (r.project === NEW) {
        const name = (main ?? items[0]).title.trim().slice(0, 100)
        // 途中で失敗してやり直したときに、同じプロジェクトを2つ作らない
        r.project = (await rpc<{ id: string }>('save_project', { p_id: null, p_version: null, p_data: { name, members: [{ id: me.id, role: 'lead' }] } })).id
      }
      for (const i of items) {
        const tab = r.doc.tabs[i.tab]
        const proposal = i.kind === 'proposal'
        const bucket = proposal ? 'proposal-files' : 'spec-files'
        // 元の Word は、企画書(なければ最初の仕様書)に添付する
        const files = [...(i === (main ?? items[0]) ? [r.doc.file] : []), ...tab.images].slice(0, 10)
        const found = existing(i, r.project)
        let old: SpecFile[] = []
        let version: number | null = null
        if (found) {
          const { data, error } = await supabase.from(proposal ? 'proposals' : 'specs').select('version,files').eq('id', found.id).single()
          if (error) throw toAppError(error)
          old = data.files as SpecFile[]
          version = data.version
        }
        const kept = old.filter((f) => !files.some((n) => n.name === f.name))
        if (kept.length + files.length > 10) throw new AppError(`「${i.title}」の添付が10個を超えます。先に、いまの添付を減らしてください。`, 422)
        const uploaded = await uploadFiles(bucket, proposal ? me.id : r.project, files)
        const data = { title: i.title.trim(), project_id: r.project || null, files: [...kept, ...uploaded], ...(proposal ? { content: toProposal(tab, r.doc.name).content } : { body: bodyOf(tab) }) }
        try { await rpc(proposal ? 'save_proposal' : 'save_spec', { p_id: found?.id ?? null, p_version: version, p_data: data }) }
        catch (e) { await removeFiles(bucket, uploaded); throw e }
        await removeFiles(bucket, old.filter((f) => !kept.includes(f)))
        i.done = true
        setRows((list) => [...list])
      }
    }
    leaving.current = true
  }, '取り込みました。').then(async (ok) => {
    await qc.invalidateQueries()
    if (ok) void nav('/proposals', { replace: true })
  })

  const count = rows.flatMap((r) => r.items).filter((i) => i.kind !== 'skip' && !i.done).length
  return (
    <>
      <PageHeader title="Wordから取り込む" sub={<Link className="link" to="/proposals">企画書一覧</Link>}>
        {rows.length > 0 && <Button variant="primary" busy={busy} disabled={!count || missing} onClick={() => void save()}>{count}件を取り込む</Button>}
      </PageHeader>
      <div className="max-w-5xl space-y-5">
        <Panel>
          <input ref={picker} type="file" multiple hidden accept=".docx,.zip" aria-label="Wordファイル" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void pick(l) }} />
          <div className="flex flex-wrap items-center gap-4"><Button icon={FileUp} variant={rows.length ? 'secondary' : 'primary'} busy={busy} onClick={() => picker.current?.click()}>{rows.length ? '選び直す' : 'ファイルを選ぶ'}</Button>
            <p className="min-w-60 flex-1 text-sm text-sub">Word（.docx）か、Wordをまとめたzipを選びます。Googleドキュメントのタブは1つずつに分け、番号付きの見出しがあるタブを企画書、それ以外を仕様書として登録します。画像と元のファイルも添付します。</p></div>
        </Panel>
        {missing && <Notice>仕様書にはプロジェクトが必要です。取り込み先のプロジェクトを選んでください。</Notice>}
        {!rows.length ? null : rows.map((r) => (
          <Panel key={r.doc.name} title={r.doc.file.name} flush>
            <div className="border-b border-line p-4"><Field label="取り込み先のプロジェクト"><Select className="md:w-96!" label={`${r.doc.name}の取り込み先`} empty="新規企画（プロジェクトなし）" value={r.project} options={[...(me.admin ? [{ id: NEW, name: '新しいプロジェクトを作る' }] : []), ...projects]} onChange={(project) => patch(r, { project })} /></Field></div>
            {!r.items.length ? <Empty>読み取れる文章がありませんでした。</Empty> : <ul className="divide-y divide-line">{r.items.map((i) => {
              const tab = r.doc.tabs[i.tab]
              return (
                <li key={i.tab} className={cx('grid gap-3 p-4 md:grid-cols-[9rem_1fr]', i.done && 'opacity-60')}>
                  <Field label={`タブ${i.tab + 1}`}><Select label={`${r.doc.name} タブ${i.tab + 1}の種類`} value={i.kind} disabled={i.done} options={{ proposal: '企画書', spec: '仕様書', skip: '取り込まない' }} onChange={(kind) => patchItem(r, i.tab, { kind })} /></Field>
                  <Field label="名前"><input className="input" maxLength={200} disabled={i.done || i.kind === 'skip'} value={i.title} onChange={(e) => patchItem(r, i.tab, { title: e.target.value })} /></Field>
                  <p className="text-xs text-sub md:col-span-2">
                    {i.done ? '取り込みました。' : i.kind !== 'skip' && existing(i, r.project) ? <span className="font-medium text-warn">同じ名前の{i.kind === 'proposal' ? '企画書' : '仕様書'}があるため、内容を入れ替えます。変更前の内容は変更履歴に残ります。</span> : null}
                    <span className="line-clamp-2">{tab.images.length > 0 && `画像${tab.images.length}枚 / `}{tab.lines.filter(Boolean).slice(0, 8).join(' ')}</span>
                  </p>
                </li>
              )
            })}</ul>}
          </Panel>
        ))}
      </div>
    </>
  )
}
