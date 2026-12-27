-- 1.2.0: プロジェクトのメモ、ホワイトボード、アンケート、企画書の添付、担当分野の絵柄、容量の表示
-- 既存のデータは変更しない。1.1 の画面もそのまま動く。

-- テーブル ===================================================================
alter table public.fields add column icon text check (icon ~ '^[a-z]{2,20}$');
update public.fields set icon = case
    when id = 'planning' then 'idea' when id = 'sound' then 'music' when id = 'design' then 'palette'
    when id = 'pr' then 'megaphone' when id = 'editing' then 'scissors'
    when name ~* '(デバッ[クグ]|debug|テスト|検証)' then 'bug'
    when name ~* '(プログラ|program|コード|実装|開発)' then 'code' end;

-- files: [{"path": "<登録した人のID>/<ファイル>", "name": "元のファイル名", "size": バイト数}]
alter table public.proposals add column files jsonb not null default '[]'
  check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 10);

create table public.project_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 10000),
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index project_notes_project_idx on public.project_notes (project_id) where deleted_at is null;

-- ホワイトボード。1行が1つの部品で、線(line)は両端の部品を from_id と to_id で指す。
create table public.board_items (
  id uuid primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  kind text not null check (kind in ('text', 'frame', 'proposal', 'spec', 'line')),
  x real not null default 0 check (x between -100000 and 100000),
  y real not null default 0 check (y between -100000 and 100000),
  w real not null default 0 check (w between 0 and 20000),
  h real not null default 0 check (h between 0 and 20000),
  body text not null default '' check (char_length(body) <= 5000),
  color text not null default 'plain' check (color in ('plain', 'yellow', 'blue', 'green', 'red', 'purple')),
  ref_id uuid,
  from_id uuid references public.board_items (id) on delete cascade,
  to_id uuid references public.board_items (id) on delete cascade,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  check ((kind = 'line') = (from_id is not null and to_id is not null)),
  check ((kind in ('proposal', 'spec')) = (ref_id is not null))
);
create index board_items_project_idx on public.board_items (project_id);
create index board_items_from_idx on public.board_items (from_id);
create index board_items_to_idx on public.board_items (to_id);

-- questions: [{"id": "q1", "section": "見出し", "text": "質問"}]
create table public.surveys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 10000),
  questions jsonb not null default '[]' check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 300),
  closed boolean not null default false,
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index surveys_project_idx on public.surveys (project_id) where deleted_at is null;

