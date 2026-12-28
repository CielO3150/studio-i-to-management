// 画面で使うデータの取得と、変更の合図を受けた差分更新。
import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { supabase, toAppError, rpc } from './supabase'
import type { Activity, Answer, BoardItem, CalendarEvent, FieldRow, Note, Notification, Profile, Project, Proposal, ProposalDetail, Role, Spec, SpecDetail, Survey, Task } from './types'

type Res<T> = { data: T | null; error: { code?: string; message?: string } | null }
async function must<T>(q: PromiseLike<Res<T>>): Promise<T> {
  const { data, error } = await q
  if (error) throw toAppError(error)
  return data as T
}
// API は1回に最大1000件しか返さないため、最後まで読み進める
async function all<T>(page: (from: number, to: number) => PromiseLike<Res<unknown>>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const part = (await must(page(from, from + 999))) as T[]
    rows.push(...part)
    if (part.length < 1000) return rows
  }
}

const TASK_COLUMNS =
  'id,project_id,field_id,title,status,priority,start_date,due_date,completed_at,version,created_by,created_at,updated_at,' +
  'assignees:task_assignees(profile_id),deps:task_dependencies!task_dependencies_task_id_project_id_fkey(depends_on_id),surveys:task_surveys(survey_id)'
const EVENT_COLUMNS =
  'id,project_id,field_id,type,title,description,all_day,starts_at,ends_at,version,created_by,event_attendees(profile_id)'
const SPEC_COLUMNS = 'id,project_id,title,files,version,created_by,updated_by,created_at,updated_at'
const PROPOSAL_COLUMNS = 'id,project_id,title,status,files,version,created_by,created_at,updated_at'
const PROJECT_COLUMNS =
  'id,name,summary,genre,platforms,image_path,status,start_date,release_date,version,created_at,updated_at,project_members(profile_id,role)'

const taskRows = () => supabase.from('tasks').select(TASK_COLUMNS).is('deleted_at', null)
const eventRows = () => supabase.from('events').select(EVENT_COLUMNS).is('deleted_at', null)
const specRows = () => supabase.from('specs').select(SPEC_COLUMNS).is('deleted_at', null)
const proposalRows = () => supabase.from('proposals').select(PROPOSAL_COLUMNS).is('deleted_at', null)

export const PROFILE_COLUMNS = 'id,name,title,role,status,avatar_path,version,created_at,member_fields(field_id)'
const NO_FIELDS: FieldRow[] = []
/** 担当分野。代表者が設定画面で追加・変更できる。 */
export function useFields() {
  const q = useQuery({ queryKey: ['fields'], queryFn: () => must<FieldRow[]>(supabase.from('fields').select('id,name,icon').order('sort_order').order('id')) })
  const fields = q.data ?? NO_FIELDS
  return { fields, loaded: q.isSuccess, fieldName: (id: string | null) => fields.find((f) => f.id === id)?.name ?? '' }
}
export const useProfiles = () =>
  useQuery({
    queryKey: ['profiles'],
    queryFn: () => all<Profile>((a, b) =>
      supabase.from('profiles').select(PROFILE_COLUMNS).order('created_at').order('id').range(a, b)),
  })
export const useProjects = () =>
  useQuery({
    queryKey: ['projects'],
    queryFn: () => all<Project>((a, b) => supabase.from('projects').select(PROJECT_COLUMNS).is('deleted_at', null).order('created_at').order('id').range(a, b)),
  })
export const useTasks = () =>
  useQuery({ queryKey: ['tasks'], queryFn: () => all<Task>((a, b) => taskRows().order('created_at').order('id').range(a, b)) })
export const useEvents = () =>
  useQuery({ queryKey: ['events'], queryFn: () => all<CalendarEvent>((a, b) => eventRows().order('starts_at').order('id').range(a, b)) })
export const useProposals = () =>
  useQuery({
    queryKey: ['proposals'],
    queryFn: () => all<Proposal>((a, b) => proposalRows().order('created_at').order('id').range(a, b)),
  })
export const useTaskDescription = (id: string) =>
  useQuery({
    queryKey: ['task-description', id],
    queryFn: async () => (await must<{ description: string } | null>(supabase.from('tasks').select('description').eq('id', id).maybeSingle()))?.description ?? '',
  })
export const useProposal = (id: string) =>
  useQuery({
    queryKey: ['proposal', id],
    enabled: Boolean(id),
    queryFn: () => must<ProposalDetail | null>(
      supabase.from('proposals')
        .select(`${PROPOSAL_COLUMNS},content,proposal_versions(id,version_no,title,content,edited_by,created_at),proposal_reviews(id,reviewer_id,action,comment,created_at)`)
        .eq('id', id).is('deleted_at', null)
        .order('version_no', { referencedTable: 'proposal_versions', ascending: false })
        .order('created_at', { referencedTable: 'proposal_reviews', ascending: false })
        .maybeSingle() as unknown as PromiseLike<Res<ProposalDetail | null>>),
  })
