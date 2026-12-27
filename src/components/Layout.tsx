import {
  Bell, BookOpen, Calendar, ChevronLeft, ClipboardList, FileText, FolderKanban, GitBranch, History, Home, LayoutDashboard, Lightbulb,
  LogOut, Megaphone, Menu, Music, Palette, Scissors, Settings, Users, WifiOff, X, type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router'
import { useDirectory, useMe } from '../auth'
import { useDueCheck, useFields, useNotifications, useProjects, useRealtime } from '../lib/data'
import { supabase } from '../lib/supabase'
import { Avatar, Button, cx, IconButton } from './ui'

const MAIN: [string, LucideIcon, string][] = [
  ['/', Home, 'ホーム'], ['/projects', FolderKanban, 'プロジェクト'], ['/tasks', ClipboardList, 'タスク'],
  ['/calendar', Calendar, 'カレンダー'], ['/proposals', FileText, '企画書'], ['/members', Users, 'メンバー'],
  ['/activity', History, '活動履歴'], ['/notifications', Bell, '通知'], ['/settings', Settings, '設定'],
]

// 最初からある分野の絵柄。追加した分野は名前の1文字目を表示する。
const FIELD_ICON: Record<string, LucideIcon> = { planning: Lightbulb, sound: Music, design: Palette, pr: Megaphone, editing: Scissors }

function Item({ to, icon: Icon, label, count, end }: { to: string; icon?: LucideIcon; label: string; count?: number; end?: boolean }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => cx('relative flex h-9 shrink-0 items-center overflow-hidden rounded-md pl-[15px] text-sm whitespace-nowrap max-lg:h-11',
        isActive ? 'bg-on-accent/16 font-medium' : 'text-on-accent/75 hover:bg-on-accent/9 hover:text-on-accent')}>
      {Icon ? <Icon size={18} className="shrink-0" /> : <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-sm border border-current text-[11px] leading-none">{[...label][0]}</span>}
      <span data-label className="min-w-0 flex-1 truncate pr-3 pl-3.5">{label}</span>
      {!!count && <span className="absolute top-0.5 left-[26px] min-w-4 rounded-sm bg-danger px-1 text-center text-[10px] leading-4 font-bold text-surface tabular-nums"><span className="sr-only">未読</span>{count > 99 ? '99+' : count}</span>}
    </NavLink>
  )
}

/** 左のメニュー。閉じている間も同じ部品を幅だけ狭めて表示し、開いたときにアイコンの位置が動かないようにする。 */
function SideNav({ unread, open }: { unread: number; open: boolean }) {
  const { projectId } = useParams()
  const { me, projectById, fields } = useDirectory()
  const project = projectId ? projectById.get(projectId) : undefined
  const base = `/projects/${projectId}`
  const role = me.profile.title || (me.admin ? '代表者' : '')
  return (
    <div className={cx('flex h-full flex-col overflow-hidden bg-accent text-on-accent **:data-label:transition-opacity **:data-label:duration-200', !open && '**:data-label:opacity-0', '**:focus-visible:-outline-offset-2 **:focus-visible:outline-on-accent')}>
      <Link to="/" aria-label="I-TO ホームへ" className="flex h-16 shrink-0 items-center overflow-hidden pl-3 whitespace-nowrap">
        <img src="/favicon.png" alt="" className="size-10 shrink-0 rounded-md" />
        <span data-label className="pl-3 text-lg font-bold tracking-wide">I-TO</span>
      </Link>
      <nav aria-label="メインメニュー" className={cx('flex flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-2 pb-4', !open && '[scrollbar-width:none]')}>
        {project ? (
          <>
            <Item to="/projects" end icon={ChevronLeft} label="スタジオ全体に戻る" />
            <div title={project.name} className="flex h-9 shrink-0 items-center overflow-hidden pl-[15px] text-sm font-bold whitespace-nowrap"><FolderKanban size={18} className="shrink-0" /><span data-label className="min-w-0 truncate pr-3 pl-3.5">{project.name}</span></div>
            <div className="mx-2 my-1 shrink-0 border-t border-on-accent/15" />
            <Item to={base} end icon={LayoutDashboard} label="概要" />
            <div className={cx('shrink-0 pt-1 text-[11px] leading-5 text-on-accent/75', open ? 'pl-[15px]' : 'text-center')}>ToDo</div>
            {fields.map((f) => <Item key={f.id} to={`${base}/todo/${f.id}`} icon={FIELD_ICON[f.id]} label={f.name} />)}
            <div className="mx-2 my-1 shrink-0 border-t border-on-accent/15" />
            <Item to={`${base}/dependencies`} icon={GitBranch} label="依存関係" />
            <Item to={`${base}/calendar`} icon={Calendar} label="カレンダー" />
            <Item to={`${base}/specs`} icon={BookOpen} label="仕様書" />
            <Item to={`${base}/proposals`} icon={FileText} label="企画書" />
            <Item to={`${base}/activity`} icon={History} label="活動履歴" />
            <div className="mx-2 my-1 shrink-0 border-t border-on-accent/15" />
            <Item to="/notifications" icon={Bell} label="通知" count={unread} />
          </>
        ) : MAIN.map(([to, icon, label]) => <Item key={to} to={to} end={to === '/'} icon={icon} label={label} count={to === '/notifications' ? unread : 0} />)}
      </nav>
      <div className="shrink-0 p-2">
        <div data-account className={cx('flex h-14 items-center overflow-hidden rounded-xl border pl-[5px] whitespace-nowrap transition-colors', open ? 'border-on-accent/40' : 'border-transparent')}>
          <Link to="/settings" aria-label={`${me.name}の設定`} className="flex min-w-0 flex-1 items-center">
            <Avatar profile={me.profile} size={36} className="border-2 border-on-accent/70" />
            <span data-label className="min-w-0 pl-2.5"><span className="block truncate text-sm leading-5 font-medium">{me.name}</span>{role && <span className="block truncate text-xs text-on-accent/75">{role}</span>}</span>
          </Link>
          <IconButton icon={LogOut} label="ログアウト" className={cx('mr-1 text-on-accent! hover:bg-on-accent/12!', !open && 'hidden')} onClick={() => void supabase.auth.signOut({ scope: 'local' })} />
        </div>
      </div>
    </div>
  )
}

