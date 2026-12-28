import { useQueryClient } from '@tanstack/react-query'
import { BookOpen, FilePlus2, FileText, Hand, Maximize, Minus, MousePointer2, Pencil, Plus, Redo2, Spline, SquareArrowOutUpRight, SquareDashed, Trash2, Type, Undo2, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useDirectory } from '../auth'
import { LinkText } from '../components/text'
import { Button, cx, Empty, IconButton, LoadError, Loading, Modal, PageHeader, Panel, ProposalStatusTag, SearchBox, useFeedback } from '../components/ui'
import { PopOut } from '../components/popout'
import { useBoard, useProposals, useSpecs } from '../lib/data'
import { rpc } from '../lib/supabase'
import type { BoardColor, BoardItem, BoardKind } from '../lib/types'

const COLORS: Record<BoardColor, [string, string]> = {
  plain: ['白', 'border-line bg-surface'], yellow: ['黄', 'tone tone-amber'], blue: ['青', 'tone tone-blue'], green: ['緑', 'tone tone-green'], red: ['赤', 'tone tone-red'], purple: ['紫', 'tone tone-purple'],
}
const SIZE: Record<Exclude<BoardKind, 'line'>, [number, number]> = { text: [220, 90], frame: [480, 320], proposal: [260, 84], spec: [260, 84] }
const MIN_W = 100
const MIN_H = 44
const GRID = 10
const snap = (n: number) => Math.round(n / GRID) * GRID
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))

type Items = Map<string, BoardItem>
type Change = Map<string, BoardItem | null>
type View = { x: number; y: number; k: number }
type Tool = 'select' | 'hand' | 'line'
type Drag =
  | { mode: 'pan'; sx: number; sy: number; view: View }
  | { mode: 'move'; sx: number; sy: number; ids: string[]; before: Items; moved: boolean }
  | { mode: 'size'; sx: number; sy: number; id: string; before: Items }
  | { mode: 'link'; from: string }

/** 部品の中心から相手の中心へ引いた線が、枠と交わる点 */
function edge(a: BoardItem, b: BoardItem): [number, number] {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2
  const dx = b.x + b.w / 2 - ax, dy = b.y + b.h / 2 - ay
  if (!dx && !dy) return [ax, ay]
  const t = Math.min(dx ? (a.w / 2 + 3) / Math.abs(dx) : Infinity, dy ? (a.h / 2 + 3) / Math.abs(dy) : Infinity)
  return [ax + dx * Math.min(t, 1), ay + dy * Math.min(t, 1)]
}
const inside = (f: BoardItem, i: BoardItem) => i.x >= f.x - 1 && i.y >= f.y - 1 && i.x + i.w <= f.x + f.w + 1 && i.y + i.h <= f.y + f.h + 1

