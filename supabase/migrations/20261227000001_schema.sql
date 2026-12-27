-- スタジオ業務管理システム: テーブル定義
-- すべてのテーブルで RLS を有効にする。ポリシーは 0002、トリガーは 0003 を参照。

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.app_role as enum ('admin', 'member');
create type public.account_status as enum ('active', 'suspended', 'deleted');
create type public.project_role as enum ('lead', 'member');
create type public.project_status as enum
  ('planning', 'preparing', 'developing', 'testing', 'release_prep', 'released', 'paused', 'cancelled');
create type public.task_status as enum ('todo', 'in_progress', 'review', 'fixing', 'done');
create type public.task_priority as enum ('low', 'normal', 'high', 'urgent');
create type public.event_type as enum ('production', 'meeting', 'other');
create type public.proposal_status as enum
  ('draft', 'submitted', 'reviewing', 'revision_requested', 'approved', 'rejected');

-- メンバー -----------------------------------------------------------------
-- id は auth.users.id と同じ値。アカウント削除後も履歴の氏名を残すため外部キーは張らない。
create table public.profiles (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  title text not null default '' check (char_length(title) <= 60),
  role public.app_role not null default 'member',
  status public.account_status not null default 'active',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.member_accounts (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  login_id text not null unique check (login_id ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  must_change_password boolean not null default true
);

create table public.fields (
  id text primary key check (id ~ '^[a-z_]{2,30}$'),
  name text not null unique,
  sort_order integer not null
);
insert into public.fields (id, name, sort_order) values
  ('planning', '企画', 1), ('sound', 'サウンド', 2), ('design', 'デザイン', 3),
  ('pr', '広報', 4), ('editing', '編集', 5);

create table public.member_fields (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  field_id text not null references public.fields (id),
  primary key (profile_id, field_id)
);

-- プロジェクト ---------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  summary text not null default '' check (char_length(summary) <= 5000),
  genre text not null default '' check (char_length(genre) <= 100),
  platforms text[] not null default '{}' check (cardinality(platforms) <= 20),
  image_path text check (char_length(image_path) <= 300),
  status public.project_status not null default 'planning',
  start_date date,
  release_date date,
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (start_date is null or release_date is null or start_date <= release_date)
);

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role public.project_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (project_id, profile_id)
);
create index project_members_profile_idx on public.project_members (profile_id);

-- タスク -------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  field_id text not null references public.fields (id),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 20000),
  status public.task_status not null default 'todo',
  priority public.task_priority not null default 'normal',
  start_date date,
  due_date date,
  completed_at timestamptz,
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, project_id),
  check (start_date is null or due_date is null or start_date <= due_date)
);
create index tasks_project_idx on public.tasks (project_id, field_id, status) where deleted_at is null;
create index tasks_due_idx on public.tasks (due_date) where deleted_at is null and status <> 'done';
create index tasks_created_by_idx on public.tasks (created_by);

-- 担当者は参加メンバーに限る。参加を外すと担当も外れる。
create table public.task_assignees (
  task_id uuid not null,
  project_id uuid not null,
  profile_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (task_id, profile_id),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade,
  foreign key (project_id, profile_id) references public.project_members (project_id, profile_id) on delete cascade
);
create index task_assignees_profile_idx on public.task_assignees (profile_id);
create index task_assignees_member_idx on public.task_assignees (project_id, profile_id);

-- 前提タスク(depends_on_id)と後続タスク(task_id)は同じプロジェクトに限る。
create table public.task_dependencies (
  task_id uuid not null,
  depends_on_id uuid not null,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on_id),
  check (task_id <> depends_on_id),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade,
  foreign key (depends_on_id, project_id) references public.tasks (id, project_id) on delete cascade
);
create index task_dependencies_depends_idx on public.task_dependencies (depends_on_id);
create index task_dependencies_project_idx on public.task_dependencies (project_id);

-- 予定 --------------------------------------------------------------------
-- project_id が空の予定はスタジオ全体の予定。
create table public.events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects (id) on delete cascade,
  field_id text references public.fields (id),
  type public.event_type not null default 'other',
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 10000),
  all_day boolean not null default true,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (starts_at <= ends_at)
);
create index events_range_idx on public.events (starts_at, ends_at) where deleted_at is null;
create index events_project_idx on public.events (project_id);

create table public.event_attendees (
  event_id uuid not null references public.events (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  primary key (event_id, profile_id)
);
create index event_attendees_profile_idx on public.event_attendees (profile_id);

-- 企画書 -------------------------------------------------------------------
-- project_id が空の企画書は、まだプロジェクトになっていない新規企画。
create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  content jsonb not null default '{}',
  status public.proposal_status not null default 'draft',
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  deleted_at timestamptz,
  check (jsonb_typeof(content) = 'object'),
  check (octet_length(content::text) <= 400000)
);
create index proposals_project_idx on public.proposals (project_id) where deleted_at is null;
create index proposals_author_idx on public.proposals (created_by);

create table public.proposal_versions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals (id) on delete cascade,
  version_no integer not null,
  title text not null,
  content jsonb not null,
  status public.proposal_status not null,
  edited_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (proposal_id, version_no)
);

create table public.proposal_reviews (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals (id) on delete cascade,
  reviewer_id uuid references public.profiles (id),
  action public.proposal_status not null
    check (action in ('reviewing', 'revision_requested', 'approved', 'rejected')),
  comment text not null default '' check (char_length(comment) <= 5000),
  created_at timestamptz not null default now()
);
create index proposal_reviews_proposal_idx on public.proposal_reviews (proposal_id, created_at);

-- 通知 --------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  task_id uuid references public.tasks (id) on delete cascade,
  proposal_id uuid references public.proposals (id) on delete cascade,
  project_id uuid references public.projects (id) on delete cascade,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (profile_id, dedupe_key)
);
create index notifications_profile_idx on public.notifications (profile_id, created_at desc);
create index notifications_unread_idx on public.notifications (profile_id) where read_at is null;

-- 活動履歴 ------------------------------------------------------------------
-- 対象が完全削除されても履歴は残すため、対象への外部キーは張らず名称を控える。
create table public.activity_logs (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor_id uuid references public.profiles (id),
  actor_name text not null default '',
  project_id uuid,
  project_name text,
  entity_type text not null
    check (entity_type in ('task', 'proposal', 'project', 'member', 'event', 'system')),
  entity_id uuid,
  entity_label text not null default '',
  action text not null,
  before_data jsonb,
  after_data jsonb
);
create index activity_logs_created_idx on public.activity_logs (created_at desc);
create index activity_logs_project_idx on public.activity_logs (project_id, created_at desc);
create index activity_logs_actor_idx on public.activity_logs (actor_id, created_at desc);
create index activity_logs_entity_idx on public.activity_logs (entity_id, created_at desc);
