import {
  Bell, Calendar, ChevronLeft, ClipboardList, FileText, FolderKanban, GitBranch, History, Home, LayoutDashboard, LogOut, Menu,
  Settings, Users, WifiOff, X, type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useParams } from 'react-router'
import { useDirectory, useMe } from '../auth'
import { useDueCheck, useNotifications, useProjects, useRealtime } from '../lib/data'
import { FIELDS } from '../lib/labels'
import { supabase } from '../lib/supabase'
import { Button, cx, IconButton } from './ui'

const MAIN: [string, LucideIcon, string][] = [
  ['/', Home, 'ホーム'], ['/projects', FolderKanban, 'プロジェクト'], ['/tasks', ClipboardList, 'タスク'],
  ['/calendar', Calendar, 'カレンダー'], ['/proposals', FileText, '企画書'], ['/members', Users, 'メンバー'],
  ['/activity', History, '活動履歴'], ['/notifications', Bell, '通知'], ['/settings', Settings, '設定'],
]

function Item({ to, icon: Icon, label, count, end, indent }: { to: string; icon?: LucideIcon; label: string; count?: number; end?: boolean; indent?: boolean }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => cx('flex min-h-9 items-center gap-2.5 rounded-md px-3 text-sm max-md:min-h-11', indent && 'pl-10',
        isActive ? 'bg-white/14 font-medium text-white' : 'text-navy-200 hover:bg-white/8 hover:text-white')}>
      {Icon && <Icon size={17} className="shrink-0" />}
      <span className="truncate">{label}</span>
      {!!count && <span className="ml-auto rounded-sm bg-white px-1.5 text-xs leading-5 font-medium text-navy-800 tabular-nums"><span className="sr-only">未読</span>{count}</span>}
    </NavLink>
  )
}

function SideNav({ unread }: { unread: number }) {
  const { projectId } = useParams()
  const { me, projectById } = useDirectory()
  const project = projectId ? projectById.get(projectId) : undefined
  const base = `/projects/${projectId}`
  return (
    <div className="flex h-full flex-col bg-navy-800 text-white">
      <div className="px-5 pt-5 pb-4">
        <div className="text-base font-bold">スタジオ業務管理</div>
      </div>
      <nav aria-label="メインメニュー" className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
        {project ? (
          <>
            <NavLink to="/projects" end className="mb-2 flex min-h-9 items-center gap-1.5 px-2 text-xs text-navy-200 hover:text-white"><ChevronLeft size={15} />スタジオ全体に戻る</NavLink>
            <div className="mb-2 px-3 text-sm font-bold break-words">{project.name}</div>
            <Item to={base} end icon={LayoutDashboard} label="概要" />
            <div className="flex min-h-8 items-center gap-2.5 px-3 pt-1 text-xs text-navy-200"><ClipboardList size={17} />ToDo</div>
            {FIELDS.map((f) => <Item key={f.id} to={`${base}/todo/${f.id}`} label={f.name} indent />)}
            <Item to={`${base}/dependencies`} icon={GitBranch} label="依存関係" />
            <Item to={`${base}/calendar`} icon={Calendar} label="カレンダー" />
            <Item to={`${base}/proposals`} icon={FileText} label="企画書" />
            <Item to={`${base}/activity`} icon={History} label="活動履歴" />
            <div className="my-3 border-t border-white/12" />
            <Item to="/notifications" icon={Bell} label="通知" count={unread} />
          </>
        ) : MAIN.map(([to, icon, label]) => <Item key={to} to={to} end={to === '/'} icon={icon} label={label} count={to === '/notifications' ? unread : 0} />)}
      </nav>
      <div className="flex items-center gap-2 border-t border-white/12 py-3 pr-2 pl-5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{me.name}</div>
          <div className="truncate text-xs text-navy-200">{me.admin ? '代表者' : me.profile.title || 'メンバー'}</div>
        </div>
        <IconButton icon={LogOut} label="ログアウト" className="text-navy-200 hover:bg-white/10 hover:text-white" onClick={() => void supabase.auth.signOut({ scope: 'local' })} />
      </div>
    </div>
  )
}

