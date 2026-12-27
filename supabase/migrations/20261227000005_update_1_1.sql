-- 1.1.0: 仕様書、担当分野の追加、メンバーのアイコン画像、表示設定、予定の通知
-- 既存のデータは変更しない。1.0.0 の画面もそのまま動く。

-- テーブル ===================================================================
alter table public.profiles add column avatar_path text check (char_length(avatar_path) <= 300);
alter table public.member_accounts
  add column theme text not null default 'light' check (theme in ('light', 'dark', 'system')),
  add column accent text not null default '#1d2b45' check (accent ~ '^#[0-9a-f]{6}$');

alter table public.notifications add column event_id uuid references public.events (id) on delete cascade;
create index notifications_event_idx on public.notifications (event_id);

-- 仕様書はプロジェクトに必ず属し、参加メンバー全員で編集する。
-- files: [{"path": "<project_id>/<ファイル>", "name": "元のファイル名", "size": バイト数}]
create table public.specs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null default '' check (char_length(body) <= 200000),
  files jsonb not null default '[]' check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 10),
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index specs_project_idx on public.specs (project_id) where deleted_at is null;

create table public.spec_versions (
  id uuid primary key default gen_random_uuid(),
  spec_id uuid not null references public.specs (id) on delete cascade,
  version_no integer not null,
  title text not null,
  body text not null,
  edited_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (spec_id, version_no)
);

alter table public.activity_logs drop constraint activity_logs_entity_type_check;
alter table public.activity_logs add constraint activity_logs_entity_type_check
  check (entity_type in ('task', 'proposal', 'project', 'member', 'event', 'spec', 'field', 'system'));

-- 閲覧の権限 =================================================================
revoke all on public.specs, public.spec_versions from anon, authenticated;
grant select on public.specs, public.spec_versions to authenticated;
grant all on public.specs, public.spec_versions to service_role;
alter table public.specs enable row level security;
alter table public.spec_versions enable row level security;
create policy "参加プロジェクトの仕様書を閲覧できる" on public.specs
  for select to authenticated
  using (project_id in (select private.visible_project_ids())
    and (deleted_at is null or (select private.is_admin())));
create policy "見える仕様書の変更履歴を閲覧できる" on public.spec_versions
  for select to authenticated using (spec_id in (select id from public.specs));

-- 1.0.0 で作られた企画書とプロジェクトの通知は、消さずに表示だけ止める
create policy "タスクと予定の通知だけ閲覧できる" on public.notifications
  as restrictive for select to authenticated using (type ~ '^(task|event)_');

-- Storage: アイコンは <本人のID>/<ファイル>、仕様書の添付は <project_id>/<ファイル>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', false, 524288, array['image/webp', 'image/jpeg', 'image/png']),
  ('spec-files', 'spec-files', false, 20971520, null)
on conflict (id) do nothing;
create policy "メンバーのアイコンを閲覧できる" on storage.objects
  for select to authenticated using (bucket_id = 'avatars' and (select private.is_active()));
create policy "自分のアイコンだけ登録できる" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (select private.is_active()) and private.path_project(name) = (select auth.uid()));
create policy "自分のアイコンだけ削除できる" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (select private.is_active()) and private.path_project(name) = (select auth.uid()));
create policy "参加プロジェクトの添付を閲覧できる" on storage.objects
  for select to authenticated
  using (bucket_id = 'spec-files' and (private.can_view_project(private.path_project(name)) or (select private.is_admin())));
create policy "参加プロジェクトに添付を登録できる" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'spec-files' and private.can_view_project(private.path_project(name)));
-- 仕様書から参照されている添付は、直接は消せない
create function private.spec_file_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.specs s where s.project_id = private.path_project(p_name)
    and s.files @> jsonb_build_array(jsonb_build_object('path', p_name)))
$$;
create policy "使われていない添付を削除できる" on storage.objects
  for delete to authenticated
  using (bucket_id = 'spec-files' and (private.can_view_project(private.path_project(name)) or (select private.is_admin()))
    and not private.spec_file_in_use(name));

