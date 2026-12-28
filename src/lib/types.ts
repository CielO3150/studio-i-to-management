export type Role = 'admin' | 'member'
export type AccountStatus = 'active' | 'suspended' | 'deleted'
export type ProjectRole = 'lead' | 'member'
export type ProjectStatus =
  | 'planning' | 'preparing' | 'developing' | 'testing' | 'release_prep' | 'released' | 'paused' | 'cancelled'
export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'fixing' | 'done'
export type Priority = 'low' | 'normal' | 'high' | 'urgent'
export type EventType = 'production' | 'meeting' | 'other'
export type ProposalStatus = 'draft' | 'submitted' | 'reviewing' | 'revision_requested' | 'approved' | 'rejected'

export interface Profile {
  id: string
  name: string
  title: string
  role: Role
  status: AccountStatus
  avatar_path: string | null
  version: number
  created_at: string
  member_fields: { field_id: string }[]
}
export interface FieldRow { id: string; name: string; icon: string | null }
export interface Project {
  id: string
  name: string
  summary: string
  genre: string
  platforms: string[]
  image_path: string | null
  status: ProjectStatus
  start_date: string | null
  release_date: string | null
  version: number
  created_at: string
  updated_at: string
  project_members: { profile_id: string; role: ProjectRole }[]
}
export interface Task {
  id: string
  project_id: string
  field_id: string
  title: string
  status: TaskStatus
  priority: Priority
  start_date: string | null
  due_date: string | null
  completed_at: string | null
  version: number
  created_by: string | null
  created_at: string
  updated_at: string
  assignees: { profile_id: string }[]
  deps: { depends_on_id: string }[]
  surveys: { survey_id: string }[]
}
export interface CalendarEvent {
  id: string
  project_id: string | null
  field_id: string | null
  type: EventType
  title: string
  description: string
  all_day: boolean
  starts_at: string
  ends_at: string
  version: number
  created_by: string | null
  event_attendees: { profile_id: string }[]
}
export interface Proposal {
  id: string
  project_id: string | null
  title: string
  status: ProposalStatus
  files: SpecFile[]
  version: number
  created_by: string | null
  created_at: string
  updated_at: string
}
export type ProposalContent = Record<string, string>
export interface ProposalDetail extends Proposal {
  content: ProposalContent
  proposal_versions: { id: string; version_no: number; title: string; content: ProposalContent; edited_by: string | null; created_at: string }[]
  proposal_reviews: { id: string; reviewer_id: string | null; action: ProposalStatus; comment: string; created_at: string }[]
}
export interface SpecFile { path: string; name: string; size: number }
export interface Spec {
  id: string
  project_id: string
  title: string
  files: SpecFile[]
  version: number
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}
export interface SpecDetail extends Spec {
  body: string
  spec_versions: { id: string; version_no: number; title: string; body: string; edited_by: string | null; created_at: string }[]
}
export interface Note {
  id: string
  project_id: string
  body: string
  version: number
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}
export type BoardKind = 'text' | 'frame' | 'proposal' | 'spec' | 'line'
export type BoardColor = 'plain' | 'yellow' | 'blue' | 'green' | 'red' | 'purple'
export interface BoardItem {
  id: string
  kind: BoardKind
  x: number
  y: number
  w: number
  h: number
  body: string
  color: BoardColor
  ref_id: string | null
  from_id: string | null
  to_id: string | null
}
export interface Question { id: string; section: string; text: string }
export interface Survey {
  id: string
  project_id: string
  title: string
  description: string
  questions: Question[]
  closed: boolean
  version: number
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}
export type Mark = 'ok' | 'partial' | 'ng' | 'unchecked'
/** checked は答える人が自分で使う確認用の印で、集計には含めない */
export interface Answer { question_id: string; profile_id: string; checked: boolean; mark: Mark | ''; note: string; updated_at: string }
export interface Notification {
  id: string
  type: string
  title: string
  body: string
  task_id: string | null
  event_id: string | null
  project_id: string | null
  read_at: string | null
  created_at: string
}
export interface Activity {
  id: number
  created_at: string
  actor_id: string | null
  actor_name: string
  project_id: string | null
  project_name: string | null
  entity_type: 'task' | 'proposal' | 'project' | 'member' | 'event' | 'spec' | 'field' | 'note' | 'board' | 'survey' | 'system'
  entity_id: string | null
  entity_label: string
  action: string
  before_data: Record<string, unknown> | null
  after_data: Record<string, unknown> | null
}
