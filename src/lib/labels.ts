import type { AccountStatus, EventType, Priority, ProjectStatus, ProposalStatus, TaskStatus } from './types'

export const FIELDS = [
  { id: 'planning', name: '企画' },
  { id: 'sound', name: 'サウンド' },
  { id: 'design', name: 'デザイン' },
  { id: 'pr', name: '広報' },
  { id: 'editing', name: '編集' },
] as const
export const fieldName = (id: string | null) => FIELDS.find((f) => f.id === id)?.name ?? id ?? ''

export const TASK_STATUS: Record<TaskStatus, string> = {
  todo: '未着手', in_progress: '実行中', review: '確認待ち', fixing: '修正中', done: '完了',
}
export const PRIORITY: Record<Priority, string> = { urgent: '緊急', high: '高', normal: '通常', low: '低' }
export const PRIORITY_ORDER: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
export const PROJECT_STATUS: Record<ProjectStatus, string> = {
  planning: '企画段階', preparing: '開発準備中', developing: '開発中', testing: 'テスト中',
  release_prep: 'リリース準備中', released: 'リリース済み', paused: '一時停止', cancelled: '中止',
}
export const PROPOSAL_STATUS: Record<ProposalStatus, string> = {
  draft: '下書き', submitted: '提出済み', reviewing: '確認中', revision_requested: '修正依頼',
  approved: '承認済み', rejected: '却下',
}
export const EVENT_TYPE: Record<EventType, string> = { production: '制作イベント', meeting: '会議・打ち合わせ', other: 'その他' }
export const ACCOUNT_STATUS: Record<AccountStatus, string> = { active: '有効', suspended: '停止中', deleted: '削除済み' }

export const PROPOSAL_SECTIONS: { key: string; label: string; hint: string }[] = [
  { key: 'overview', label: '企画の概要', hint: '何をする企画かを2〜3文で' },
  { key: 'purpose', label: '企画の目的', hint: 'この企画で達成したいこと' },
  { key: 'background', label: '制作背景・理由', hint: 'なぜ今、この企画が必要か' },
  { key: 'target', label: 'ターゲット層', hint: '年齢層、好み、遊ぶ環境など' },
  { key: 'concept', label: 'コンセプト', hint: '企画の軸になる考え方' },
  { key: 'details', label: '具体的な内容', hint: '仕様、構成、流れなど' },
  { key: 'people', label: '必要な人員', hint: '役割と人数' },
  { key: 'materials', label: '必要な素材・機材', hint: '画像、音源、ソフト、機材など' },
  { key: 'schedule', label: '制作スケジュール', hint: '開始、主な節目、完成の時期' },
  { key: 'budget', label: '予算・費用', hint: '項目ごとの金額と合計' },
  { key: 'outcome', label: '期待される成果', hint: '数値目標や得られる効果' },
  { key: 'risks', label: '想定される問題点', hint: '起こりうる問題と対策' },
  { key: 'notes', label: 'その他・備考', hint: '補足、参考資料など' },
]

const DATA_LABEL: Record<string, string> = {
  title: '名称', description: '詳細説明', field: '担当分野', status: 'ステータス', priority: '優先度', start_date: '開始日',
  due_date: '締め切り', assignees: '担当者', dependencies: '前提タスク', name: '名前', summary: '概要', genre: 'ジャンル',
  platforms: '対応プラットフォーム', project_status: 'ステータス', release_date: 'リリース予定日', image: '画像', leads: '責任者',
  members: '参加メンバー', event_type: '種類', all_day: '終日', starts_at: '開始', ends_at: '終了', attendees: '参加者',
  proposal_status: 'ステータス', comment: 'コメント', project: 'プロジェクト', member_title: '役職・役割', role: '権限',
  account_status: 'アカウント状態', login_id: 'ログインID', fields: '担当分野', projects: '参加プロジェクト',
  backup_exported_at: 'バックアップの作成日時',
  ...Object.fromEntries(PROPOSAL_SECTIONS.map((s) => [s.key, s.label])),
}
const VALUE_LABEL: Record<string, Record<string, string>> = {
  status: TASK_STATUS, priority: PRIORITY, project_status: PROJECT_STATUS, proposal_status: PROPOSAL_STATUS,
  event_type: EVENT_TYPE, account_status: ACCOUNT_STATUS, role: { admin: '代表者', member: '一般メンバー' },
}
export const dataLabel = (key: string) => DATA_LABEL[key] ?? key
export function dataValue(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '未設定'
  if (Array.isArray(v)) return v.length ? v.join('、') : 'なし'
  if (typeof v === 'boolean') return v ? 'あり' : 'なし'
  const s = String(v)
  if (/_at$/.test(key)) return new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' })
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.replaceAll('-', '/')
  return VALUE_LABEL[key]?.[s] ?? s
}
export const ENTITY: Record<string, string> = {
  task: 'タスク', proposal: '企画書', project: 'プロジェクト', member: 'メンバー', event: '予定', system: 'システム',
}
export const ACTION: Record<string, string> = {
  created: '作成', updated: '編集', deleted: '削除', restored: '復元', purged: '完全削除', status_changed: 'ステータス変更',
  assignees_changed: '担当者変更', due_changed: '締め切り変更', approved: '承認', rejected: '却下', revision_requested: '修正依頼',
  password_reset: 'パスワード再発行', exported: 'データ出力', imported: 'データ復元',
}
export const actionLabel = (type: string, action: string) =>
  type === 'member' && action === 'created' ? '追加' : (ACTION[action] ?? action)
