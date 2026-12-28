// 添付ファイルや外部のページを、別の窓いっぱいに表示する
import { lazy, Suspense, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { loadFile, type FileBucket } from '../components/files'
import { Viewer } from '../components/pane'
import { PinToggle, useWindowTitle } from '../components/popout'
import { Empty, Loading } from '../components/ui'

const FileView = lazy(() => import('../components/viewer'))

export function View() {
  const [q] = useSearchParams()
  const url = q.get('url') ?? ''
  const bucket = q.get('bucket')
  const path = q.get('path') ?? ''
  const name = q.get('name') ?? ''
  const file = useMemo(() => (bucket === 'spec-files' || bucket === 'proposal-files' ? { name, load: () => loadFile(bucket as FileBucket, { path, name }) } : null), [bucket, path, name])
  const web = /^https?:\/\//.test(url) && URL.canParse(url)
  useWindowTitle(file ? name : web ? new URL(url).hostname : undefined)
  if (!file && !web) return <div className="panel"><Empty>表示するファイルが見つかりません。</Empty></div>
  return (
    <div className="flex h-dvh flex-col bg-surface">
      {file ? <Suspense fallback={<Loading />}><FileView file={file}><PinToggle /></FileView></Suspense> : <Viewer url={url} at={0}><PinToggle /></Viewer>}
    </div>
  )
}
