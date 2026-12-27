-- 書き込み用の関数。すべて security definer で、最初に権限を確認する。
-- エラーは PostgREST の PTxxx 形式で返し、画面にそのまま表示できる日本語にする。

create function private.fail(p_status integer, p_message text) returns void
language plpgsql set search_path = '' as $$
begin raise exception using errcode = 'PT' || p_status, message = p_message; end $$;

create function private.require_active() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then
    perform private.fail(401, 'ログインし直してください。');
  end if;
  return auth.uid();
end $$;

create function private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_active();
  if not private.is_admin() then perform private.fail(403, 'この操作は代表者だけが行えます。'); end if;
  return auth.uid();
end $$;

create function private.check_version(p_current integer, p_expected integer) returns void
language plpgsql set search_path = '' as $$
begin
  if p_expected is distinct from p_current then
    perform private.fail(409, 'ほかのメンバーが先に更新しました。最新の内容を読み込んでから、もう一度操作してください。');
  end if;
end $$;

-- 変更の合図。中身は送らず、受信側が RLS を通して取り直す。
create function private.signal(p_project uuid, p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare payload jsonb := jsonb_build_object('kind', p_kind, 'id', p_id, 'project_id', p_project);
begin
  perform realtime.send(payload, 'change', 'studio:admin', true);
  if p_project is null then
    perform realtime.send(payload, 'change', 'studio:all', true);
  else
    perform realtime.send(payload, 'change', 'project:' || p_project, true);
  end if;
end $$;

create function private.signal_user(p_user uuid, p_kind text) returns void
language sql security definer set search_path = '' as $$
  select realtime.send(jsonb_build_object('kind', p_kind), 'change', 'user:' || p_user, true)
$$;

create function private.log(p_project uuid, p_type text, p_id uuid, p_label text, p_action text,
  p_before jsonb default null, p_after jsonb default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.activity_logs
    (actor_id, actor_name, project_id, project_name, entity_type, entity_id, entity_label, action, before_data, after_data)
  select auth.uid(), coalesce((select name from public.profiles where id = auth.uid()), 'システム'),
    p_project, (select name from public.projects where id = p_project), p_type, p_id, p_label, p_action, p_before, p_after
$$;

create function private.notify(p_users uuid[], p_type text, p_title text, p_body text,
  p_project uuid, p_task uuid default null, p_proposal uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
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

-- 2つの jsonb で値が違うキーだけを残す。履歴の容量を抑えるため長文は先頭だけ控える。
create function private.diff(p_a jsonb, p_b jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select nullif(coalesce(jsonb_object_agg(a.key,
    case when jsonb_typeof(a.value) = 'string' and char_length(a.value #>> '{}') > 300
      then to_jsonb(left(a.value #>> '{}', 300) || '…') else a.value end), '{}'), '{}')
  from jsonb_each(p_a) a where a.value is distinct from p_b -> a.key
$$;

create function private.uuids(p jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct v::uuid), '{}') from jsonb_array_elements_text(coalesce(nullif(p, 'null'), '[]')) v
$$;

create function private.names(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(name order by name), '[]') from public.profiles where id = any (p_ids)
$$;

-- タスク ===================================================================
create function private.task_snapshot(p_task uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', t.title, 'description', t.description, 'field', f.name, 'status', t.status, 'priority', t.priority,
    'start_date', t.start_date, 'due_date', t.due_date,
    'assignees', private.names(array(select profile_id from public.task_assignees where task_id = t.id)),
    'dependencies', coalesce((select jsonb_agg(d.title order by d.title) from public.task_dependencies x
      join public.tasks d on d.id = x.depends_on_id where x.task_id = t.id), '[]'))
  from public.tasks t join public.fields f on f.id = t.field_id where t.id = p_task
$$;

-- 前提をたどって自分に戻るなら循環。
create function private.task_in_cycle(p_task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up(id) as (
    select depends_on_id from public.task_dependencies where task_id = p_task
    union
    select d.depends_on_id from public.task_dependencies d join up on d.task_id = up.id)
  select exists (select 1 from up where id = p_task)
$$;

-- p_data に含めたキーだけを変更する。p_id が空なら新規作成。
create function public.save_task(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active();
  t public.tasks;
  is_new boolean := p_id is null;
  before jsonb; after jsonb; rest_before jsonb; rest_after jsonb;
  old_assignees uuid[] := '{}'; new_assignees uuid[]; added uuid[];
  deps uuid[]; k text; label text;
begin
  if is_new then
    t.project_id := (p_data ->> 'project_id')::uuid;
    if t.project_id is null or not private.can_view_project(t.project_id) then
      perform private.fail(403, 'このプロジェクトにタスクを作成する権限がありません。');
    end if;
    t.id := gen_random_uuid(); t.version := 0; t.created_by := me; t.created_at := now();
    t.status := 'todo'; t.priority := 'normal'; t.description := '';
  else
    select * into t from public.tasks where id = p_id and deleted_at is null for no key update;
    if not found or not private.can_view_project(t.project_id) then
      perform private.fail(404, 'タスクが見つかりません。削除された可能性があります。');
    end if;
    select coalesce(array_agg(profile_id), '{}') into old_assignees from public.task_assignees where task_id = t.id;
    if not (private.can_manage_project(t.project_id) or t.created_by = me or me = any (old_assignees)) then
      perform private.fail(403, 'このタスクを更新できるのは、担当者・作成者・プロジェクト責任者・代表者です。');
    end if;
    perform private.check_version(t.version, p_version);
    if p_data ? 'project_id' and (p_data ->> 'project_id')::uuid is distinct from t.project_id then
      perform private.fail(422, '所属プロジェクトは変更できません。別のプロジェクトへは複製してください。');
    end if;
    before := private.task_snapshot(t.id);
  end if;

  if p_data ? 'title' then t.title := btrim(p_data ->> 'title'); end if;
  if coalesce(t.title, '') = '' then perform private.fail(422, 'タスク名を入力してください。'); end if;
  if p_data ? 'description' then t.description := coalesce(p_data ->> 'description', ''); end if;
  if p_data ? 'field_id' then t.field_id := p_data ->> 'field_id'; end if;
  if t.field_id is null then perform private.fail(422, '担当分野を選択してください。'); end if;
  if p_data ? 'status' then t.status := (p_data ->> 'status')::public.task_status; end if;
  if p_data ? 'priority' then t.priority := (p_data ->> 'priority')::public.task_priority; end if;
  if p_data ? 'start_date' then t.start_date := nullif(p_data ->> 'start_date', '')::date; end if;
  if p_data ? 'due_date' then t.due_date := nullif(p_data ->> 'due_date', '')::date; end if;
  if t.start_date > t.due_date then perform private.fail(422, '締め切りは開始日以降の日付にしてください。'); end if;
  t.completed_at := case when t.status = 'done' then coalesce(t.completed_at, now()) end;
  t.version := t.version + 1; t.updated_at := now();

  if is_new then insert into public.tasks select t.*;
  else
    update public.tasks set title = t.title, description = t.description, field_id = t.field_id, status = t.status,
      priority = t.priority, start_date = t.start_date, due_date = t.due_date, completed_at = t.completed_at,
      version = t.version, updated_at = t.updated_at where id = t.id;
  end if;

  new_assignees := old_assignees;
  if p_data ? 'assignee_ids' then
    new_assignees := private.uuids(p_data -> 'assignee_ids');
    if exists (select 1 from unnest(new_assignees) x where not exists (
      select 1 from public.project_members where project_id = t.project_id and profile_id = x)) then
      perform private.fail(422, '担当者にはプロジェクトの参加メンバーを選んでください。');
    end if;
    delete from public.task_assignees where task_id = t.id and profile_id <> all (new_assignees);
    insert into public.task_assignees (task_id, project_id, profile_id)
      select t.id, t.project_id, x from unnest(new_assignees) x on conflict do nothing;
  end if;

  if p_data ? 'depends_on_ids' then
    -- 同時に別の依存関係が登録されて循環するのを防ぐ
    perform pg_advisory_xact_lock(hashtextextended('deps:' || t.project_id, 0));
    deps := private.uuids(p_data -> 'depends_on_ids');
    if t.id = any (deps) then perform private.fail(422, '自分自身を前提タスクにはできません。'); end if;
    if exists (select 1 from unnest(deps) x where not exists (
      select 1 from public.tasks where id = x and project_id = t.project_id)) then
      perform private.fail(422, '前提タスクは同じプロジェクトのタスクから選んでください。');
    end if;
    -- 削除済みタスクとの関係は、復元に備えて残す
    delete from public.task_dependencies d where d.task_id = t.id and d.depends_on_id <> all (deps)
      and exists (select 1 from public.tasks x where x.id = d.depends_on_id and x.deleted_at is null);
    insert into public.task_dependencies (task_id, depends_on_id, project_id)
      select t.id, x, t.project_id from unnest(deps) x on conflict do nothing;
    if private.task_in_cycle(t.id) then
      perform private.fail(422, '依存関係が循環するため登録できません。前提タスクの設定を見直してください。');
    end if;
  end if;

  after := private.task_snapshot(t.id);
  label := '「' || t.title || '」';
  added := array(select unnest(new_assignees) except select unnest(old_assignees));
  if is_new then
    perform private.log(t.project_id, 'task', t.id, t.title, 'created', null, after - 'description');
  else
    -- ステータス・担当者・締め切りは、それぞれ1件の履歴として残す
    for k, label in values ('status', 'status_changed'), ('assignees', 'assignees_changed'), ('due_date', 'due_changed') loop
      if before -> k is distinct from after -> k then
        perform private.log(t.project_id, 'task', t.id, t.title, label,
          jsonb_build_object(k, before -> k), jsonb_build_object(k, after -> k));
      end if;
    end loop;
    rest_before := private.diff(before - array['status', 'assignees', 'due_date'], after);
    rest_after := private.diff(after - array['status', 'assignees', 'due_date'], before);
    if rest_after is not null then
      perform private.log(t.project_id, 'task', t.id, t.title, 'updated', rest_before, rest_after);
    end if;
  end if;

  label := '「' || t.title || '」';
  perform private.notify(added, 'task_assigned', '担当タスクに登録されました', label, t.project_id, t.id);
  if not is_new and before is distinct from after then
    if before ->> 'status' <> 'done' and t.status = 'done' then
      perform private.notify(
        new_assignees || t.created_by || array(
          select profile_id from public.project_members where project_id = t.project_id and role = 'lead'),
        'task_completed', 'タスクが完了しました', label, t.project_id, t.id);
    else
      perform private.notify(array(select unnest(new_assignees) except select unnest(added)),
        'task_updated', '担当タスクが更新されました', label, t.project_id, t.id);
    end if;
  end if;
  perform private.signal(t.project_id, 'task', t.id);
  return jsonb_build_object('id', t.id, 'version', t.version);
end $$;

create function public.delete_task(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); t public.tasks;
begin
  select * into t from public.tasks where id = p_id and deleted_at is null for no key update;
  if not found or not private.can_view_project(t.project_id) then
    perform private.fail(404, 'タスクが見つかりません。すでに削除された可能性があります。');
  end if;
  if not (private.can_manage_project(t.project_id) or t.created_by = me) then
    perform private.fail(403, 'このタスクを削除できるのは、作成者・プロジェクト責任者・代表者です。');
  end if;
  update public.tasks set deleted_at = now(), version = version + 1 where id = p_id;
  perform private.log(t.project_id, 'task', t.id, t.title, 'deleted', private.task_snapshot(t.id) - 'description', null);
  perform private.signal(t.project_id, 'task', t.id);
end $$;

-- 進み具合と依存関係は引き継がず、未着手のタスクとして複製する。
create function public.duplicate_task(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  perform private.require_active();
  select * into t from public.tasks where id = p_id and deleted_at is null;
  if not found or not private.can_view_project(t.project_id) then
    perform private.fail(404, 'タスクが見つかりません。');
  end if;
  return (public.save_task(null, null, jsonb_build_object(
    'project_id', t.project_id, 'field_id', t.field_id, 'title', left(t.title, 190) || '（コピー）',
    'description', t.description, 'priority', t.priority, 'start_date', t.start_date, 'due_date', t.due_date,
    'assignee_ids', to_jsonb(array(select profile_id from public.task_assignees where task_id = t.id)))) ->> 'id')::uuid;
end $$;

-- プロジェクト ===============================================================
create function private.project_snapshot(p_project uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', p.name, 'summary', p.summary, 'genre', p.genre, 'platforms', to_jsonb(p.platforms),
    'project_status', p.status, 'start_date', p.start_date, 'release_date', p.release_date, 'image', p.image_path is not null,
    'leads', private.names(array(select profile_id from public.project_members where project_id = p.id and role = 'lead')),
    'members', private.names(array(select profile_id from public.project_members where project_id = p.id)))
  from public.projects p where p.id = p_project
$$;

-- p_data.members: [{"id": "...", "role": "lead" | "member"}]
create function public.save_project(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.projects; is_new boolean := p_id is null; before jsonb; after jsonb;
  old_members uuid[] := '{}'; new_members uuid[]; u uuid;
begin
  if is_new then
    perform private.require_admin();
    p.id := gen_random_uuid(); p.version := 0; p.created_by := auth.uid(); p.created_at := now();
    p.summary := ''; p.genre := ''; p.platforms := '{}'; p.status := 'planning';
  else
    perform private.require_active();
    select * into p from public.projects where id = p_id and deleted_at is null for no key update;
    if not found or not private.can_view_project(p.id) then
      perform private.fail(404, 'プロジェクトが見つかりません。');
    end if;
    if not private.can_manage_project(p.id) then
      perform private.fail(403, 'プロジェクト情報を変更できるのは、責任者と代表者です。');
    end if;
    perform private.check_version(p.version, p_version);
    before := private.project_snapshot(p.id);
  end if;

  if p_data ? 'name' then p.name := btrim(p_data ->> 'name'); end if;
  if coalesce(p.name, '') = '' then perform private.fail(422, 'プロジェクト名を入力してください。'); end if;
  if p_data ? 'summary' then p.summary := coalesce(p_data ->> 'summary', ''); end if;
  if p_data ? 'genre' then p.genre := coalesce(p_data ->> 'genre', ''); end if;
  if p_data ? 'platforms' then
    p.platforms := array(select btrim(v) from jsonb_array_elements_text(p_data -> 'platforms') v where btrim(v) <> '');
  end if;
  if p_data ? 'status' then p.status := (p_data ->> 'status')::public.project_status; end if;
  if p_data ? 'start_date' then p.start_date := nullif(p_data ->> 'start_date', '')::date; end if;
  if p_data ? 'release_date' then p.release_date := nullif(p_data ->> 'release_date', '')::date; end if;
  if p.start_date > p.release_date then
    perform private.fail(422, 'リリース予定日は開始日以降の日付にしてください。');
  end if;
  if p_data ? 'image_path' then
    p.image_path := nullif(p_data ->> 'image_path', '');
    if p.image_path is not null and private.path_project(p.image_path) is distinct from p.id then
      perform private.fail(422, '画像の保存先が正しくありません。');
    end if;
  end if;
  p.version := p.version + 1; p.updated_at := now();
  if is_new then insert into public.projects select p.*;
  else
    update public.projects set name = p.name, summary = p.summary, genre = p.genre, platforms = p.platforms,
      status = p.status, start_date = p.start_date, release_date = p.release_date, image_path = p.image_path,
      version = p.version, updated_at = p.updated_at where id = p.id;
  end if;

  if p_data ? 'members' then
    select coalesce(array_agg(profile_id), '{}') into old_members from public.project_members where project_id = p.id;
    select coalesce(array_agg((m ->> 'id')::uuid), '{}') into new_members from jsonb_array_elements(p_data -> 'members') m;
    if exists (select 1 from unnest(new_members) x where x <> all (old_members) and not exists (
      select 1 from public.profiles where id = x and status = 'active')) then
      perform private.fail(422, '有効なメンバーだけを追加できます。');
    end if;
    delete from public.project_members where project_id = p.id and profile_id <> all (new_members);
    insert into public.project_members (project_id, profile_id, role)
      select p.id, (m ->> 'id')::uuid, (m ->> 'role')::public.project_role from jsonb_array_elements(p_data -> 'members') m
      on conflict (project_id, profile_id) do update set role = excluded.role;
    perform private.notify(array(select unnest(new_members) except select unnest(old_members)),
      'project_added', 'プロジェクトに追加されました', '「' || p.name || '」', p.id);
    for u in (select unnest(new_members) except select unnest(old_members))
      union (select unnest(old_members) except select unnest(new_members)) loop
      perform private.signal_user(u, 'membership');
    end loop;
  end if;

  after := private.project_snapshot(p.id);
  if is_new then
    perform private.log(p.id, 'project', p.id, p.name, 'created', null, after - 'summary');
  elsif before is distinct from after then
    perform private.log(p.id, 'project', p.id, p.name, 'updated', private.diff(before, after), private.diff(after, before));
  end if;
  perform private.signal(p.id, 'project', p.id);
  return jsonb_build_object('id', p.id, 'version', p.version);
end $$;

create function public.delete_project(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.projects; u uuid;
begin
  perform private.require_admin();
  update public.projects set deleted_at = now(), version = version + 1
    where id = p_id and deleted_at is null returning * into p;
  if not found then perform private.fail(404, 'プロジェクトが見つかりません。'); end if;
  perform private.log(p.id, 'project', p.id, p.name, 'deleted');
  perform private.signal(p.id, 'project', p.id);
  for u in select profile_id from public.project_members where project_id = p.id loop
    perform private.signal_user(u, 'membership');
  end loop;
end $$;

-- 予定 =====================================================================
create function private.event_snapshot(p_event uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', e.title, 'description', e.description, 'event_type', e.type,
    'field', (select name from public.fields where id = e.field_id), 'all_day', e.all_day,
    'starts_at', e.starts_at, 'ends_at', e.ends_at,
    'attendees', private.names(array(select profile_id from public.event_attendees where event_id = e.id)))
  from public.events e where e.id = p_event
$$;

create function private.can_edit_event(e public.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or (e.project_id is not null and private.can_view_project(e.project_id)
    and (e.created_by = auth.uid() or private.can_manage_project(e.project_id)))
$$;

create function public.save_event(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active(); e public.events; is_new boolean := p_id is null;
  before jsonb; after jsonb; people uuid[];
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
  perform private.signal(e.project_id, 'event', e.id);
  return jsonb_build_object('id', e.id, 'version', e.version);
end $$;

create function public.delete_event(p_id uuid) returns void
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
  perform private.signal(e.project_id, 'event', e.id);
end $$;

-- 企画書 ===================================================================
create function private.get_proposal(p_id uuid) returns public.proposals
language plpgsql security definer set search_path = '' as $$
declare r public.proposals;
begin
  perform private.require_active();
  select * into r from public.proposals where id = p_id and deleted_at is null for no key update;
  if not found or not (
    (r.project_id is not null and private.can_view_project(r.project_id))
    or (r.project_id is null and (private.is_admin() or r.created_by = auth.uid()))) then
    perform private.fail(404, '企画書が見つかりません。削除された可能性があります。');
  end if;
  return r;
end $$;

create function private.signal_proposal(r public.proposals) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if r.project_id is not null then perform private.signal(r.project_id, 'proposal', r.id);
  else
    -- 新規企画は作成者と代表者にだけ知らせる
    perform realtime.send(jsonb_build_object('kind', 'proposal', 'id', r.id), 'change', 'studio:admin', true);
    perform private.signal_user(r.created_by, 'proposal');
  end if;
end $$;

create function public.save_proposal(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active(); r public.proposals; is_new boolean := p_id is null; old public.proposals;
  allowed text[] := array['overview', 'purpose', 'background', 'target', 'concept', 'details', 'people', 'materials',
    'schedule', 'budget', 'outcome', 'risks', 'notes'];
  before jsonb; after jsonb;
begin
  if is_new then
    r.id := gen_random_uuid(); r.version := 0; r.created_by := me; r.created_at := now(); r.status := 'draft'; r.content := '{}';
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
  r.version := r.version + 1; r.updated_at := now();
  if is_new then insert into public.proposals select r.*;
  else
    update public.proposals set project_id = r.project_id, title = r.title, content = r.content,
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
      'project', (select name from public.projects where id = old.project_id));
    after := r.content || jsonb_build_object('title', r.title,
      'project', (select name from public.projects where id = r.project_id));
    if before is distinct from after then
      perform private.log(r.project_id, 'proposal', r.id, r.title, 'updated', private.diff(before, after), private.diff(after, before));
    end if;
    if old.project_id is distinct from r.project_id then perform private.signal_proposal(old); end if;
  end if;
  perform private.signal_proposal(r);
  return jsonb_build_object('id', r.id, 'version', r.version);
end $$;

-- 作成者: 提出(submitted)と取り下げ(draft)
create function public.submit_proposal(p_id uuid, p_version integer, p_submit boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.proposals := private.get_proposal(p_id); s public.proposal_status;
begin
  if r.created_by is distinct from auth.uid() and not private.is_admin() then
    perform private.fail(403, '提出と取り下げができるのは作成者だけです。');
  end if;
  perform private.check_version(r.version, p_version);
  if p_submit and r.status not in ('draft', 'revision_requested') then
    perform private.fail(422, 'この企画書はすでに提出されています。');
  end if;
  if not p_submit and r.status <> 'submitted' then
    perform private.fail(422, '確認が始まった企画書は取り下げできません。');
  end if;
  s := case when p_submit then 'submitted' else 'draft' end::public.proposal_status;
  update public.proposals set status = s, version = version + 1, updated_at = now(),
    submitted_at = case when p_submit then now() end where id = r.id;
  perform private.log(r.project_id, 'proposal', r.id, r.title, 'status_changed',
    jsonb_build_object('proposal_status', r.status), jsonb_build_object('proposal_status', s));
  if p_submit then
    perform private.notify(array(select id from public.profiles where role = 'admin' and status = 'active'),
      'proposal_submitted', '企画書が提出されました', '「' || r.title || '」', r.project_id, null, r.id);
  end if;
  perform private.signal_proposal(r);
end $$;

-- 代表者: 確認中・修正依頼・承認・却下
create function public.review_proposal(p_id uuid, p_version integer, p_action public.proposal_status, p_comment text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.proposals; note text := btrim(coalesce(p_comment, ''));
begin
  perform private.require_admin();
  r := private.get_proposal(p_id);
  perform private.check_version(r.version, p_version);
  if p_action not in ('reviewing', 'revision_requested', 'approved', 'rejected') then
    perform private.fail(422, '選択した操作は行えません。');
  end if;
  if r.status not in ('submitted', 'reviewing') then
    perform private.fail(422, '提出済みまたは確認中の企画書だけを確認できます。');
  end if;
  if p_action = 'revision_requested' and note = '' then
    perform private.fail(422, '修正してほしい内容をコメントに入力してください。');
  end if;
  update public.proposals set status = p_action, version = version + 1, updated_at = now() where id = r.id;
  insert into public.proposal_reviews (proposal_id, reviewer_id, action, comment) values (r.id, auth.uid(), p_action, note);
  perform private.log(r.project_id, 'proposal', r.id, r.title,
    case p_action when 'approved' then 'approved' when 'rejected' then 'rejected'
      when 'revision_requested' then 'revision_requested' else 'status_changed' end,
    jsonb_build_object('proposal_status', r.status),
    jsonb_strip_nulls(jsonb_build_object('proposal_status', p_action, 'comment', nullif(note, ''))));
  if p_action <> 'reviewing' then
    perform private.notify(array[r.created_by], 'proposal_' || p_action::text,
      case p_action when 'approved' then '企画書が承認されました' when 'rejected' then '企画書が却下されました'
        else '企画書に修正依頼があります' end,
      '「' || r.title || '」' || case when note = '' then '' else ' ' || left(note, 200) end, r.project_id, null, r.id);
  end if;
  perform private.signal_proposal(r);
end $$;

create function public.delete_proposal(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.proposals := private.get_proposal(p_id);
begin
  if not (private.is_admin() or (r.created_by = auth.uid() and r.status <> 'approved')) then
    perform private.fail(403, '企画書を削除できるのは作成者と代表者です。承認済みの企画書は代表者だけが削除できます。');
  end if;
  update public.proposals set deleted_at = now(), version = version + 1 where id = r.id;
  perform private.log(r.project_id, 'proposal', r.id, r.title, 'deleted');
  perform private.signal_proposal(r);
end $$;

create function public.duplicate_proposal(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.proposals := private.get_proposal(p_id);
begin
  return (public.save_proposal(null, null, jsonb_build_object('project_id', r.project_id,
    'title', left(r.title, 190) || '（コピー）', 'content', r.content)) ->> 'id')::uuid;
end $$;

-- 通知 =====================================================================
create function public.mark_notifications_read(p_ids uuid[] default null, p_read boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.notifications set read_at = case when p_read then now() end
    where profile_id = auth.uid() and (p_ids is null or id = any (p_ids)) and (read_at is null) = p_read;
  perform private.signal_user(auth.uid(), 'notification');
end $$;

-- 期限の3日前から当日までの担当タスクを知らせる。同じ期限については1回だけ。
-- 画面を開いたときと1時間ごとに呼ばれるため、有料の定期実行は不要。
create function public.check_due_notifications() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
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
  return n;
end $$;
