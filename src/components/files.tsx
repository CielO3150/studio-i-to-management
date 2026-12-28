// 仕様書と企画書の添付ファイル
import { Download, Eye, Paperclip, X } from 'lucide-react'
import { useRef } from 'react'
import { useImageUrl } from '../lib/data'
import { download, fmtSize } from '../lib/files'
import { AppError, supabase } from '../lib/supabase'
import type { SpecFile } from '../lib/types'
import { openFile } from './pane'
import { Button, Empty, IconButton, Panel, useAction, useFeedback } from './ui'

export type FileBucket = 'spec-files' | 'proposal-files'
const MAX_FILES = 10
const MAX_SIZE = 20 * 1048576

/** 保存先に登録する。途中で失敗したら、登録済みの分を取り消す。 */
export async function uploadFiles(bucket: FileBucket, folder: string, list: File[]): Promise<SpecFile[]> {
  const done: SpecFile[] = []
  for (const f of list) {
    const ext = /\.([A-Za-z0-9]{1,8})$/.exec(f.name)?.[1].toLowerCase() ?? 'bin'
    const path = `${folder}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from(bucket).upload(path, f, { contentType: f.type || 'application/octet-stream' })
    if (error) {
      await removeFiles(bucket, done)
      throw new AppError(`「${f.name}」を保存できませんでした。通信を確認して、もう一度お試しください。`)
    }
    done.push({ path, name: f.name, size: f.size })
  }
  return done
}
export async function removeFiles(bucket: FileBucket, list: SpecFile[]) {
  if (list.length) await supabase.storage.from(bucket).remove(list.map((f) => f.path))
}

export async function loadFile(bucket: FileBucket, f: Pick<SpecFile, 'path' | 'name'>) {
  const { data, error } = await supabase.storage.from(bucket).download(f.path)
  if (error) throw new AppError(`「${f.name}」を読み込めませんでした。通信を確認して、もう一度お試しください。`)
  return data
}

export function FilePicker({ bucket, kept, added, onChange }: { bucket: FileBucket; kept: SpecFile[]; added: File[]; onChange: (kept: SpecFile[], added: File[]) => void }) {
  const { fail } = useFeedback()
  const picker = useRef<HTMLInputElement>(null)
  const pick = (list: File[]) => {
    const big = list.find((f) => f.size > MAX_SIZE)
    if (big) return fail(new AppError(`「${big.name}」は20 MBを超えているため添付できません。`, 422))
    if (kept.length + added.length + list.length > MAX_FILES) return fail(new AppError(`添付は${MAX_FILES}個までです。`, 422))
    onChange(kept, [...added, ...list])
  }
  const row = (key: string, name: string, size: number, get: () => Promise<Blob>, drop: () => void) => (
    <li key={key} className="flex items-center gap-2 py-1 pr-1 pl-3"><Paperclip size={15} className="shrink-0 text-sub" /><button type="button" className="link min-w-0 flex-1 text-left break-all" title="中身を見る" onClick={() => openFile({ name, load: get })}>{name}</button><span className="shrink-0 text-xs text-sub tabular-nums">{fmtSize(size)}</span>
      <IconButton icon={X} label={`${name}を外す`} onClick={drop} /></li>
  )
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-sub">添付ファイル</div>
      {kept.length + added.length > 0 && <ul className="mb-2 divide-y divide-line rounded-md border border-line">
        {kept.map((f) => row(f.path, f.name, f.size, () => loadFile(bucket, f), () => onChange(kept.filter((x) => x !== f), added)))}
        {added.map((f, i) => row(`new-${i}-${f.name}`, f.name, f.size, async () => f, () => onChange(kept, added.filter((x) => x !== f))))}
      </ul>}
      <input ref={picker} type="file" multiple hidden aria-label="添付ファイル" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) pick(list) }} />
      <Button icon={Paperclip} onClick={() => picker.current?.click()}>ファイルを追加</Button>
      <p className="mt-1.5 text-xs text-sub">PDF、Word、Excel、画像など。1つ20 MB、10個まで。</p>
    </div>
  )
}

const isImage = (f: SpecFile) => /\.(png|jpe?g|gif|webp)$/i.test(f.name)
function Preview({ bucket, file, onClick }: { bucket: FileBucket; file: SpecFile; onClick: () => void }) {
  const url = useImageUrl(file.path, bucket)
  return url ? <img src={url} alt={file.name} loading="lazy" onClick={onClick} className="max-h-72 w-full cursor-zoom-in border-b border-line bg-muted object-contain" /> : null
}
export function FilePanel({ bucket, files }: { bucket: FileBucket; files: SpecFile[] }) {
  const [run, busy] = useAction()
  const open = (f: SpecFile) => openFile({ name: f.name, load: () => loadFile(bucket, f), link: `/view?${new URLSearchParams({ bucket, path: f.path, name: f.name })}` })
  return (
    <Panel title="添付ファイル" flush>
      {!files.length ? <Empty>添付ファイルはありません。</Empty> : <ul className="divide-y divide-line">{files.map((f) => (
        <li key={f.path}>{isImage(f) && <Preview bucket={bucket} file={f} onClick={() => open(f)} />}
          <div className="flex items-center pr-2 hover:bg-muted"><button type="button" title="中身を見る" className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 pl-4 text-left" onClick={() => open(f)}>
            <Eye size={16} className="shrink-0 text-sub" /><span className="min-w-0 flex-1 break-all">{f.name}</span><span className="shrink-0 text-xs text-sub tabular-nums">{fmtSize(f.size)}</span></button>
            <IconButton icon={Download} label={`${f.name}をダウンロード`} disabled={busy} onClick={() => void run(async () => download(f.name, await loadFile(bucket, f)))} /></div></li>
      ))}</ul>}
    </Panel>
  )
}