export const useSpecs = () =>
  useQuery({ queryKey: ['specs'], queryFn: () => all<Spec>((a, b) => specRows().order('created_at').order('id').range(a, b)) })
export const useSpec = (id: string) =>
  useQuery({
    queryKey: ['spec', id], enabled: Boolean(id),
    queryFn: () => must<SpecDetail | null>(
      supabase.from('specs').select(`${SPEC_COLUMNS},body,spec_versions(id,version_no,title,body,edited_by,created_at)`)
        .eq('id', id).is('deleted_at', null).order('version_no', { referencedTable: 'spec_versions', ascending: false })
        .maybeSingle() as unknown as PromiseLike<Res<SpecDetail | null>>),
  })
export const useNotes = (project: string) =>
  useQuery({
    queryKey: ['notes', project],
    queryFn: () => all<Note>((a, b) => supabase.from('project_notes').select('id,project_id,body,version,created_by,updated_by,created_at,updated_at')
      .eq('project_id', project).is('deleted_at', null).order('created_at', { ascending: false }).order('id').range(a, b)),
  })
export const useBoard = (project: string) =>
  useQuery({
    queryKey: ['board', project],
    queryFn: () => all<BoardItem>((a, b) => supabase.from('board_items').select('id,kind,x,y,w,h,body,color,ref_id,from_id,to_id').eq('project_id', project).order('id').range(a, b)),
  })
export const useSurveys = (project: string) =>
  useQuery({
    queryKey: ['surveys', project], enabled: Boolean(project),
    queryFn: () => all<Survey>((a, b) => supabase.from('surveys').select('id,project_id,title,description,questions,closed,version,created_by,updated_by,created_at,updated_at')
      .eq('project_id', project).is('deleted_at', null).order('created_at', { ascending: false }).order('id').range(a, b)),
  })
export const useAnswers = (survey: string) =>
  useQuery({
    queryKey: ['answers', survey],
    queryFn: () => all<Answer>((a, b) => supabase.from('survey_answers').select('question_id,profile_id,checked,mark,note,updated_at')
      .eq('survey_id', survey).order('profile_id').order('question_id').range(a, b)),
  })
export const useNotifications = () =>
  useQuery({
    queryKey: ['notifications'],
    queryFn: () => must<Notification[]>(
      supabase.from('notifications').select('id,type,title,body,task_id,event_id,project_id,read_at,created_at')
        .order('created_at', { ascending: false }).limit(200)),
  })
export const useLoginIds = (enabled: boolean) =>
  useQuery({
    queryKey: ['login-ids'], enabled,
    queryFn: async () => {
      const rows = await must<{ profile_id: string; login_id: string }[]>(supabase.from('member_accounts').select('profile_id,login_id'))
      return new Map(rows.map((r) => [r.profile_id, r.login_id]))
    },
  })

export interface ActivityFilter { project?: string; actor?: string; entity?: string; type?: string }
const PAGE = 50
export const useActivity = (f: ActivityFilter, size = PAGE) =>
  useInfiniteQuery({
    queryKey: ['activity', f, size],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => {
      let q = supabase.from('activity_logs').select('*').order('id', { ascending: false }).limit(size)
      if (pageParam) q = q.lt('id', pageParam)
      if (f.project) q = q.eq('project_id', f.project)
      if (f.actor) q = q.eq('actor_id', f.actor)
      if (f.entity) q = q.eq('entity_id', f.entity)
      if (f.type) q = q.eq('entity_type', f.type)
      return must<Activity[]>(q)
    },
    getNextPageParam: (last) => (last.length === size ? last[last.length - 1].id : undefined),
  })

export function useImageUrl(path: string | null, bucket: 'project-images' | 'avatars' | 'spec-files' | 'proposal-files' = 'project-images') {
  return useQuery({
    queryKey: ['image', bucket, path], enabled: Boolean(path), staleTime: 50 * 60e3, gcTime: 50 * 60e3,
    queryFn: async () => (await must(supabase.storage.from(bucket).createSignedUrl(path!, 3600))).signedUrl,
  }).data
}

// 1件だけ取り直して一覧に反映する。通信量を抑えるため、一覧全体は読み直さない。
async function patchRow<T extends { id: string }>(qc: QueryClient, key: string, id: string, fetch: () => PromiseLike<Res<unknown>>) {
  if (!qc.getQueryData([key])) return
  const row = (await must(fetch())) as T | null
  qc.setQueryData<T[]>([key], (list) => {
    if (!list) return list
    const i = list.findIndex((x) => x.id === id)
    if (!row) return i < 0 ? list : list.filter((x) => x.id !== id)
    return i < 0 ? [...list, row] : list.map((x) => (x.id === id ? row : x))
  })
}
export const refreshTask = async (qc: QueryClient, id: string) => {
  await Promise.all([
    patchRow<Task>(qc, 'tasks', id, () => taskRows().eq('id', id).maybeSingle()),
    qc.invalidateQueries({ queryKey: ['task-description', id] }),
  ])
}
export const refreshEvent = (qc: QueryClient, id: string) =>
  patchRow<CalendarEvent>(qc, 'events', id, () => eventRows().eq('id', id).maybeSingle())