/** 手元の変更をすぐ画面に出し、変えた部品だけをまとめて保存する */
function useBoardState(projectId: string, remote: BoardItem[]) {
  const qc = useQueryClient()
  const { fail } = useFeedback()
  const [items, setItems] = useState<Items>(() => new Map(remote.map((i) => [i.id, i])))
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved')
  const now = useRef(items)
  const dirty = useRef(new Set<string>())
  const sending = useRef<Set<string> | null>(null)
  const held = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const put = useCallback((next: Items) => { now.current = next; setItems(next) }, [])

  const latest = useRef(remote)
  latest.current = remote
  // ほかの人の変更を取り込む。まだ保存していない部品は、手元の内容を優先する。
  const merge = useCallback(() => {
    if (held.current) return
    const next: Items = new Map(latest.current.map((i) => [i.id, i]))
    for (const id of [...dirty.current, ...(sending.current ?? [])]) {
      const mine = now.current.get(id)
      if (mine) next.set(id, mine); else next.delete(id)
    }
    // つながっていた部品が消えた線は表示しない
    for (const i of next.values()) if (i.kind === 'line' && !(next.has(i.from_id!) && next.has(i.to_id!))) { next.delete(i.id); dirty.current.delete(i.id) }
    put(next)
  }, [put])
  useEffect(merge, [remote, merge])

  const save = useCallback(async () => {
    clearTimeout(timer.current)
    if (sending.current || !dirty.current.size) return
    const ids = new Set(dirty.current)
    dirty.current.clear()
    sending.current = ids
    setState('saving')
    const changed = [...ids].flatMap((id) => now.current.get(id) ?? [])
    try {
      await rpc('save_board', { p_project: projectId, p_items: changed, p_deleted: [...ids].filter((id) => !now.current.has(id)) })
      const done = new Map(changed.map((i) => [i.id, i]))
      qc.setQueryData<BoardItem[]>(['board', projectId], (list = []) => [...list.filter((i) => !ids.has(i.id)), ...done.values()])
      sending.current = null
      setState(dirty.current.size ? 'saving' : 'saved')
      if (dirty.current.size) void save()
    } catch (e) {
      ids.forEach((id) => dirty.current.add(id))
      sending.current = null
      setState('failed')
      fail(e)
    }
  }, [projectId, qc, fail])
  const flush = useRef(save)
  flush.current = save
  useEffect(() => () => void flush.current(), [])
  useEffect(() => {
    if (state === 'saved') return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [state])

  const mark = (ids: Iterable<string>) => {
    for (const id of ids) dirty.current.add(id)
    setState('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush.current(), 500)
  }
  return { items, now, put, mark, state, save, hold: (v: boolean) => { held.current = v; if (!v) merge() } }
}

export function Board() {
  const projectId = useParams().projectId!
  const { projectName } = useDirectory()
  const q = useBoard(projectId)
  return (
    <>
      <PageHeader title="ホワイトボード" sub={`${projectName(projectId)} / 参加メンバー全員で同時に編集できます`}><PopOut name="ホワイトボード" /></PageHeader>
      {q.isPending ? <Loading /> : q.error ? <LoadError error={q.error} retry={() => void q.refetch()} /> : <Canvas key={projectId} projectId={projectId} remote={q.data} />}
    </>
  )
}

/** プロジェクトの画面に置くホワイトボード。ページのスクロールを妨げないように、押してから操作を始める。 */
export function BoardPanel({ projectId }: { projectId: string }) {
  const q = useBoard(projectId)
  const [active, setActive] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    const leave = (e: Event) => { const t = e.target as Element; if (!root.current?.contains(t) && !t.closest?.('dialog, [popover]')) setActive(false) }
    addEventListener('pointerdown', leave)
    addEventListener('focusin', leave)
    return () => { removeEventListener('pointerdown', leave); removeEventListener('focusin', leave) }
  }, [active])
  return (
    <Panel title="ホワイトボード" action={<Link className="link text-xs" to={`/projects/${projectId}/board`}>大きく開く</Link>} flush>
      <div ref={root}>{q.isPending ? <Loading /> : q.error ? <div className="p-4"><LoadError error={q.error} retry={() => void q.refetch()} /></div>
        : <Canvas projectId={projectId} remote={q.data} active={active} onActivate={() => setActive(true)} />}</div>
    </Panel>
  )
}

