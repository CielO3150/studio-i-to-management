-- 1.2.1: タスクにアンケートを紐づける
alter table public.surveys add constraint surveys_id_project_id_key unique (id, project_id);
create table public.task_surveys (
  task_id uuid not null,
  survey_id uuid not null,
  project_id uuid not null,
  primary key (task_id, survey_id),
  foreign key (task_id, project_id) references public.tasks (id, project_id) on delete cascade,
  foreign key (survey_id, project_id) references public.surveys (id, project_id) on delete cascade
);
create index task_surveys_survey_idx on public.task_surveys (survey_id);
revoke all on public.task_surveys from anon, authenticated;
grant select on public.task_surveys to authenticated;
grant all on public.task_surveys to service_role;
alter table public.task_surveys enable row level security;
create policy "参加プロジェクトの紐づけを閲覧できる" on public.task_surveys
  for select to authenticated using (project_id in (select private.visible_project_ids()));

create or replace function private.task_snapshot(p_task uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', t.title, 'description', t.description, 'field', f.name, 'status', t.status, 'priority', t.priority,
    'start_date', t.start_date, 'due_date', t.due_date,
    'assignees', private.names(array(select profile_id from public.task_assignees where task_id = t.id)),
    'dependencies', coalesce((select jsonb_agg(d.title order by d.title) from public.task_dependencies x
      join public.tasks d on d.id = x.depends_on_id where x.task_id = t.id), '[]'),
    'surveys', coalesce((select jsonb_agg(s.title order by s.title) from public.task_surveys x
      join public.surveys s on s.id = x.survey_id where x.task_id = t.id and s.deleted_at is null), '[]'))
  from public.tasks t join public.fields f on f.id = t.field_id where t.id = p_task
$$;

create or replace function public.save_task(p_id uuid, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_active();
  t public.tasks;
  is_new boolean := p_id is null;
  before jsonb; after jsonb; rest_before jsonb; rest_after jsonb;
  old_assignees uuid[] := '{}'; new_assignees uuid[]; added uuid[];
  deps uuid[]; survey_list uuid[]; k text; label text;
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

  if p_data ? 'survey_ids' then
    survey_list := private.uuids(p_data -> 'survey_ids');
    if exists (select 1 from unnest(survey_list) x where not exists (
      select 1 from public.surveys where id = x and project_id = t.project_id and deleted_at is null)) then
      perform private.fail(422, 'アンケートは同じプロジェクトのものから選んでください。');
    end if;
    -- 削除済みのアンケートとの紐づけは、復元に備えて残す
    delete from public.task_surveys d where d.task_id = t.id and d.survey_id <> all (survey_list)
      and exists (select 1 from public.surveys x where x.id = d.survey_id and x.deleted_at is null);
    insert into public.task_surveys (task_id, survey_id, project_id)
      select t.id, x, t.project_id from unnest(survey_list) x on conflict do nothing;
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

create or replace function public.duplicate_task(p_id uuid) returns uuid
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
    'assignee_ids', to_jsonb(array(select profile_id from public.task_assignees where task_id = t.id)),
    'survey_ids', to_jsonb(array(select x.survey_id from public.task_surveys x join public.surveys s on s.id = x.survey_id
      where x.task_id = t.id and s.deleted_at is null)))) ->> 'id')::uuid;
end $$;

create or replace function public.export_backup() returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare result jsonb := '{}'; t text; rows jsonb;
begin
  perform private.require_admin();
  foreach t in array array['fields', 'profiles', 'member_accounts', 'member_fields', 'projects', 'project_members', 'tasks',
    'task_assignees', 'task_dependencies', 'events', 'event_attendees', 'proposals', 'proposal_versions',
    'proposal_reviews', 'specs', 'spec_versions', 'project_notes', 'board_items', 'surveys', 'survey_answers', 'task_surveys', 'activity_logs'] loop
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

  -- タスクとアンケートの紐づけは 1.2.1 で追加したため、それより前のバックアップには含まれない
  if b ? 'task_surveys' then
    delete from public.task_surveys where task_id in (select (x ->> 'id')::uuid from jsonb_array_elements(b -> 'tasks') x);
    insert into public.task_surveys select * from jsonb_populate_recordset(null::public.task_surveys, b -> 'task_surveys') on conflict do nothing;
  end if;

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