-- 本人の設定 =================================================================
create function public.set_my_avatar(p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare p text := nullif(p_path, '');
begin
  perform private.require_active();
  if p is not null and private.path_project(p) is distinct from auth.uid() then
    perform private.fail(422, '画像の保存先が正しくありません。');
  end if;
  update public.profiles set avatar_path = p where id = auth.uid();
  perform private.signal(null, 'member', auth.uid());
end $$;

create function public.save_my_display(p_theme text, p_accent text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.member_accounts set theme = p_theme, accent = lower(p_accent) where profile_id = auth.uid();
end $$;

-- 担当分野 ===================================================================
create function public.save_field(p_id text, p_name text) returns text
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
    insert into public.fields (id, name, sort_order)
      values ('f_' || translate(left(replace(gen_random_uuid()::text, '-', ''), 16), '0123456789', 'ghijklmnop'), n,
        (select coalesce(max(sort_order), 0) + 1 from public.fields)) returning * into f;
    perform private.log(null, 'field', null, n, 'created');
  else
    select name into old from public.fields where id = p_id for no key update;
    if not found then perform private.fail(404, '担当分野が見つかりません。'); end if;
    if old = n then return p_id; end if;
    update public.fields set name = n where id = p_id returning * into f;
    perform private.log(null, 'field', null, n, 'updated', jsonb_build_object('name', old), jsonb_build_object('name', n));
  end if;
  perform private.signal(null, 'field', null);
  return f.id;
end $$;

create function public.delete_field(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  perform private.require_admin();
  perform pg_advisory_xact_lock(hashtextextended('fields', 0));
  select name into n from public.fields where id = p_id for update;
  if not found then perform private.fail(404, '担当分野が見つかりません。'); end if;
  if (select count(*) from public.fields) = 1 then perform private.fail(422, '担当分野は1つ以上必要です。'); end if;
  if exists (select 1 from public.tasks where field_id = p_id) or exists (select 1 from public.events where field_id = p_id) then
    perform private.fail(422, 'この分野のタスクか予定があるため削除できません。先に別の分野へ変更してください。');
  end if;
  delete from public.member_fields where field_id = p_id;
  delete from public.fields where id = p_id;
  perform private.log(null, 'field', null, n, 'deleted');
  perform private.signal(null, 'field', null);
end $$;

-- 仕様書 =====================================================================
create function public.save_spec(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); s public.specs; old public.specs; is_new boolean := p_id is null; before jsonb; after jsonb;
begin
  if is_new then
    s.id := gen_random_uuid(); s.version := 0; s.created_by := me; s.created_at := now(); s.body := ''; s.files := '[]';
    s.project_id := (p_data ->> 'project_id')::uuid;
    if s.project_id is null or not private.can_view_project(s.project_id) then
      perform private.fail(403, 'このプロジェクトに仕様書を追加する権限がありません。');
    end if;
  else
    select * into s from public.specs where id = p_id and deleted_at is null for no key update;
    if not found or not private.can_view_project(s.project_id) then
      perform private.fail(404, '仕様書が見つかりません。削除された可能性があります。');
    end if;
    perform private.check_version(s.version, p_version);
    old := s;
  end if;
  if p_data ? 'title' then s.title := btrim(p_data ->> 'title'); end if;
  if coalesce(s.title, '') = '' then perform private.fail(422, '仕様書の名前を入力してください。'); end if;
  if p_data ? 'body' then s.body := coalesce(p_data ->> 'body', ''); end if;
  if p_data ? 'files' then
    s.files := p_data -> 'files';
    if jsonb_typeof(s.files) <> 'array' or jsonb_array_length(s.files) > 10 or exists (
      select 1 from jsonb_array_elements(s.files) f where jsonb_typeof(f) <> 'object'
        or private.path_project(f ->> 'path') is distinct from s.project_id
        or char_length(coalesce(f ->> 'name', '')) not between 1 and 255 or jsonb_typeof(f -> 'size') is distinct from 'number') then
      perform private.fail(422, '添付ファイルの情報が正しくありません。添付は10個までです。');
    end if;
  end if;
  s.version := s.version + 1; s.updated_at := now(); s.updated_by := me;
  if is_new then insert into public.specs select s.*;
  else
    update public.specs set title = s.title, body = s.body, files = s.files, version = s.version,
      updated_at = s.updated_at, updated_by = me where id = s.id;
  end if;
  if is_new or (old.title, old.body) is distinct from (s.title, s.body) then
    insert into public.spec_versions (spec_id, version_no, title, body, edited_by)
    values (s.id, (select coalesce(max(version_no), 0) + 1 from public.spec_versions where spec_id = s.id), s.title, s.body, me);
  end if;
  after := jsonb_build_object('title', s.title, 'spec_body', s.body, 'files', coalesce((select jsonb_agg(f -> 'name') from jsonb_array_elements(s.files) f), '[]'));
  if is_new then perform private.log(s.project_id, 'spec', s.id, s.title, 'created');
  else
    before := jsonb_build_object('title', old.title, 'spec_body', old.body, 'files', coalesce((select jsonb_agg(f -> 'name') from jsonb_array_elements(old.files) f), '[]'));
    if before is distinct from after then
      perform private.log(s.project_id, 'spec', s.id, s.title, 'updated', private.diff(before, after), private.diff(after, before));
    end if;
  end if;
  perform private.signal(s.project_id, 'spec', s.id);
  return jsonb_build_object('id', s.id, 'version', s.version);
end $$;

create function public.delete_spec(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.specs;
begin
  perform private.require_active();
  select * into s from public.specs where id = p_id and deleted_at is null for no key update;
  if not found or not private.can_view_project(s.project_id) then perform private.fail(404, '仕様書が見つかりません。'); end if;
  if not (s.created_by = auth.uid() or private.can_manage_project(s.project_id)) then
    perform private.fail(403, '仕様書を削除できるのは、作成者・プロジェクト責任者・代表者です。');
  end if;
  update public.specs set deleted_at = now(), version = version + 1 where id = p_id;
  perform private.log(s.project_id, 'spec', s.id, s.title, 'deleted');
  perform private.signal(s.project_id, 'spec', s.id);
end $$;

-- 通知 =====================================================================
-- 知らせるのはタスクとカレンダーの予定だけ。企画書とプロジェクトの通知は作らない。
create or replace function private.notify(p_users uuid[], p_type text, p_title text, p_body text,
  p_project uuid, p_task uuid default null, p_proposal uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  if p_type !~ '^task_' then return; end if;
  for u in
    select distinct x from unnest(p_users) x
    join public.profiles p on p.id = x and p.status = 'active'
    where x is distinct from auth.uid()
  loop
    insert into public.notifications (profile_id, type, title, body, project_id, task_id, proposal_id)
    values (u, p_type, p_title, p_body, p_project, p_task, p_proposal);
    perform private.signal_user(u, 'notification');
  end loop;
end $$;

-- 予定を知らせる相手。参加者を選んでいない予定は、プロジェクトの参加メンバー(スタジオ全体の予定なら全員)に知らせる。
create function private.event_audience(p_event uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare e public.events; r uuid[];
begin
  select * into e from public.events where id = p_event;
  select array_agg(profile_id) into r from public.event_attendees where event_id = p_event;
  if r is not null then return r; end if;
  if e.project_id is null then return array(select id from public.profiles where status = 'active'); end if;
  return array(select profile_id from public.project_members where project_id = e.project_id);
end $$;

create function private.event_label(e public.events) returns text
language sql stable set search_path = '' as $$
  select '「' || e.title || '」 ' || to_char(e.starts_at at time zone 'Asia/Tokyo',
    case when e.all_day then 'YYYY/MM/DD' else 'YYYY/MM/DD HH24:MI' end)
$$;

create function private.notify_event(p_users uuid[], p_type text, p_title text, e public.events) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  if e.ends_at < now() then return; end if;
  for u in
    select distinct x from unnest(p_users) x
    join public.profiles p on p.id = x and p.status = 'active'
    where x is distinct from auth.uid()
  loop
    insert into public.notifications (profile_id, type, title, body, project_id, event_id)
    values (u, p_type, p_title, private.event_label(e), e.project_id, e.id);
    perform private.signal_user(u, 'notification');
  end loop;
end $$;

create or replace function public.save_event(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active(); e public.events; is_new boolean := p_id is null;
  before jsonb; after jsonb; people uuid[];
  old_people uuid[] := '{}'; now_people uuid[];
begin
  if is_new then
    e.id := gen_random_uuid(); e.version := 0; e.created_by := me; e.created_at := now();
    e.project_id := nullif(p_data ->> 'project_id', '')::uuid;
    e.type := 'other'; e.description := ''; e.all_day := true;
    if e.project_id is null and not private.is_admin() then
      perform private.fail(403, 'スタジオ全体の予定を作成できるのは代表者だけです。プロジェクトを選択してください。');
    end if;
    if e.project_id is not null and not private.can_view_project(e.project_id) then
      perform private.fail(403, 'このプロジェクトに予定を作成する権限がありません。');
    end if;
  else
    select * into e from public.events where id = p_id and deleted_at is null for no key update;
    if not found or not (e.project_id is null or private.can_view_project(e.project_id)) then
      perform private.fail(404, '予定が見つかりません。削除された可能性があります。');
    end if;
    if not private.can_edit_event(e) then
      perform private.fail(403, 'この予定を変更できるのは、作成者・プロジェクト責任者・代表者です。');
    end if;
    perform private.check_version(e.version, p_version);
    if p_data ? 'project_id' and nullif(p_data ->> 'project_id', '')::uuid is distinct from e.project_id then
      perform private.fail(422, '予定のプロジェクトは変更できません。新しい予定を作成してください。');
    end if;
    before := private.event_snapshot(e.id);
    old_people := private.event_audience(e.id);
  end if;
  if p_data ? 'title' then e.title := btrim(p_data ->> 'title'); end if;
  if coalesce(e.title, '') = '' then perform private.fail(422, '予定名を入力してください。'); end if;
  if p_data ? 'description' then e.description := coalesce(p_data ->> 'description', ''); end if;
  if p_data ? 'type' then e.type := (p_data ->> 'type')::public.event_type; end if;
  if p_data ? 'field_id' then e.field_id := nullif(p_data ->> 'field_id', ''); end if;
  if p_data ? 'all_day' then e.all_day := (p_data ->> 'all_day')::boolean; end if;
  if p_data ? 'starts_at' then e.starts_at := (p_data ->> 'starts_at')::timestamptz; end if;
  if p_data ? 'ends_at' then e.ends_at := (p_data ->> 'ends_at')::timestamptz; end if;
  if e.starts_at is null or e.ends_at is null then perform private.fail(422, '日時を入力してください。'); end if;
  if e.starts_at > e.ends_at then perform private.fail(422, '終了は開始以降の日時にしてください。'); end if;
  e.version := e.version + 1; e.updated_at := now();
  if is_new then insert into public.events select e.*;
  else
    update public.events set title = e.title, description = e.description, type = e.type, field_id = e.field_id,
      all_day = e.all_day, starts_at = e.starts_at, ends_at = e.ends_at, version = e.version, updated_at = e.updated_at
      where id = e.id;
  end if;
  if p_data ? 'attendee_ids' then
    people := private.uuids(p_data -> 'attendee_ids');
    if exists (select 1 from unnest(people) x where not (
      (e.project_id is null and exists (select 1 from public.profiles where id = x and status <> 'deleted'))
      or exists (select 1 from public.project_members where project_id = e.project_id and profile_id = x))) then
      perform private.fail(422, '参加者にはプロジェクトの参加メンバーを選んでください。');
    end if;
    delete from public.event_attendees where event_id = e.id and profile_id <> all (people);
    insert into public.event_attendees select e.id, x from unnest(people) x on conflict do nothing;
  end if;
  after := private.event_snapshot(e.id);
  if is_new then perform private.log(e.project_id, 'event', e.id, e.title, 'created', null, after - 'description');
  elsif before is distinct from after then
    perform private.log(e.project_id, 'event', e.id, e.title, 'updated', private.diff(before, after), private.diff(after, before));
  end if;
  now_people := private.event_audience(e.id);
  perform private.notify_event(array(select unnest(now_people) except select unnest(old_people)), 'event_added', '予定に追加されました', e);
  if not is_new and (before - 'attendees') is distinct from (after - 'attendees') then
    perform private.notify_event(array(select unnest(now_people) intersect select unnest(old_people)), 'event_updated', '予定が変更されました', e);
  end if;
  perform private.signal(e.project_id, 'event', e.id);
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

create or replace function public.delete_event(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.events;
begin
  perform private.require_active();
  select * into e from public.events where id = p_id and deleted_at is null for no key update;
  if not found or not (e.project_id is null or private.can_view_project(e.project_id)) then
    perform private.fail(404, '予定が見つかりません。');
  end if;
  if not private.can_edit_event(e) then
    perform private.fail(403, 'この予定を削除できるのは、作成者・プロジェクト責任者・代表者です。');
  end if;
  update public.events set deleted_at = now(), version = version + 1 where id = p_id;
  perform private.log(e.project_id, 'event', e.id, e.title, 'deleted');
  perform private.notify_event(private.event_audience(e.id), 'event_deleted', '予定が取り消されました', e);
  perform private.signal(e.project_id, 'event', e.id);
end $$;

-- 期限の近いタスクと、翌日までに始まる予定を知らせる
create or replace function public.check_due_notifications() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; m integer;
begin
  perform private.require_active();
  insert into public.notifications (profile_id, type, title, body, project_id, task_id, dedupe_key)
  select auth.uid(), 'task_due_soon', 'タスクの期限が近づいています',
    '「' || t.title || '」 締め切り ' || to_char(t.due_date, 'YYYY/MM/DD'), t.project_id, t.id, 'due:' || t.id || ':' || t.due_date
  from public.tasks t join public.task_assignees a on a.task_id = t.id and a.profile_id = auth.uid()
  where t.deleted_at is null and t.status <> 'done'
    and t.due_date between private.today() and private.today() + 3
    and t.project_id in (select private.visible_project_ids())
  on conflict (profile_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  -- 翌日までに始まる予定。日付を変えた場合は、もう一度知らせる。
  insert into public.notifications (profile_id, type, title, body, project_id, event_id, dedupe_key)
  select auth.uid(), 'event_soon', '予定が近づいています', private.event_label(e), e.project_id, e.id,
    'event:' || e.id || ':' || (e.starts_at at time zone 'Asia/Tokyo')::date
  from public.events e
  where e.deleted_at is null and e.ends_at >= now()
    and (e.starts_at at time zone 'Asia/Tokyo')::date between private.today() and private.today() + 1
    and (e.project_id is null or e.project_id in (select private.visible_project_ids()))
    and auth.uid() = any (private.event_audience(e.id))
  on conflict (profile_id, dedupe_key) do nothing;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- ゴミ箱とバックアップに仕様書を加える =================================================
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
    'proposal_reviews', 'specs', 'spec_versions', 'activity_logs'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into rows;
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
  insert into public.fields (id, name, sort_order)
    select f.id, case when exists (select 1 from public.fields x where x.name = f.name and x.id <> f.id)
      then f.name || '（復元 ' || f.id || '）' else f.name end, f.sort_order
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

  insert into public.proposals select * from jsonb_populate_recordset(null::public.proposals, b -> 'proposals')
    on conflict (id) do update set project_id = excluded.project_id, title = excluded.title, content = excluded.content,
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
revoke execute on function
  private.spec_file_in_use(text), private.event_audience(uuid), private.event_label(public.events),
  private.notify_event(uuid[], text, text, public.events)
from public, anon, authenticated;
grant execute on function private.spec_file_in_use(text) to authenticated;
revoke execute on function
  public.set_my_avatar(text), public.save_my_display(text, text), public.save_field(text, text), public.delete_field(text),
  public.save_spec(uuid, integer, jsonb), public.delete_spec(uuid)
from public, anon, authenticated;
grant execute on function
  public.set_my_avatar(text), public.save_my_display(text, text), public.save_field(text, text), public.delete_field(text),
  public.save_spec(uuid, integer, jsonb), public.delete_spec(uuid)
to authenticated;