/** onActivate を渡すと、ほかの画面に埋め込む大きさになり、active になるまで操作を受け付けない */
function Canvas({ projectId, remote, active = true, onActivate }: { projectId: string; remote: BoardItem[]; active?: boolean; onActivate?: () => void }) {
  const { items, now, put, mark, state, save, hold } = useBoardState(projectId, remote)
  const proposals = useProposals().data ?? []
  const specs = useSpecs().data ?? []
  const nav = useNavigate()
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [from, setFrom] = useState<string | null>(null)
  const [aim, setAim] = useState<[number, number] | null>(null)
  const [picking, setPicking] = useState(false)
  const drag = useRef<Drag | null>(null)
  const touches = useRef(new Map<number, [number, number]>())
  const pinch = useRef<{ dist: number; mid: [number, number]; view: View } | null>(null)
  const past = useRef<Change[]>([])
  const future = useRef<Change[]>([])
  const [, redraw] = useState(0)

  useEffect(() => { if (!active) { setSelected([]); setEditing(null); setFrom(null); setTool('select') } }, [active])

  const list = [...items.values()]
  const lines = list.filter((i) => i.kind === 'line')
  const frames = list.filter((i) => i.kind === 'frame').sort((a, b) => b.w * b.h - a.w * a.h)
  const cards = list.filter((i) => i.kind !== 'line' && i.kind !== 'frame')
  const picked = selected.flatMap((id) => items.get(id) ?? [])

  // 変更と、元に戻すための記録 --------------------------------------------------
  const commit = (change: Change, before: Items = now.current) => {
    if (!change.size) return
    past.current = [...past.current.slice(-49), new Map([...change.keys()].map((id) => [id, before.get(id) ?? null]))]
    future.current = []
    write(change)
  }
  const write = (change: Change) => {
    const next = new Map(now.current)
    for (const [id, i] of change) if (i) next.set(id, i); else next.delete(id)
    put(next)
    mark(change.keys())
  }
  const step = (a: typeof past, b: typeof past) => {
    const change = a.current.pop()
    if (!change) return
    b.current.push(new Map([...change.keys()].map((id) => [id, now.current.get(id) ?? null])))
    write(change)
    setSelected([])
    setEditing(null)
    redraw((n) => n + 1)
  }
  const patch = (ids: string[], f: (i: BoardItem) => Partial<BoardItem>) => commit(new Map(ids.flatMap((id) => { const i = now.current.get(id); return i ? [[id, { ...i, ...f(i) }]] : [] })))
  const remove = (ids: string[]) => {
    const gone = new Set(ids)
    // つながっている線も一緒に消す
    for (const i of now.current.values()) if (i.kind === 'line' && (gone.has(i.from_id!) || gone.has(i.to_id!))) gone.add(i.id)
    commit(new Map([...gone].map((id) => [id, null])))
    setSelected([])
  }
  const make = (v: Partial<BoardItem> & { kind: BoardKind }): BoardItem => ({ id: crypto.randomUUID(), x: 0, y: 0, w: 0, h: 0, body: '', color: 'plain', ref_id: null, from_id: null, to_id: null, ...v })
  const center = () => { const r = box.current!.getBoundingClientRect(); return [(r.width / 2 - view.x) / view.k, (r.height / 2 - view.y) / view.k] }
  const add = (kind: Exclude<BoardKind, 'line'>, ref: string | null = null, at?: [number, number]) => {
    const [w, h] = SIZE[kind]
    const [cx0, cy0] = at ?? center()
    let x = snap(cx0 - w / 2), y = snap(cy0 - h / 2)
    // 同じ場所に続けて置いたときに、重なって見えなくならないようにずらす
    while ([...now.current.values()].some((i) => i.kind === kind && Math.abs(i.x - x) < 5 && Math.abs(i.y - y) < 5)) { x += 30; y += 30 }
    const item = make({ kind, x, y, w, h, ref_id: ref, color: kind === 'text' ? 'yellow' : kind === 'frame' ? 'blue' : 'plain' })
    commit(new Map([[item.id, item]]))
    setSelected([item.id])
    setTool('select')
    if (!ref) setEditing(item.id)
  }
  const connect = (a: string, b: string) => {
    if (a === b || lines.some((l) => (l.from_id === a && l.to_id === b) || (l.from_id === b && l.to_id === a))) return
    const item = make({ kind: 'line', from_id: a, to_id: b })
    commit(new Map([[item.id, item]]))
    setSelected([item.id])
  }

  // 表示する場所 --------------------------------------------------------------
  const zoom = useCallback((factor: number, px?: number, py?: number) => setView((v) => {
    const r = box.current!.getBoundingClientRect()
    const x = px ?? r.width / 2, y = py ?? r.height / 2
    const k = clamp(v.k * factor, 0.2, 2.5)
    return { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k }
  }), [])
  const fitAll = useCallback(() => {
    const all = [...now.current.values()].filter((i) => i.kind !== 'line')
    if (!all.length) return setView({ x: 40, y: 40, k: 1 })
    const r = box.current!.getBoundingClientRect()
    const x1 = Math.min(...all.map((i) => i.x)), y1 = Math.min(...all.map((i) => i.y)), x2 = Math.max(...all.map((i) => i.x + i.w)), y2 = Math.max(...all.map((i) => i.y + i.h))
    const k = clamp(Math.min((r.width - 80) / (x2 - x1), (r.height - 130) / (y2 - y1)), 0.2, 1)
    setView({ k, x: (r.width - (x2 - x1) * k) / 2 - x1 * k, y: (r.height + 40 - (y2 - y1) * k) / 2 - y1 * k })
  }, [now])
  useEffect(fitAll, [fitAll])
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('textarea')) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 20 : 1
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * unit * 0.0022), e.clientX - r.left, e.clientY - r.top)
      else setView((v) => ({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX) * unit, y: v.y - (e.shiftKey ? 0 : e.deltaY) * unit }))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoom])

  // 指とマウスの操作 -----------------------------------------------------------
  const point = (e: { clientX: number; clientY: number }): [number, number] => { const r = box.current!.getBoundingClientRect(); return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k] }
  const hit = (e: { clientX: number; clientY: number }) => document.elementsFromPoint(e.clientX, e.clientY).map((el) => (el as HTMLElement).closest<HTMLElement>('[data-item]')?.dataset.item).find((id) => id && now.current.get(id)?.kind !== 'line')
  const down = (e: PointerEvent) => {
    if ((e.target as Element).closest('[data-ui], textarea, a')) return
    touches.current.set(e.pointerId, [e.clientX, e.clientY])
    box.current!.setPointerCapture(e.pointerId)
    if (touches.current.size === 2) {
      // 2本指: 拡大縮小と移動。始めていた操作は取り消す。
      const d = drag.current
      if (d && 'before' in d) { put(new Map([...now.current, ...d.before])); hold(false) }
      drag.current = null
      const [a, b] = [...touches.current.values()]
      pinch.current = { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], view }
      return
    }
    const el = e.target as Element
    const id = el.closest<HTMLElement>('[data-item]')?.dataset.item
    if (editing && id !== editing) setEditing(null)
    const start = { sx: e.clientX, sy: e.clientY }
    if (tool === 'hand' || e.button === 1 || !id) {
      if (!e.shiftKey && tool !== 'hand') setSelected([])
      if (tool === 'line') setFrom(null)
      drag.current = { mode: 'pan', ...start, view }
      return
    }
    const item = now.current.get(id)
    if (!item) return
    if (tool === 'line' || el.closest('[data-link]')) {
      if (item.kind === 'line') return
      if (tool === 'line' && from && from !== id) { connect(from, id); setFrom(null); return }
      setFrom(id)
      drag.current = { mode: 'link', from: id }
      return
    }
    if (el.closest('[data-size]')) {
      drag.current = { mode: 'size', ...start, id, before: new Map([[id, item]]) }
      hold(true)
      return
    }
    const sel = e.shiftKey ? (selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]) : selected.includes(id) ? selected : [id]
    setSelected(sel)
    if (item.kind === 'line') return
    // 囲みを動かすと、中に入っている部品も一緒に動く
    const ids = new Set(sel.filter((x) => { const i = now.current.get(x); return i && i.kind !== 'line' }))
    for (const x of [...ids]) { const f = now.current.get(x)!; if (f.kind === 'frame') for (const i of now.current.values()) if (i.kind !== 'line' && inside(f, i)) ids.add(i.id) }
    drag.current = { mode: 'move', ...start, ids: [...ids], before: new Map([...ids].map((x) => [x, now.current.get(x)!])), moved: false }
    hold(true)
  }
  const move = (e: PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, [e.clientX, e.clientY])
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()]
      const { dist, mid, view: v } = pinch.current
      const r = box.current!.getBoundingClientRect()
      const k = clamp((v.k * Math.hypot(a[0] - b[0], a[1] - b[1])) / dist, 0.2, 2.5)
      const mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top
      setView({ k, x: mx - ((mid[0] - r.left - v.x) * k) / v.k, y: my - ((mid[1] - r.top - v.y) * k) / v.k })
      return
    }
    const d = drag.current
    if (from) setAim(point(e))
    if (!d) return
    if (d.mode === 'pan') setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy })
    if (d.mode === 'move' || d.mode === 'size') {
      const dx = (e.clientX - d.sx) / view.k, dy = (e.clientY - d.sy) / view.k
      if (d.mode === 'move' && !d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
      const next = new Map(now.current)
      if (d.mode === 'move') {
        d.moved = true
        const gx = snap(dx), gy = snap(dy)
        for (const [id, i] of d.before) next.set(id, { ...i, x: clamp(i.x + gx, -90000, 90000), y: clamp(i.y + gy, -90000, 90000) })
      } else {
        const i = d.before.get(d.id)!
        next.set(d.id, { ...i, w: clamp(snap(i.w + dx), MIN_W, 5000), h: clamp(snap(i.h + dy), MIN_H, 5000) })
      }
      put(next)
    }
  }
  const up = (e: PointerEvent) => {
    touches.current.delete(e.pointerId)
    if (pinch.current) { if (touches.current.size < 2) pinch.current = null; return }
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'link') {
      const to = hit(e)
      if (to && to !== d.from) { connect(d.from, to); setFrom(null) }
      // 「線でつなぐ」では、1つ目を押したあとに2つ目を押してもつながる
      else if (tool !== 'line') setFrom(null)
      setAim(null)
    } else if (d.mode !== 'pan') {
      const changed: Change = new Map([...d.before].flatMap(([id, i]) => { const n = now.current.get(id); return n && (n.x !== i.x || n.y !== i.y || n.w !== i.w || n.h !== i.h) ? [[id, n]] : [] }))
      commit(changed, new Map([...now.current, ...d.before]))
      hold(false)
    }
  }
  const cancel = (e: PointerEvent) => {
    touches.current.delete(e.pointerId)
    pinch.current = null
    const d = drag.current
    drag.current = null
    if (d && 'before' in d) { put(new Map([...now.current, ...d.before])); hold(false) }
    setFrom(null)
  }
  // 押している間は操作を画面全体で受け取っているため、どの部品の上かは座標から調べる
  const twice = (e: MouseEvent) => {
    if (tool !== 'select' || (e.target as Element).closest('[data-ui], textarea, a')) return
    const id = hit(e)
    if (id) openItem(now.current.get(id)!)
    else if (!document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-item]')) add('text', null, point(e))
  }
  const keys = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('textarea, input, [data-ui]')) return
    const ctrl = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (ctrl && key === 'z') { e.preventDefault(); if (e.shiftKey) step(future, past); else step(past, future) }
    else if (ctrl && key === 'y') { e.preventDefault(); step(future, past) }
    else if (ctrl && key === 'a') { e.preventDefault(); setSelected(list.map((i) => i.id)) }
    else if (['Delete', 'Backspace'].includes(e.key) && selected.length) { e.preventDefault(); remove(selected) }
    else if (e.key === 'Escape') { setSelected([]); setFrom(null); setTool('select') }
    else if (e.key === 'Enter' && picked.length === 1) { e.preventDefault(); openItem(picked[0]) }
    else if (by && picked.some((i) => i.kind !== 'line')) { e.preventDefault(); patch(picked.filter((i) => i.kind !== 'line').map((i) => i.id), (i) => ({ x: i.x + by[0] * GRID, y: i.y + by[1] * GRID })) }
  }
  const linkOf = (i: BoardItem) => (i.kind === 'proposal' ? `/proposals/${i.ref_id}` : `/projects/${projectId}/specs/${i.ref_id}`)
  const docOf = (i: BoardItem) => (i.kind === 'proposal' ? proposals.find((p) => p.id === i.ref_id) : specs.find((s) => s.id === i.ref_id))
  const openItem = (i: BoardItem) => { if (i.ref_id) { if (docOf(i)) void nav(linkOf(i)) } else setEditing(i.id) }
  const finish = (i: BoardItem, body: string, height: number) => {
    setEditing(null)
    const cur = now.current.get(i.id)
    if (!cur) return
    if (!body.trim() && i.kind === 'text') return remove([i.id])
    // 書いた文章が収まるように、縦に広げる
    const h = i.kind === 'text' ? Math.max(cur.h, Math.ceil(height / GRID) * GRID) : cur.h
    if (body !== cur.body || h !== cur.h) patch([i.id], () => ({ body, h }))
  }

  const toolButton = (key: Tool, Icon: LucideIcon, label: string) => (
    <button type="button" title={label} aria-label={label} aria-pressed={tool === key} onClick={() => { setTool(key); setFrom(null); if (key === 'line') setSelected([]) }}
      className={cx('flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm whitespace-nowrap', tool === key ? 'bg-accent text-on-accent' : 'text-sub hover:bg-hover hover:text-ink')}><Icon size={18} />{key === 'line' && <span className="max-md:sr-only">{label}</span>}</button>
  )
  const insert = (Icon: LucideIcon, label: string, act: () => void) => <button type="button" title={label} onClick={act} className="flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm whitespace-nowrap text-sub hover:bg-hover hover:text-ink"><Icon size={18} /><span className="max-md:sr-only">{label}</span></button>
  const start = from ? items.get(from) : undefined
  const selLine = picked.length === 1 && picked[0].kind === 'line' ? picked[0] : null

  const card = (i: BoardItem) => {
    const on = selected.includes(i.id)
    const doc = i.ref_id ? docOf(i) : undefined
    const frame = i.kind === 'frame'
    const Icon = i.kind === 'proposal' ? FileText : BookOpen
    const name = i.ref_id ? (doc?.title ?? '表示できない資料') : i.body || (frame ? '囲み' : 'テキスト')
    return (
      <div key={i.id} data-item={i.id} data-kind={i.kind} role="group" tabIndex={0} aria-label={`${{ text: 'テキスト', frame: '囲み', proposal: '企画書', spec: '仕様書', line: '線' }[i.kind]}: ${name}`}
        onFocus={(e) => { if (e.target === e.currentTarget && e.target.matches(':focus-visible')) setSelected([i.id]) }}
        style={{ left: i.x, top: i.y, width: i.w, height: i.h }}
        className={cx('absolute rounded-md border outline-offset-2 select-none', frame ? 'border-2' : 'shadow-sm', COLORS[i.color][1], frame && i.color === 'plain' && 'bg-transparent!', (on || from === i.id) && 'outline-2 outline-accent-ink', tool === 'line' ? 'cursor-crosshair' : tool === 'hand' ? 'cursor-grab' : 'cursor-move')}>
        {editing === i.id ? <Edit item={i} done={finish} /> : i.ref_id ? (
          <div className="flex h-full items-start gap-2.5 overflow-hidden p-3">
            <Icon size={18} className="mt-0.5 shrink-0 text-sub" />
            <div className="min-w-0 flex-1"><div className="text-xs text-sub">{i.kind === 'proposal' ? '企画書' : '仕様書'}</div>
              {doc ? <div className="line-clamp-2 font-medium break-words">{doc.title}</div> : <span className="text-sub">削除されたか、閲覧できません</span>}
              {doc && 'status' in doc && i.h >= 104 && <div className="mt-1"><ProposalStatusTag status={doc.status} /></div>}</div>
            {doc && <Link data-ui to={linkOf(i)} draggable={false} title="開く" aria-label={`${doc.title}を開く`} className="-m-1 rounded-sm p-1 text-sub hover:bg-hover hover:text-ink"><SquareArrowOutUpRight size={16} /></Link>}
          </div>
        ) : frame ? <div className="truncate px-3 py-1.5 font-bold">{i.body || <span className="font-normal text-sub">名前なし</span>}</div>
          : <div className="size-full overflow-hidden p-3 break-words whitespace-pre-wrap">{i.body ? <LinkText>{i.body}</LinkText> : <span className="text-sub">ダブルクリックで入力</span>}</div>}
        {on && picked.length === 1 && editing !== i.id && <>
          <span data-link title="ここからドラッグして、ほかの部品とつなぐ" className="absolute top-1/2 -right-3 flex size-6 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 border-surface bg-accent-ink text-surface max-md:-right-4 max-md:size-8"><Plus size={14} /></span>
          <span data-size title="大きさを変える" className="absolute -right-2 -bottom-2 size-4 cursor-nwse-resize rounded-sm border-2 border-accent-ink bg-surface max-md:-right-3 max-md:-bottom-3 max-md:size-6" />
        </>}
      </div>
    )
  }
  return (
    <div className={cx('relative overflow-hidden', onActivate ? 'h-[26rem]' : 'panel h-[calc(100dvh-11rem)] min-h-96 max-lg:h-[calc(100dvh-15rem)]')}>
      <div inert={!active} className={cx('contents', !active && '[&>[data-ui]]:hidden')}>
      <div ref={box} data-board tabIndex={-1} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onKeyDown={keys}
        onDoubleClick={twice}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.k}px ${24 * view.k}px`, backgroundImage: 'radial-gradient(var(--line) 1.2px, transparent 1.2px)' }}
        className={cx('absolute inset-0 touch-none overflow-hidden bg-muted outline-none', tool === 'line' ? 'cursor-crosshair' : 'cursor-grab')}>
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {frames.map(card)}
          <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width="1" height="1" aria-hidden={!lines.length}>
            <defs><marker id="board-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 8 4 0 8z" className="fill-sub" /></marker></defs>
            {lines.map((l) => {
              const a = items.get(l.from_id!), b = items.get(l.to_id!)
              if (!a || !b) return null
              const [x1, y1] = edge(a, b), [x2, y2] = edge(b, a)
              const on = selected.includes(l.id)
              return (
                <g key={l.id} data-item={l.id} className="pointer-events-auto cursor-pointer">
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={18 / view.k} />
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className={on ? 'stroke-accent-ink' : 'stroke-sub'} strokeWidth={on ? 3 : 2} markerEnd="url(#board-tip)" />
                </g>
              )
            })}
            {start && aim && <line x1={start.x + start.w / 2} y1={start.y + start.h / 2} x2={aim[0]} y2={aim[1]} className="stroke-accent-ink" strokeWidth={2} strokeDasharray="6 5" />}
          </svg>
          {cards.map(card)}
          {lines.map((l) => {
            const a = items.get(l.from_id!), b = items.get(l.to_id!)
            if (!a || !b || !l.body) return null
            const [x1, y1] = edge(a, b), [x2, y2] = edge(b, a)
            return <span key={l.id} data-item={l.id} style={{ left: (x1 + x2) / 2, top: (y1 + y2) / 2 }} className="absolute max-w-48 -translate-1/2 cursor-pointer truncate rounded-sm border border-line bg-surface px-1.5 text-xs leading-5 select-none">{l.body}</span>
          })}
        </div>
        {!list.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sub"><p>上のボタンで、テキスト、囲み、企画書、仕様書を置けます。<br />何もない場所をダブルクリックしても、テキストを追加できます。</p></div>}
      </div>
      <div data-ui role="toolbar" aria-label="ホワイトボードの道具" className="absolute top-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-sm">
        {toolButton('select', MousePointer2, '選ぶ・動かす')}{toolButton('hand', Hand, '表示する場所を動かす')}{toolButton('line', Spline, '線でつなぐ')}
        <span className="mx-1 h-6 border-l border-line" />
        {insert(Type, 'テキスト', () => add('text'))}{insert(SquareDashed, '囲み', () => add('frame'))}{insert(FilePlus2, '企画書・仕様書', () => setPicking(true))}
        <span className="mx-1 h-6 border-l border-line" />
        <IconButton icon={Undo2} label="元に戻す" disabled={!past.current.length} onClick={() => step(past, future)} />
        <IconButton icon={Redo2} label="やり直す" disabled={!future.current.length} onClick={() => step(future, past)} />
      </div>
      {tool === 'line' && <p data-ui role="status" className="pointer-events-none absolute top-16 left-3 rounded-md border border-line bg-surface px-3 py-1.5 text-xs shadow-sm max-md:top-26">{from ? 'つなぐ相手を選んでください' : 'つなぎ始める部品を選んでください'}</p>}
      {picked.length > 0 && !editing && (
        <div data-ui role="toolbar" aria-label="選んだ部品" className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 shadow-sm max-md:bottom-14">
          {!selLine && (Object.entries(COLORS) as [BoardColor, [string, string]][]).map(([c, [name, look]]) => (
            <button key={c} type="button" title={name} aria-label={`色: ${name}`} aria-pressed={picked.every((i) => i.color === c)} onClick={() => patch(picked.filter((i) => i.kind !== 'line').map((i) => i.id), () => ({ color: c }))}
              className="flex size-9 items-center justify-center rounded-md hover:bg-hover"><span className={cx('size-6 rounded-full border-2', look, picked.every((i) => i.color === c) && 'outline-2 outline-offset-1 outline-ink')} style={c === 'plain' ? undefined : { backgroundColor: 'color-mix(in srgb, var(--tone) 35%, var(--surface))' }} /></button>
          ))}
          {selLine && <input key={selLine.id} aria-label="線の説明" placeholder="線の説明" className="input w-44!" maxLength={100} defaultValue={selLine.body} onBlur={(e) => { if (e.target.value !== now.current.get(selLine.id)?.body) patch([selLine.id], () => ({ body: e.target.value })) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} />}
          {picked.length === 1 && !selLine && <Button small variant="ghost" onClick={() => openItem(picked[0])}>{picked[0].ref_id ? '開く' : '文字を編集'}</Button>}
          <IconButton icon={Trash2} label="選んだ部品を消す" onClick={() => remove(selected)} />
        </div>
      )}
      <div data-ui className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-sm">
        <span role="status" className="px-2 text-xs text-sub">{state === 'saved' ? '保存済み' : state === 'saving' ? '保存中' : <button type="button" className="text-danger underline" onClick={() => void save()}>保存できません。再送する</button>}</span>
        <IconButton icon={Minus} label="縮小" onClick={() => zoom(1 / 1.25)} />
        <button type="button" title="100%に戻す" className="w-12 text-center text-xs tabular-nums hover:underline" onClick={() => zoom(1 / view.k)}>{Math.round(view.k * 100)}%</button>
        <IconButton icon={Plus} label="拡大" onClick={() => zoom(1.25)} />
        <IconButton icon={Maximize} label="全体を表示" onClick={fitAll} />
      </div>
      {picking && <Picker projectId={projectId} used={new Set(list.flatMap((i) => i.ref_id ?? []))} onClose={() => setPicking(false)} onPick={(kind, id) => { setPicking(false); add(kind, id) }} />}
      </div>
      {!active && <button type="button" onClick={onActivate} className="group absolute inset-0 flex cursor-pointer items-end justify-end p-3 focus-visible:-outline-offset-2"><span className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-sm shadow-sm group-hover:bg-hover"><Pencil size={15} />ここで編集する</span></button>}
    </div>
  )
}

function Edit({ item, done }: { item: BoardItem; done: (i: BoardItem, body: string, height: number) => void }) {
  const [text, setText] = useState(item.body)
  const ref = useRef<HTMLTextAreaElement>(null)
  const value = useRef(text)
  value.current = text
  const save = useRef(done)
  save.current = done
  const cancelled = useRef(false)
  useEffect(() => { const el = ref.current!; el.focus(); el.setSelectionRange(el.value.length, el.value.length) }, [])
  const end = () => { if (!cancelled.current) { cancelled.current = true; save.current(item, value.current, ref.current ? ref.current.scrollHeight + 2 : 0) } }
  return (
    <textarea ref={ref} aria-label={item.kind === 'frame' ? '囲みの名前' : 'テキスト'} value={text} maxLength={item.kind === 'frame' ? 100 : 5000} onChange={(e) => setText(item.kind === 'frame' ? e.target.value.replace(/\n/g, '') : e.target.value)} onBlur={end}
      onKeyDown={(e) => { e.stopPropagation(); if (e.nativeEvent.isComposing) return; if (e.key === 'Escape' || (e.key === 'Enter' && (item.kind === 'frame' || e.ctrlKey))) { e.preventDefault(); end() } }}
      className={cx('block w-full resize-none bg-surface outline-none', item.kind === 'frame' ? 'h-9 px-3 py-1.5 font-bold' : 'field-sizing-content min-h-full p-3')} />
  )
}

function Picker({ projectId, used, onClose, onPick }: { projectId: string; used: Set<string>; onClose: () => void; onPick: (kind: 'proposal' | 'spec', id: string) => void }) {
  const [q, setQ] = useState('')
  const word = q.trim().toLowerCase()
  const proposals = (useProposals().data ?? []).filter((p) => p.project_id === projectId || !p.project_id)
  const specs = (useSpecs().data ?? []).filter((s) => s.project_id === projectId)
  const group = (kind: 'proposal' | 'spec', name: string, Icon: LucideIcon, rows: { id: string; title: string }[]) => {
    const shown = rows.filter((r) => r.title.toLowerCase().includes(word))
    return (
      <section><h3 className="mb-1.5 text-sm font-bold">{name}</h3>
        {!shown.length ? <div className="rounded-md border border-line"><Empty>{rows.length ? '一致するものがありません。' : `このプロジェクトの${name}はまだありません。`}</Empty></div> : <ul className="divide-y divide-line rounded-md border border-line">{shown.map((r) => (
          <li key={r.id}><button type="button" className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-muted" onClick={() => onPick(kind, r.id)}><Icon size={16} className="shrink-0 text-sub" /><span className="min-w-0 flex-1 truncate">{r.title}</span>{used.has(r.id) && <span className="text-xs text-sub">配置済み</span>}</button></li>
        ))}</ul>}
      </section>
    )
  }
  return (
    <Modal title="企画書・仕様書を置く" onClose={onClose}>
      <div className="space-y-4"><SearchBox label="名前で検索" value={q} onChange={setQ} />{group('proposal', '企画書', FileText, proposals)}{group('spec', '仕様書', BookOpen, specs)}</div>
    </Modal>
  )
}