function UpdateBar() {
  const [u, setU] = useState<UpdateState>({ state: 'idle' })
  useEffect(() => window.studioDesktop?.onUpdate(setU), [])
  if (u.state !== 'ready') return null
  return (
    <div role="status" className="no-print flex flex-wrap items-center justify-center gap-3 bg-navy-100 px-4 py-2 text-sm">
      新しいバージョン {u.version} の準備ができました。
      <Button small variant="primary" onClick={() => void window.studioDesktop!.installUpdate()}>再起動して更新</Button>
    </div>
  )
}

export function Layout() {
  const me = useMe()
  const loc = useLocation()
  const [menu, setMenu] = useState(false)
  const { projectId } = useParams()
  const projects = useProjects().data
  const project = projects?.find((p) => p.id === projectId)
  const online = useRealtime(me.id, me.profile.role, projects?.map((p) => p.id) ?? [])
  useDueCheck()
  const unread = (useNotifications().data ?? []).filter((n) => !n.read_at).length
  useEffect(() => { setMenu(false); window.scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => {
    if (!menu) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [menu])

  const tabs: [string, LucideIcon, string][] = project
    ? [[`/projects/${projectId}`, LayoutDashboard, '概要'], [`/projects/${projectId}/todo/planning`, ClipboardList, 'ToDo'],
      [`/projects/${projectId}/calendar`, Calendar, '予定'], [`/projects/${projectId}/proposals`, FileText, '企画書']]
    : [['/', Home, 'ホーム'], ['/projects', FolderKanban, 'プロジェクト'], ['/tasks', ClipboardList, 'タスク'], ['/calendar', Calendar, 'カレンダー']]
  const tab = 'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px]'
  return (
    <div className="min-h-dvh lg:pl-60">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-white focus:p-2">本文へ移動</a>
      <aside className="no-print fixed inset-y-0 left-0 hidden w-60 lg:block"><SideNav unread={unread} /></aside>
      {menu && (
        <div className="no-print fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="メニューを閉じる" className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
          <div className="absolute inset-y-0 right-0 w-72 max-w-[85vw]"><SideNav unread={unread} />
            <IconButton icon={X} label="閉じる" className="absolute top-3 right-2 text-white hover:bg-white/10 hover:text-white" onClick={() => setMenu(false)} />
          </div>
        </div>
      )}
      <UpdateBar />
      {!online && (
        <div role="status" className="no-print flex items-center justify-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-xs">
          <WifiOff size={14} />ほかのメンバーの変更を受信できていません。再接続しています。
        </div>
      )}
      <main id="main" className="mx-auto max-w-[1400px] px-4 pt-5 pb-28 md:px-7 lg:pt-7 lg:pb-12 print:p-0"><Outlet /></main>
      <nav aria-label="下部メニュー" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {tabs.map(([to, Icon, label]) => (
          <NavLink key={to} to={to} end={to === '/' || label === '概要' || to === '/projects'}
            className={({ isActive }) => cx(tab, (label === 'ToDo' ? loc.pathname.includes('/todo/') : isActive) ? 'font-bold text-navy-800' : 'text-sub')}>
            <Icon size={20} />{label}
          </NavLink>
        ))}
        <button type="button" className={cx(tab, 'relative text-sub')} onClick={() => setMenu(true)}>
          <Menu size={20} />メニュー
          {unread > 0 && <span className="absolute top-1 left-1/2 ml-2 rounded-sm bg-danger px-1 text-[10px] leading-4 font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </nav>
    </div>
  )
}

export const AuthFrame = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="flex min-h-dvh items-center justify-center px-4 py-10">
    <div className="w-full max-w-sm">
      <div className="mb-6 flex items-center gap-3">
        <img src="/icon.svg" alt="" className="size-10" />
        <div className="text-lg font-bold">スタジオ業務管理</div>
      </div>
      <div className="panel p-6"><h1 className="mb-4 text-base font-bold">{title}</h1>{children}</div>
    </div>
  </main>
)