-- 1人が1つの質問に付けた印とメモ
create table public.survey_answers (
  survey_id uuid not null references public.surveys (id) on delete cascade,
  question_id text not null check (question_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  profile_id uuid not null references public.profiles (id),
  checked boolean not null default false,
  note text not null default '' check (char_length(note) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (survey_id, question_id, profile_id)
);

alter table public.activity_logs drop constraint activity_logs_entity_type_check;
alter table public.activity_logs add constraint activity_logs_entity_type_check
  check (entity_type in ('task', 'proposal', 'project', 'member', 'event', 'spec', 'field', 'note', 'board', 'survey', 'system'));

-- 閲覧の権限 =================================================================
revoke all on public.project_notes, public.board_items, public.surveys, public.survey_answers from anon, authenticated;
grant select on public.project_notes, public.board_items, public.surveys, public.survey_answers to authenticated;
grant all on public.project_notes, public.board_items, public.surveys, public.survey_answers to service_role;
alter table public.project_notes enable row level security;
alter table public.board_items enable row level security;
alter table public.surveys enable row level security;
alter table public.survey_answers enable row level security;
create policy "参加プロジェクトのメモを閲覧できる" on public.project_notes
  for select to authenticated
  using (project_id in (select private.visible_project_ids()) and (deleted_at is null or (select private.is_admin())));
create policy "参加プロジェクトのボードを閲覧できる" on public.board_items
  for select to authenticated using (project_id in (select private.visible_project_ids()));
create policy "参加プロジェクトのアンケートを閲覧できる" on public.surveys
  for select to authenticated
  using (project_id in (select private.visible_project_ids()) and (deleted_at is null or (select private.is_admin())));
create policy "見えるアンケートの回答を閲覧できる" on public.survey_answers
  for select to authenticated using (survey_id in (select id from public.surveys));

-- Storage: 企画書の添付は <登録した人のID>/<ファイル>。企画書のプロジェクトが変わっても場所は変わらない。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('proposal-files', 'proposal-files', false, 20971520, null) on conflict (id) do nothing;
create function private.proposal_file_visible(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists (select 1 from public.proposals p
    where p.files @> jsonb_build_array(jsonb_build_object('path', p_name))
      and (private.is_admin() or (p.deleted_at is null
        and (private.can_view_project(p.project_id) or (p.project_id is null and p.created_by = auth.uid())))))
$$;
create function private.proposal_file_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.proposals p where p.files @> jsonb_build_array(jsonb_build_object('path', p_name)))
$$;
create policy "見える企画書の添付を閲覧できる" on storage.objects
  for select to authenticated
  using (bucket_id = 'proposal-files' and (select private.is_active())
    and (private.path_project(name) = (select auth.uid()) or (select private.is_admin()) or private.proposal_file_visible(name)));
create policy "自分の場所に企画書の添付を登録できる" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'proposal-files' and (select private.is_active()) and private.path_project(name) = (select auth.uid()));
create policy "使われていない企画書の添付を削除できる" on storage.objects
  for delete to authenticated
  using (bucket_id = 'proposal-files' and (select private.is_active())
    and (private.path_project(name) = (select auth.uid()) or (select private.is_admin())) and not private.proposal_file_in_use(name));

-- 担当分野の絵柄 ===============================================================
drop function public.save_field(text, text);
create or replace function public.save_field(p_id text, p_name text, p_icon text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare f public.fields; old text; n text := btrim(coalesce(p_name, ''));
begin
  perform private.require_admin();
  perform pg_advisory_xact_lock(hashtextextended('fields', 0));
  if char_length(n) not between 1 and 20 then perform private.fail(422, '分野の名前は1〜20文字で入力してください。'); end if;
  if exists (select 1 from public.fields where name = n and id is distinct from p_id) then
    perform private.fail(422, '同じ名前の分野がすでにあります。');
  end if;
  if p_id is null then
    if (select count(*) from public.fields) >= 30 then perform private.fail(422, '担当分野は30個まで登録できます。'); end if;
    insert into public.fields (id, name, icon, sort_order)
      values ('f_' || translate(left(replace(gen_random_uuid()::text, '-', ''), 16), '0123456789', 'ghijklmnop'), n, p_icon,
        (select coalesce(max(sort_order), 0) + 1 from public.fields)) returning * into f;
    perform private.log(null, 'field', null, n, 'created');
  else
    select name into old from public.fields where id = p_id for no key update;
    if not found then perform private.fail(404, '担当分野が見つかりません。'); end if;
    -- p_icon を省いた呼び出し(1.1 の画面)では、絵柄を変えない
    update public.fields set name = n, icon = coalesce(p_icon, icon) where id = p_id returning * into f;
    if old <> n then
      perform private.log(null, 'field', null, n, 'updated', jsonb_build_object('name', old), jsonb_build_object('name', n));
    end if;
  end if;
  perform private.signal(null, 'field', null);
  return f.id;
end $$;

-- 企画書の添付 ===============================================================
create or replace function public.save_proposal(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active(); r public.proposals; is_new boolean := p_id is null; old public.proposals;
  allowed text[] := array['overview', 'purpose', 'background', 'target', 'concept', 'details', 'people', 'materials',
    'schedule', 'budget', 'outcome', 'risks', 'notes'];
  before jsonb; after jsonb;
begin
  if is_new then
    r.id := gen_random_uuid(); r.version := 0; r.created_by := me; r.created_at := now(); r.status := 'draft'; r.content := '{}'; r.files := '[]';
  else
    r := private.get_proposal(p_id);
    if not (private.is_admin() or (r.created_by = me and r.status in ('draft', 'revision_requested'))) then
      perform private.fail(403, '企画書を編集できるのは、下書きまたは修正依頼中の作成者と、代表者です。');
    end if;
    perform private.check_version(r.version, p_version);
    old := r;
  end if;
  if p_data ? 'project_id' then r.project_id := nullif(p_data ->> 'project_id', '')::uuid; end if;
  if r.project_id is not null and not private.can_view_project(r.project_id) then
    perform private.fail(403, 'このプロジェクトの企画書を作成する権限がありません。');
  end if;
  if p_data ? 'title' then r.title := btrim(p_data ->> 'title'); end if;
  if coalesce(r.title, '') = '' then perform private.fail(422, '企画タイトルを入力してください。'); end if;
  if p_data ? 'content' then
    r.content := p_data -> 'content';
    if jsonb_typeof(r.content) <> 'object' or exists (
      select 1 from jsonb_each(r.content) c where c.key <> all (allowed) or jsonb_typeof(c.value) <> 'string') then
      perform private.fail(422, '企画書の入力形式が正しくありません。');
    end if;
  end if;
  if p_data ? 'files' then
    r.files := p_data -> 'files';
    if jsonb_typeof(r.files) <> 'array' or jsonb_array_length(r.files) > 10 or exists (
      select 1 from jsonb_array_elements(r.files) f where jsonb_typeof(f) <> 'object'
        or char_length(coalesce(f ->> 'name', '')) not between 1 and 255 or jsonb_typeof(f -> 'size') is distinct from 'number'
        -- 新しく付けられるのは、自分が登録したファイルだけ
        or not (coalesce(private.path_project(f ->> 'path') = me, false)
          or coalesce(old.files, '[]') @> jsonb_build_array(jsonb_build_object('path', f ->> 'path')))) then
      perform private.fail(422, '添付ファイルの情報が正しくありません。添付は10個までです。');
    end if;
  end if;
  r.version := r.version + 1; r.updated_at := now();
  if is_new then insert into public.proposals select r.*;
  else
    update public.proposals set project_id = r.project_id, title = r.title, content = r.content, files = r.files,
      version = r.version, updated_at = r.updated_at where id = r.id;
  end if;
  if is_new or (old.title, old.content) is distinct from (r.title, r.content) then
    insert into public.proposal_versions (proposal_id, version_no, title, content, status, edited_by)
    values (r.id, (select coalesce(max(version_no), 0) + 1 from public.proposal_versions where proposal_id = r.id),
      r.title, r.content, r.status, me);
  end if;
  if is_new then
    perform private.log(r.project_id, 'proposal', r.id, r.title, 'created');
  else
    before := old.content || jsonb_build_object('title', old.title,
      'files', coalesce((select jsonb_agg(f -> 'name') from jsonb_array_elements(old.files) f), '[]'),
      'project', (select name from public.projects where id = old.project_id));
    after := r.content || jsonb_build_object('title', r.title,
      'files', coalesce((select jsonb_agg(f -> 'name') from jsonb_array_elements(r.files) f), '[]'),
      'project', (select name from public.projects where id = r.project_id));
    if before is distinct from after then
      perform private.log(r.project_id, 'proposal', r.id, r.title, 'updated', private.diff(before, after), private.diff(after, before));
    end if;
    if old.project_id is distinct from r.project_id then perform private.signal_proposal(old); end if;
  end if;
  perform private.signal_proposal(r);
  return jsonb_build_object('id', r.id, 'version', r.version);
end $$;

create or replace function public.duplicate_proposal(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.proposals := private.get_proposal(p_id); copy uuid;
begin
  copy := (public.save_proposal(null, null, jsonb_build_object('project_id', r.project_id,
    'title', left(r.title, 190) || '（コピー）', 'content', r.content)) ->> 'id')::uuid;
  update public.proposals set files = r.files where id = copy;
  return copy;
end $$;

-- メモ =====================================================================
create function public.save_note(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); r public.project_notes; b text := btrim(coalesce(p_data ->> 'body', ''));
begin
  if b = '' then perform private.fail(422, 'メモの内容を入力してください。'); end if;
  if p_id is null then
    if not private.can_view_project((p_data ->> 'project_id')::uuid) then
      perform private.fail(403, 'このプロジェクトにメモを追加する権限がありません。');
    end if;
    insert into public.project_notes (project_id, body, created_by, updated_by)
      values ((p_data ->> 'project_id')::uuid, b, me, me) returning * into r;
    perform private.log(r.project_id, 'note', r.id, left(b, 40), 'created');
  else
    select * into r from public.project_notes where id = p_id and deleted_at is null for no key update;
    if not found or not private.can_view_project(r.project_id) then
      perform private.fail(404, 'メモが見つかりません。削除された可能性があります。');
    end if;
    perform private.check_version(r.version, p_version);
    if r.body is distinct from b then
      perform private.log(r.project_id, 'note', r.id, left(b, 40), 'updated',
        private.diff(jsonb_build_object('note_body', r.body), '{}'), private.diff(jsonb_build_object('note_body', b), '{}'));
    end if;
    update public.project_notes set body = b, version = version + 1, updated_by = me, updated_at = now()
      where id = p_id returning * into r;
  end if;
  perform private.signal(r.project_id, 'note', r.id);
  return jsonb_build_object('id', r.id, 'version', r.version);
end $$;

create function public.delete_note(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.project_notes;
begin
  perform private.require_active();
  select * into r from public.project_notes where id = p_id and deleted_at is null for no key update;
  if not found or not private.can_view_project(r.project_id) then perform private.fail(404, 'メモが見つかりません。'); end if;
  if not (r.created_by = auth.uid() or private.can_manage_project(r.project_id)) then
    perform private.fail(403, 'メモを削除できるのは、書いた人・プロジェクト責任者・代表者です。');
  end if;
  update public.project_notes set deleted_at = now(), version = version + 1 where id = p_id;
  perform private.log(r.project_id, 'note', r.id, left(r.body, 40), 'deleted');
  perform private.signal(r.project_id, 'note', r.id);
end $$;

-- ホワイトボード ==============================================================
-- 変えた部品だけを受け取る。別々の部品なら、同時に動かしても互いに上書きしない。
create function public.save_board(p_project uuid, p_items jsonb, p_deleted uuid[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active();
begin
  if not private.can_view_project(p_project) then perform private.fail(403, 'このプロジェクトのボードを編集する権限がありません。'); end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 1000 then
    perform private.fail(422, 'ボードの内容が正しくありません。');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('board:' || p_project, 0));
  if exists (select 1 from jsonb_populate_recordset(null::public.board_items, p_items) i
    join public.board_items b on b.id = i.id where b.project_id <> p_project) then
    perform private.fail(422, 'ボードの内容が正しくありません。');
  end if;
  -- 企画書と仕様書は、このプロジェクトのもの(企画書は、まだプロジェクトのない自分のものも)だけを置ける
  if exists (select 1 from jsonb_populate_recordset(null::public.board_items, p_items) i
    where not exists (select 1 from public.board_items b where b.id = i.id) and (
      (i.kind = 'spec' and not exists (select 1 from public.specs s where s.id = i.ref_id and s.project_id = p_project))
      or (i.kind = 'proposal' and not exists (select 1 from public.proposals p where p.id = i.ref_id
        and (p.project_id = p_project or (p.project_id is null and (p.created_by = me or private.is_admin()))))))) then
    perform private.fail(422, 'このプロジェクトの企画書か仕様書を選んでください。');
  end if;
  delete from public.board_items where project_id = p_project and id = any (coalesce(p_deleted, '{}'));
  insert into public.board_items (id, project_id, kind, x, y, w, h, body, color, ref_id, from_id, to_id, updated_by, updated_at)
    select i.id, p_project, i.kind, coalesce(i.x, 0), coalesce(i.y, 0), coalesce(i.w, 0), coalesce(i.h, 0), coalesce(i.body, ''),
      coalesce(i.color, 'plain'), i.ref_id, i.from_id, i.to_id, me, now()
    from jsonb_populate_recordset(null::public.board_items, p_items) i
    -- つなぐ相手がほかの人に消されていた線は作らない
    where i.kind <> 'line' or (select count(*) from (
      select id from public.board_items where project_id = p_project
      union select id from jsonb_populate_recordset(null::public.board_items, p_items)) k where k.id in (i.from_id, i.to_id)) = 2
    on conflict (id) do update set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, body = excluded.body,
      color = excluded.color, updated_by = me, updated_at = now();
  if (select count(*) from public.board_items where project_id = p_project) > 1000 then
    perform private.fail(422, 'ボードに置けるのは1000個までです。使わないものを消してください。');
  end if;
  -- 動かすたびに履歴が増えないよう、同じ人の編集は1時間に1回だけ記録する
  if not exists (select 1 from public.activity_logs where project_id = p_project and entity_type = 'board'
    and actor_id = me and created_at > now() - interval '1 hour') then
    perform private.log(p_project, 'board', p_project, 'ホワイトボード', 'updated');
  end if;
  perform private.signal(p_project, 'board', p_project);
end $$;

-- アンケート =================================================================
create function public.save_survey(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); s public.surveys; is_new boolean := p_id is null;
begin
  if is_new then
    s.id := gen_random_uuid(); s.version := 0; s.created_by := me; s.created_at := now(); s.description := ''; s.questions := '[]'; s.closed := false;
    s.project_id := (p_data ->> 'project_id')::uuid;
    if s.project_id is null or not private.can_view_project(s.project_id) then
      perform private.fail(403, 'このプロジェクトにアンケートを追加する権限がありません。');
    end if;
  else
    select * into s from public.surveys where id = p_id and deleted_at is null for no key update;
    if not found or not private.can_view_project(s.project_id) then
      perform private.fail(404, 'アンケートが見つかりません。削除された可能性があります。');
    end if;
    perform private.check_version(s.version, p_version);
  end if;
  if p_data ? 'title' then s.title := btrim(p_data ->> 'title'); end if;
  if coalesce(s.title, '') = '' then perform private.fail(422, 'アンケートの名前を入力してください。'); end if;
  if p_data ? 'description' then s.description := coalesce(p_data ->> 'description', ''); end if;
  if p_data ? 'closed' then s.closed := (p_data ->> 'closed')::boolean; end if;
  if p_data ? 'questions' then
    s.questions := p_data -> 'questions';
    if jsonb_typeof(s.questions) <> 'array' or jsonb_array_length(s.questions) not between 1 and 300 then
      perform private.fail(422, '質問は1〜300個で入力してください。');
    end if;
    if exists (select 1 from jsonb_array_elements(s.questions) q where jsonb_typeof(q) <> 'object'
        or coalesce(q ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' or char_length(btrim(coalesce(q ->> 'text', ''))) not between 1 and 1000
        or char_length(coalesce(q ->> 'section', '')) > 200)
      or (select count(distinct q ->> 'id') from jsonb_array_elements(s.questions) q) <> jsonb_array_length(s.questions) then
      perform private.fail(422, '質問は1000文字まで、見出しは200文字までで入力してください。');
    end if;
  end if;
  s.version := s.version + 1; s.updated_at := now(); s.updated_by := me;
  if is_new then
    if s.questions = '[]' then perform private.fail(422, '質問を1つ以上入力してください。'); end if;
    insert into public.surveys select s.*;
  else
    update public.surveys set title = s.title, description = s.description, questions = s.questions, closed = s.closed,
      version = s.version, updated_at = s.updated_at, updated_by = me where id = s.id;
  end if;
  perform private.log(s.project_id, 'survey', s.id, s.title, case when is_new then 'created' else 'updated' end);
  perform private.signal(s.project_id, 'survey', s.id);
  return jsonb_build_object('id', s.id, 'version', s.version);
end $$;

create function public.delete_survey(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.surveys;
begin
  perform private.require_active();
  select * into s from public.surveys where id = p_id and deleted_at is null for no key update;
  if not found or not private.can_view_project(s.project_id) then perform private.fail(404, 'アンケートが見つかりません。'); end if;
  if not (s.created_by = auth.uid() or private.can_manage_project(s.project_id)) then
    perform private.fail(403, 'アンケートを削除できるのは、作成者・プロジェクト責任者・代表者です。');
  end if;
  update public.surveys set deleted_at = now(), version = version + 1 where id = p_id;
  perform private.log(s.project_id, 'survey', s.id, s.title, 'deleted');
  perform private.signal(s.project_id, 'survey', s.id);
end $$;

-- 自分の回答を1問ずつ保存する。省いた項目(null)は変えない。
create function public.answer_survey(p_survey uuid, p_question text, p_checked boolean default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); s public.surveys;
begin
  select * into s from public.surveys where id = p_survey and deleted_at is null;
  if not found or not private.can_view_project(s.project_id) then perform private.fail(404, 'アンケートが見つかりません。'); end if;
  if s.closed then perform private.fail(422, 'このアンケートは回答を締め切っています。'); end if;
  if not s.questions @> jsonb_build_array(jsonb_build_object('id', p_question)) then
    perform private.fail(409, '質問が変更されました。画面を読み込み直してください。');
  end if;
  insert into public.survey_answers (survey_id, question_id, profile_id, checked, note)
    values (p_survey, p_question, me, coalesce(p_checked, false), coalesce(p_note, ''))
    on conflict (survey_id, question_id, profile_id) do update set
      checked = coalesce(p_checked, public.survey_answers.checked), note = coalesce(p_note, public.survey_answers.note), updated_at = now();
  perform private.signal(s.project_id, 'answer', s.id);
end $$;

-- 容量 =====================================================================
create function public.storage_usage() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'database', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'files', coalesce((select jsonb_object_agg(bucket_id, jsonb_build_object('size', size, 'count', n)) from (
      select bucket_id, sum(coalesce((metadata ->> 'size')::bigint, 0)) as size, count(*) as n from storage.objects group by bucket_id) x), '{}'));
end $$;


-- ゴミ箱とバックアップ ===========================================================
create or replace function public.restore_item(p_type text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare label text; proj uuid; u uuid;
begin
  perform private.require_admin();
  case p_type
    when 'project' then
      update public.projects set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning name, id into label, proj;
    when 'task' then
      update public.tasks set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'proposal' then
      update public.proposals set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'event' then
      update public.events set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'spec' then
      update public.specs set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'note' then
      update public.project_notes set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning left(btrim(body), 40), project_id into label, proj;
    when 'survey' then
      update public.surveys set deleted_at = null, version = version + 1 where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    else perform private.fail(422, '対象の種類が正しくありません。');
  end case;
  if label is null then perform private.fail(404, 'ゴミ箱に見つかりません。'); end if;
  perform private.log(proj, p_type, p_id, label, 'restored');
  perform private.signal(proj, p_type, p_id);
  if p_type = 'project' then
    for u in select profile_id from public.project_members where project_id = p_id loop
      perform private.signal_user(u, 'membership');
    end loop;
  end if;
end $$;

create or replace function public.purge_item(p_type text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare label text; proj uuid;
begin
  perform private.require_admin();
  case p_type
    when 'project' then
      delete from public.projects where id = p_id and deleted_at is not null returning name into label;
    when 'task' then
      delete from public.tasks where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'proposal' then
      delete from public.proposals where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'event' then
      delete from public.events where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'spec' then
      delete from public.specs where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    when 'note' then
      delete from public.project_notes where id = p_id and deleted_at is not null returning left(btrim(body), 40), project_id into label, proj;
    when 'survey' then
      delete from public.surveys where id = p_id and deleted_at is not null returning title, project_id into label, proj;
    else perform private.fail(422, '対象の種類が正しくありません。');
  end case;
  if label is null then perform private.fail(404, 'ゴミ箱に見つかりません。'); end if;
  perform private.log(proj, p_type, p_id, label, 'purged');
end $$;

create or replace function public.export_backup() returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare result jsonb := '{}'; t text; rows jsonb;
begin
  perform private.require_admin();
  foreach t in array array['fields', 'profiles', 'member_accounts', 'member_fields', 'projects', 'project_members', 'tasks',
    'task_assignees', 'task_dependencies', 'events', 'event_attendees', 'proposals', 'proposal_versions',
    'proposal_reviews', 'specs', 'spec_versions', 'project_notes', 'board_items', 'surveys', 'survey_answers', 'activity_logs'] loop
    -- 別名は、どの表の列とも重ならない名前にする(board_items には x という列がある)
    execute format('select coalesce(jsonb_agg(to_jsonb(whole_row)), ''[]'') from public.%I whole_row', t) into rows;
    result := result || jsonb_build_object(t, rows);
  end loop;
  perform private.log(null, 'system', null, '全データ', 'exported');
  return jsonb_build_object('format', 'studio-backup', 'format_version', 1, 'exported_at', now(), 'tables', result);
end $$;

create or replace function public.import_backup(p_backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare b jsonb := p_backup -> 'tables'; me uuid := private.require_admin(); counts jsonb;
begin
  if p_backup ->> 'format' is distinct from 'studio-backup' or (p_backup ->> 'format_version')::integer is distinct from 1 then
    perform private.fail(422, 'このシステムのバックアップファイルではありません。');
  end if;
  lock table public.tasks, public.task_dependencies, public.projects in share row exclusive mode;

  -- 同じ名前の分野が別に作られていた場合は、名前を変えて戻す
  insert into public.fields (id, name, sort_order, icon)
    select f.id, case when exists (select 1 from public.fields x where x.name = f.name and x.id <> f.id)
      then f.name || '（復元 ' || f.id || '）' else f.name end, f.sort_order, f.icon
    from jsonb_populate_recordset(null::public.fields, b -> 'fields') f on conflict (id) do nothing;
  -- いまのデータベースにいない人は、氏名だけを「削除済み」として戻す
  insert into public.profiles (id, name, title, role, status, created_at)
    select id, name, title, 'member', 'deleted', created_at
    from jsonb_populate_recordset(null::public.profiles, b -> 'profiles') on conflict (id) do nothing;

  insert into public.projects select * from jsonb_populate_recordset(null::public.projects, b -> 'projects')
    on conflict (id) do update set name = excluded.name, summary = excluded.summary, genre = excluded.genre,
      platforms = excluded.platforms, image_path = excluded.image_path, status = excluded.status,
      start_date = excluded.start_date, release_date = excluded.release_date, deleted_at = excluded.deleted_at,
      version = public.projects.version + 1, updated_at = now();
  insert into public.project_members
    select m.* from jsonb_populate_recordset(null::public.project_members, b -> 'project_members') m
    join public.profiles p on p.id = m.profile_id and p.status <> 'deleted'
    on conflict (project_id, profile_id) do update set role = excluded.role;

  insert into public.tasks select * from jsonb_populate_recordset(null::public.tasks, b -> 'tasks')
    on conflict (id) do update set field_id = excluded.field_id, title = excluded.title, description = excluded.description,
      status = excluded.status, priority = excluded.priority, start_date = excluded.start_date, due_date = excluded.due_date,
      completed_at = excluded.completed_at, deleted_at = excluded.deleted_at,
      version = public.tasks.version + 1, updated_at = now();
  delete from public.task_assignees where task_id in (select (x ->> 'id')::uuid from jsonb_array_elements(b -> 'tasks') x);
  insert into public.task_assignees
    select a.* from jsonb_populate_recordset(null::public.task_assignees, b -> 'task_assignees') a
    join public.project_members m on m.project_id = a.project_id and m.profile_id = a.profile_id on conflict do nothing;
  delete from public.task_dependencies where task_id in (select (x ->> 'id')::uuid from jsonb_array_elements(b -> 'tasks') x);
  insert into public.task_dependencies
    select * from jsonb_populate_recordset(null::public.task_dependencies, b -> 'task_dependencies') on conflict do nothing;
  if exists (select 1 from (select distinct task_id from public.task_dependencies) d where private.task_in_cycle(d.task_id)) then
    perform private.fail(422, '復元すると依存関係が循環します。バックアップ後に追加した依存関係を外してから、もう一度実行してください。');
  end if;

  insert into public.events select * from jsonb_populate_recordset(null::public.events, b -> 'events')
    on conflict (id) do update set field_id = excluded.field_id, type = excluded.type, title = excluded.title,
      description = excluded.description, all_day = excluded.all_day, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
      deleted_at = excluded.deleted_at, version = public.events.version + 1, updated_at = now();
  insert into public.event_attendees
    select a.* from jsonb_populate_recordset(null::public.event_attendees, b -> 'event_attendees') a
    join public.profiles p on p.id = a.profile_id and p.status <> 'deleted' on conflict do nothing;

  -- 添付の情報は 1.2.0 で追加したため、それより前のバックアップには含まれない
  insert into public.proposals select * from jsonb_populate_recordset(null::public.proposals,
      (select coalesce(jsonb_agg('{"files": []}'::jsonb || x.value), '[]') from jsonb_array_elements(b -> 'proposals') x))
    on conflict (id) do update set project_id = excluded.project_id, title = excluded.title, content = excluded.content, files = excluded.files,
      status = excluded.status, submitted_at = excluded.submitted_at, deleted_at = excluded.deleted_at,
      version = public.proposals.version + 1, updated_at = now();
  insert into public.proposal_versions
    select * from jsonb_populate_recordset(null::public.proposal_versions, b -> 'proposal_versions') on conflict do nothing;
  insert into public.proposal_reviews
    select * from jsonb_populate_recordset(null::public.proposal_reviews, b -> 'proposal_reviews') on conflict do nothing;

  -- 仕様書は 1.1.0 で追加したため、それより前のバックアップには含まれない
  insert into public.specs select * from jsonb_populate_recordset(null::public.specs, coalesce(b -> 'specs', '[]'))
    on conflict (id) do update set title = excluded.title, body = excluded.body, files = excluded.files,
      deleted_at = excluded.deleted_at, version = public.specs.version + 1, updated_at = now();
  insert into public.spec_versions
    select * from jsonb_populate_recordset(null::public.spec_versions, coalesce(b -> 'spec_versions', '[]')) on conflict do nothing;

  -- メモ、ボード、アンケートは 1.2.0 で追加した
  insert into public.project_notes select * from jsonb_populate_recordset(null::public.project_notes, coalesce(b -> 'project_notes', '[]'))
    on conflict (id) do update set body = excluded.body, deleted_at = excluded.deleted_at,
      version = public.project_notes.version + 1, updated_at = now();
  insert into public.board_items select * from jsonb_populate_recordset(null::public.board_items, coalesce(b -> 'board_items', '[]'))
    on conflict (id) do update set x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, body = excluded.body,
      color = excluded.color, updated_at = now();
  insert into public.surveys select * from jsonb_populate_recordset(null::public.surveys, coalesce(b -> 'surveys', '[]'))
    on conflict (id) do update set title = excluded.title, description = excluded.description, questions = excluded.questions,
      closed = excluded.closed, deleted_at = excluded.deleted_at, version = public.surveys.version + 1, updated_at = now();
  insert into public.survey_answers select * from jsonb_populate_recordset(null::public.survey_answers, coalesce(b -> 'survey_answers', '[]'))
    on conflict (survey_id, question_id, profile_id) do update set checked = excluded.checked, note = excluded.note, updated_at = excluded.updated_at;

  insert into public.activity_logs (created_at, actor_id, actor_name, project_id, project_name, entity_type, entity_id,
      entity_label, action, before_data, after_data)
    select l.created_at, l.actor_id, l.actor_name, l.project_id, l.project_name, l.entity_type, l.entity_id,
      l.entity_label, l.action, l.before_data, l.after_data
    from jsonb_populate_recordset(null::public.activity_logs, b -> 'activity_logs') l
    where not exists (select 1 from public.activity_logs x where x.created_at = l.created_at
      and x.entity_id is not distinct from l.entity_id and x.action = l.action);

  counts := jsonb_build_object('projects', jsonb_array_length(b -> 'projects'), 'tasks', jsonb_array_length(b -> 'tasks'),
    'events', jsonb_array_length(b -> 'events'), 'proposals', jsonb_array_length(b -> 'proposals'));
  perform private.log(null, 'system', null, '全データ', 'imported', null,
    jsonb_build_object('backup_exported_at', p_backup ->> 'exported_at'));
  perform private.signal(null, 'all', null);
  return counts;
end $$;

-- 実行権限 ==================================================================
revoke execute on function private.proposal_file_visible(text), private.proposal_file_in_use(text) from public, anon, authenticated;
grant execute on function private.proposal_file_visible(text), private.proposal_file_in_use(text) to authenticated;
revoke execute on function
  public.save_field(text, text, text), public.save_note(uuid, integer, jsonb), public.delete_note(uuid),
  public.save_board(uuid, jsonb, uuid[]), public.save_survey(uuid, integer, jsonb), public.delete_survey(uuid),
  public.answer_survey(uuid, text, boolean, text), public.storage_usage()
from public, anon, authenticated;
grant execute on function
  public.save_field(text, text, text), public.save_note(uuid, integer, jsonb), public.delete_note(uuid),
  public.save_board(uuid, jsonb, uuid[]), public.save_survey(uuid, integer, jsonb), public.delete_survey(uuid),
  public.answer_survey(uuid, text, boolean, text), public.storage_usage()
to authenticated;
