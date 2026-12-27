import { Link } from 'react-router'
import { useActivity, type ActivityFilter } from '../lib/data'
import { fmtAgo, fmtDateTime } from '../lib/date'
import { actionLabel, dataLabel, dataValue, ENTITY } from '../lib/labels'
import type { Activity } from '../lib/types'
import { Button, Empty, LoadError, Loading } from './ui'

const linkOf = (a: Activity) => {
  if (!a.entity_id || a.action === 'purged' || a.action === 'deleted') return null
  return { task: `/tasks/${a.entity_id}`, proposal: `/proposals/${a.entity_id}`, project: `/projects/${a.entity_id}`, member: `/members/${a.entity_id}`, event: null, spec: `/projects/${a.project_id}/specs/${a.entity_id}`, field: null, note: `/projects/${a.project_id}/notes`, board: `/projects/${a.project_id}/board`, survey: `/projects/${a.project_id}/surveys/${a.entity_id}`, system: null }[a.entity_type]
}
function Changes({ a }: { a: Activity }) {
  if (['created', 'deleted'].includes(a.action) && a.entity_type !== 'member') return null
  const keys = [...new Set([...Object.keys(a.before_data ?? {}), ...Object.keys(a.after_data ?? {})])]
  if (!keys.length || a.action === 'created') return null
  return (
    <dl className="mt-1.5 space-y-1 text-xs">
      {keys.map((k) => (
        <div key={k} className="grid gap-x-3 sm:grid-cols-[8rem_1fr]">
          <dt className="text-sub">{dataLabel(k)}</dt>
          <dd className="min-w-0 break-words whitespace-pre-wrap">
            {a.before_data && k in a.before_data && <><span className="sr-only">変更前: </span><span className="text-sub">{dataValue(k, a.before_data[k])}</span><span className="mx-1.5 text-sub" aria-hidden>→</span></>}
            <span className="sr-only">変更後: </span>{dataValue(k, a.after_data?.[k])}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function ActivityList({ filter, size, compact }: { filter: ActivityFilter; size?: number; compact?: boolean }) {
  const q = useActivity(filter, size)
  if (q.isPending) return <Loading />
  if (q.error) return <div className="p-4"><LoadError error={q.error} retry={() => void q.refetch()} /></div>
  const rows = q.data.pages.flat()
  if (!rows.length) return <Empty>活動履歴はまだありません。</Empty>
  return (
    <>
      <ol className="divide-y divide-line">
        {rows.map((a) => {
          const to = linkOf(a)
          return (
            <li key={a.id} className="px-4 py-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="min-w-0 break-words">
                  <span className="font-medium">{a.actor_name}</span>が{ENTITY[a.entity_type]}
                  {to ? <Link to={to} className="link">「{a.entity_label}」</Link> : <>「{a.entity_label}」</>}を{actionLabel(a.entity_type, a.action)}
                </p>
                <time dateTime={a.created_at} title={fmtDateTime(a.created_at)} className="text-xs text-sub tabular-nums">{compact ? fmtAgo(a.created_at) : fmtDateTime(a.created_at)}</time>
              </div>
              {!compact && a.project_name && !filter.project && <div className="text-xs text-sub">{a.project_name}</div>}
              {!compact && <Changes a={a} />}
            </li>
          )
        })}
      </ol>
      {!compact && q.hasNextPage && <div className="border-t border-line p-3 text-center"><Button small busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>さらに表示</Button></div>}
    </>
  )
}
