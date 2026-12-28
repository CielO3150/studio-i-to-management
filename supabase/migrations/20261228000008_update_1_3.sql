-- 1.3.0: アンケートの回答を ○ △ × −（未確認）で付けられるようにする。
-- これまでのチェック(checked)は、答える人が自分で確かめるための印として残し、集計には使わない。
alter table public.survey_answers add column mark text not null default ''
  constraint survey_answers_mark_check check (mark in ('', 'ok', 'partial', 'ng', 'unchecked'));

-- 引数を増やすと別の関数になるため、前の関数は消す。1.2 の画面からの呼び出しは、そのまま受け付ける。
drop function public.answer_survey(uuid, text, boolean, text);
-- 自分の回答を1問ずつ保存する。省いた項目(null)は変えない。印を空にすると、付けた印を外す。
create function public.answer_survey(p_survey uuid, p_question text, p_checked boolean default null, p_note text default null, p_mark text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.require_active(); s public.surveys;
begin
  select * into s from public.surveys where id = p_survey and deleted_at is null;
  if not found or not private.can_view_project(s.project_id) then perform private.fail(404, 'アンケートが見つかりません。'); end if;
  if s.closed then perform private.fail(422, 'このアンケートは回答を締め切っています。'); end if;
  if not s.questions @> jsonb_build_array(jsonb_build_object('id', p_question)) then
    perform private.fail(409, '質問が変更されました。画面を読み込み直してください。');
  end if;
  if p_mark not in ('', 'ok', 'partial', 'ng', 'unchecked') then perform private.fail(422, '回答の印が正しくありません。'); end if;
  insert into public.survey_answers (survey_id, question_id, profile_id, checked, note, mark)
    values (p_survey, p_question, me, coalesce(p_checked, false), coalesce(p_note, ''), coalesce(p_mark, ''))
    on conflict (survey_id, question_id, profile_id) do update set
      checked = coalesce(p_checked, public.survey_answers.checked), note = coalesce(p_note, public.survey_answers.note),
      mark = coalesce(p_mark, public.survey_answers.mark), updated_at = now();
  perform private.signal(s.project_id, 'answer', s.id);
end $$;
revoke execute on function public.answer_survey(uuid, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.answer_survey(uuid, text, boolean, text, text) to authenticated;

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
  -- 回答の印は 1.3.0 で追加したため、それより前のバックアップには含まれない
  insert into public.survey_answers select * from jsonb_populate_recordset(null::public.survey_answers,
      (select coalesce(jsonb_agg('{"mark": ""}'::jsonb || x.value), '[]') from jsonb_array_elements(coalesce(b -> 'survey_answers', '[]')) x))
    on conflict (survey_id, question_id, profile_id) do update set
      checked = excluded.checked, mark = excluded.mark, note = excluded.note, updated_at = excluded.updated_at;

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