/** パソコンでは左端にアイコンだけを並べ、カーソルを載せると項目名を開いて右側を暗くする。 */
function Rail({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false)
  const touch = (e: React.MouseEvent) => (e.nativeEvent as PointerEvent).pointerType === 'touch'
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [open])
  return (
    <div className="no-print hidden lg:block">
      <div aria-hidden data-dim={open} onClick={() => setOpen(false)} className={cx('fixed inset-0 z-30 bg-black/45 transition-opacity duration-200', open ? 'opacity-100' : 'pointer-events-none opacity-0')} />
      <aside className={cx('fixed inset-y-0 left-0 z-40 transition-[width] duration-200', open ? 'w-60 shadow-xl' : 'w-16')}
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') setOpen(true) }} onPointerLeave={(e) => { if (e.pointerType !== 'touch') setOpen(false) }}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) setOpen(true) }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) setOpen(false) }}
        // 指で操作する画面では、1回目のタップで項目名を開き、2回目で移動する
        onClickCapture={(e) => { if (!touch(e)) return; if (!open) { e.preventDefault(); e.stopPropagation() } setOpen(!open) }}>
        <SideNav unread={unread} open={open} />
      </aside>
    </div>
  )
}

function UpdateBar() {
  const [u, setU] = useState<UpdateState>({ state: 'idle' })
  useEffect(() => window.studioDesktop?.onUpdate(setU), [])
  if (u.state !== 'ready') return null
  return (
    <div role="status" className="no-print flex flex-wrap items-center justify-center gap-3 bg-accent-soft px-4 py-2 text-sm">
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
  const { fields } = useFields()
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
    ? [[`/projects/${projectId}`, LayoutDashboard, '概要'], [`/projects/${projectId}/todo/${fields[0]?.id ?? 'planning'}`, ClipboardList, 'ToDo'],
      [`/projects/${projectId}/calendar`, Calendar, '予定'], [`/projects/${projectId}/proposals`, FileText, '企画書']]
    : [['/', Home, 'ホーム'], ['/projects', FolderKanban, 'プロジェクト'], ['/tasks', ClipboardList, 'タスク'], ['/calendar', Calendar, 'カレンダー']]
  const tab = 'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px]'
  return (
    <div className="min-h-dvh lg:pl-16 print:pl-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-surface focus:p-2">本文へ移動</a>
      <Rail unread={unread} />
      {menu && (
        <div className="no-print fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="メニューを閉じる" className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
          <div className="absolute inset-y-0 right-0 w-72 max-w-[85vw]"><SideNav unread={unread} open />
            <IconButton icon={X} label="閉じる" className="absolute top-3.5 right-2 text-on-accent! hover:bg-on-accent/12!" onClick={() => setMenu(false)} />
          </div>
        </div>
      )}
      <UpdateBar />
      {!online && (
        <div role="status" className="no-print flex items-center justify-center gap-2 border-b border-warn-line bg-warn-soft px-4 py-1.5 text-xs">
          <WifiOff size={14} />ほかのメンバーの変更を受信できていません。再接続しています。
        </div>
      )}
      <main id="main" className="mx-auto max-w-[1400px] px-4 pt-5 pb-28 md:px-7 lg:pt-7 lg:pb-12 print:p-0"><Outlet /></main>
      <nav aria-label="下部メニュー" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {tabs.map(([to, Icon, label]) => (
          <NavLink key={to} to={to} end={to === '/' || label === '概要' || to === '/projects'}
            className={({ isActive }) => cx(tab, (label === 'ToDo' ? loc.pathname.includes('/todo/') : isActive) ? 'font-bold text-accent-ink' : 'text-sub')}>
            <Icon size={20} />{label}
          </NavLink>
        ))}
        <button type="button" className={cx(tab, 'relative text-sub')} onClick={() => setMenu(true)}>
          <Menu size={20} />メニュー
          {unread > 0 && <span className="absolute top-1 left-1/2 ml-2 rounded-sm bg-danger px-1 text-[10px] leading-4 font-bold text-surface">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </nav>
    </div>
  )
}

export const AuthFrame = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="flex min-h-dvh items-center justify-center px-4 py-10">
    <div className="w-full max-w-sm">
      <div className="mb-6 flex justify-center">
        <div className="logo h-14 w-40" role="img" aria-label="I-TO" />
      </div>
      <div className="panel p-6"><h1 className="mb-4 text-base font-bold">{title}</h1>{children}</div>
    </div>
  </main>
)