export const refreshProposal = async (qc: QueryClient, id: string) => {
  await Promise.all([
    patchRow<Proposal>(qc, 'proposals', id, () => proposalRows().eq('id', id).maybeSingle()),
    qc.invalidateQueries({ queryKey: ['proposal', id] }),
  ])
}
export const refreshSpec = async (qc: QueryClient, id: string) => {
  await Promise.all([
    patchRow<Spec>(qc, 'specs', id, () => specRows().eq('id', id).maybeSingle()),
    qc.invalidateQueries({ queryKey: ['spec', id] }),
  ])
}

type Signal = { kind: string; id?: string | null }
async function apply(qc: QueryClient, signals: Signal[]) {
  const kinds = new Set(signals.map((s) => s.kind))
  if (kinds.has('all') || kinds.has('membership')) return void (await qc.invalidateQueries())
  const ids = (kind: string) => [...new Set(signals.filter((s) => s.kind === kind && s.id).map((s) => s.id!))]
  const jobs: Promise<unknown>[] = []
  const bulk = (kind: string, key: string, one: (id: string) => Promise<unknown>) => {
    const list = ids(kind)
    if (list.length > 15) jobs.push(qc.invalidateQueries({ queryKey: [key] }))
    else jobs.push(...list.map(one))
  }
  bulk('task', 'tasks', (id) => refreshTask(qc, id))
  bulk('event', 'events', (id) => refreshEvent(qc, id))
  bulk('proposal', 'proposals', (id) => refreshProposal(qc, id))
  bulk('spec', 'specs', (id) => refreshSpec(qc, id))
  if (kinds.has('note')) jobs.push(qc.invalidateQueries({ queryKey: ['notes'] }))
  if (kinds.has('board')) jobs.push(qc.invalidateQueries({ queryKey: ['board'] }))
  if (kinds.has('survey')) jobs.push(qc.invalidateQueries({ queryKey: ['surveys'] }))
  for (const id of ids('answer')) jobs.push(qc.invalidateQueries({ queryKey: ['answers', id] }))
  if (kinds.has('field')) jobs.push(qc.invalidateQueries({ queryKey: ['fields'] }), qc.invalidateQueries({ queryKey: ['profiles'] }))
  if (kinds.has('project')) jobs.push(qc.invalidateQueries({ queryKey: ['projects'] }), qc.invalidateQueries({ queryKey: ['tasks'] }))
  if (kinds.has('member')) jobs.push(qc.invalidateQueries({ queryKey: ['profiles'] }), qc.invalidateQueries({ queryKey: ['login-ids'] }), qc.invalidateQueries({ queryKey: ['me'] }))
  if (kinds.has('notification')) jobs.push(qc.invalidateQueries({ queryKey: ['notifications'] }))
  jobs.push(qc.invalidateQueries({ queryKey: ['activity'] }))
  await Promise.allSettled(jobs)
}

/** ほかのメンバーの変更を受け取る。戻り値は接続中かどうか。 */
export function useRealtime(userId: string, role: Role, projectIds: string[]) {
  const qc = useQueryClient()
  const [online, setOnline] = useState(true)
  const topics = ['studio:all', `user:${userId}`, ...(role === 'admin' ? ['studio:admin'] : projectIds.map((p) => `project:${p}`))]
  const key = topics.sort().join(',')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let queue: Signal[] = []
    let hiddenAt = 0
    const down = new Set<string>()
    const push = (s: Signal) => {
      queue.push(s)
      timer ??= setTimeout(() => {
        const batch = queue
        queue = []
        timer = undefined
        void apply(qc, batch)
      }, 300)
    }
    let closed = false
    const channels = key.split(',').map((topic) =>
      supabase.channel(topic, { config: { private: true } })
        .on('broadcast', { event: 'change' }, (m) => push(m.payload as Signal))
        .subscribe((status) => {
          if (closed) return
          if (status === 'SUBSCRIBED') {
            // 切断中の変更を取りこぼさないよう、復帰したら読み直す
            if (down.delete(topic) && down.size === 0) push({ kind: 'all' })
          } else down.add(topic)
          setOnline(down.size === 0)
        }))
    const visible = () => {
      if (document.hidden) hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > 5 * 60e3) push({ kind: 'all' })
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
      channels.forEach((c) => void supabase.removeChannel(c))
    }
  }, [key, qc])
  return online
}

/** 期限が近いタスクと予定の通知を作る。画面を開いたときと1時間ごと。 */
export function useDueCheck() {
  const qc = useQueryClient()
  useEffect(() => {
    const run = () => rpc<number>('check_due_notifications').then((n) => { if (n) void qc.invalidateQueries({ queryKey: ['notifications'] }) }).catch(() => {})
    void run()
    const t = setInterval(run, 3600e3)
    return () => clearInterval(t)
  }, [qc])
}
