import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Button, LoadError, Loading } from './components/ui'
import { PROFILE_COLUMNS, useFields, useProfiles, useProjects } from './lib/data'
import { supabase, toAppError } from './lib/supabase'
import { applyDisplay } from './lib/theme'
import type { Profile, Project, Task } from './lib/types'

export interface Me { id: string; name: string; admin: boolean; loginId: string; mustChange: boolean; profile: Profile }
const MeCtx = createContext<Me>(null!)
export const useMe = () => useContext(MeCtx)

export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const qc = useQueryClient()
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'SIGNED_OUT') qc.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [qc])
  return session
}

export function MeProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const q = useQuery({
    queryKey: ['me', userId],
    queryFn: async () => {
      const [p, a] = await Promise.all([
        supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
        supabase.from('member_accounts').select('login_id,must_change_password,theme,accent').eq('profile_id', userId).maybeSingle(),
      ])
      if (p.error || a.error) throw toAppError((p.error ?? a.error)!)
      if (!p.data) return null
      const profile = p.data as Profile
      // 表示の設定はアカウントに保存し、どの端末でも同じ見た目にする
      if (a.data) applyDisplay({ theme: a.data.theme, accent: a.data.accent })
      return {
        id: userId, name: profile.name, admin: profile.role === 'admin', loginId: a.data?.login_id ?? '',
        mustChange: a.data?.must_change_password ?? false, profile,
      } satisfies Me
    },
  })
  if (q.isPending) return <Loading />
  if (q.data) return <MeCtx.Provider value={q.data}>{children}</MeCtx.Provider>
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 pt-24">
      {q.error ? <LoadError error={q.error} retry={() => void q.refetch()} />
        : <div className="panel p-5"><h1 className="mb-1 text-base font-bold">このアカウントは利用できません</h1><p>停止または削除されています。代表者に確認してください。</p></div>}
      <Button onClick={() => void supabase.auth.signOut({ scope: 'local' })}>ログイン画面に戻る</Button>
    </main>
  )
}

/** 名前の引き当てと、画面側の権限判定。実際の可否はデータベースが判定する。 */
export function useDirectory() {
  const me = useMe()
  const profiles = useProfiles().data ?? []
  const projects = useProjects().data ?? []
  const { fields, fieldName } = useFields()
  const byId = new Map(profiles.map((p) => [p.id, p]))
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const leads = (p?: Project) => me.admin || Boolean(p?.project_members.some((m) => m.profile_id === me.id && m.role === 'lead'))
  return {
    me, profiles, projects, projectById, fields, fieldName,
    profileOf: (id: string | null) => (id ? byId.get(id) : undefined),
    active: profiles.filter((p) => p.status !== 'deleted'),
    person: (id: string | null) => (id ? byId.get(id)?.name : undefined) ?? '不明',
    projectName: (id: string | null) => (id ? (projectById.get(id)?.name ?? '') : ''),
    membersOf: (id: string) =>
      (projectById.get(id)?.project_members ?? []).flatMap((m) => {
        const p = byId.get(m.profile_id)
        return p ? [{ id: p.id, name: p.name, note: p.member_fields.map((f) => fieldName(f.field_id)).join('・') }] : []
      }),
    canManage: (id: string) => leads(projectById.get(id)),
    canEditTask: (t: Task) =>
      leads(projectById.get(t.project_id)) || t.created_by === me.id || t.assignees.some((a) => a.profile_id === me.id),
    canDeleteTask: (t: Task) => leads(projectById.get(t.project_id)) || t.created_by === me.id,
  }
}
