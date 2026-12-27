-- メンバー管理、ゴミ箱、バックアップ

create function private.member_snapshot(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', p.name, 'member_title', p.title, 'role', p.role, 'account_status', p.status,
    'login_id', (select login_id from public.member_accounts where profile_id = p.id),
    'fields', coalesce((select jsonb_agg(f.name order by f.sort_order) from public.member_fields m
      join public.fields f on f.id = m.field_id where m.profile_id = p.id), '[]'),
    'projects', coalesce((select jsonb_agg(pr.name order by pr.name) from public.project_members m
      join public.projects pr on pr.id = m.project_id where m.profile_id = p.id and pr.deleted_at is null), '[]'))
  from public.profiles p where p.id = p_id
$$;

create function private.ensure_admin_remains() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where role = 'admin' and status = 'active') then
    perform private.fail(422, '有効な代表者がいなくなるため、この操作はできません。');
  end if;
end $$;

-- 担当分野と参加プロジェクトをまとめて反映する
create function private.apply_member_links(p_id uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare old_projects uuid[]; new_projects uuid[]; x uuid;
begin
  if p_data ? 'field_ids' then
    delete from public.member_fields where profile_id = p_id;
    insert into public.member_fields (profile_id, field_id)
      select distinct p_id, v from jsonb_array_elements_text(p_data -> 'field_ids') v;
  end if;
  if p_data ? 'project_ids' then
    select coalesce(array_agg(m.project_id), '{}') into old_projects from public.project_members m
      join public.projects p on p.id = m.project_id and p.deleted_at is null where m.profile_id = p_id;
    new_projects := private.uuids(p_data -> 'project_ids');
    delete from public.project_members where profile_id = p_id and project_id = any (old_projects) and project_id <> all (new_projects);
    insert into public.project_members (project_id, profile_id)
      select id, p_id from public.projects where id = any (new_projects) and deleted_at is null on conflict do nothing;
    for x in select unnest(new_projects) except select unnest(old_projects) loop
      perform private.notify(array[p_id], 'project_added', 'プロジェクトに追加されました',
        '「' || (select name from public.projects where id = x) || '」', x);
    end loop;
    if old_projects is distinct from new_projects then perform private.signal_user(p_id, 'membership'); end if;
    for x in select unnest(new_projects) union select unnest(old_projects) loop
      perform private.signal(x, 'project', x);
    end loop;
  end if;
end $$;

-- Edge Function が認証アカウントを作った後に呼ぶ
create function public.register_member(p_id uuid, p_login_id text, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  insert into public.profiles (id, name, title, role)
    values (p_id, btrim(p_data ->> 'name'), coalesce(p_data ->> 'title', ''), coalesce(p_data ->> 'role', 'member')::public.app_role);
  insert into public.member_accounts (profile_id, login_id) values (p_id, p_login_id);
  perform private.apply_member_links(p_id, p_data);
  perform private.log(null, 'member', p_id, btrim(p_data ->> 'name'), 'created', null, private.member_snapshot(p_id));
  perform private.signal(null, 'member', p_id);
end $$;

-- ログインID以外のメンバー情報
create function public.update_member(p_id uuid, p_version integer, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; before jsonb; after jsonb;
begin
  perform private.require_admin();
  select * into p from public.profiles where id = p_id and status <> 'deleted' for no key update;
  if not found then perform private.fail(404, 'メンバーが見つかりません。'); end if;
  perform private.check_version(p.version, p_version);
  before := private.member_snapshot(p_id);
  update public.profiles set
    name = case when p_data ? 'name' then btrim(p_data ->> 'name') else name end,
    title = case when p_data ? 'title' then coalesce(p_data ->> 'title', '') else title end,
    role = case when p_data ? 'role' then (p_data ->> 'role')::public.app_role else role end,
    version = version + 1, updated_at = now() where id = p_id;
  perform private.ensure_admin_remains();
  perform private.apply_member_links(p_id, p_data);
  after := private.member_snapshot(p_id);
  if before is distinct from after then
    perform private.log(null, 'member', p_id, after ->> 'name', 'updated', private.diff(before, after), private.diff(after, before));
  end if;
  perform private.signal(null, 'member', p_id);
  if before ->> 'role' <> after ->> 'role' then perform private.signal_user(p_id, 'membership'); end if;
end $$;

create function public.set_member_login(p_id uuid, p_login_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare old text;
begin
  perform private.require_admin();
  select login_id into old from public.member_accounts where profile_id = p_id for no key update;
  if not found then perform private.fail(404, 'メンバーが見つかりません。'); end if;
  update public.member_accounts set login_id = p_login_id where profile_id = p_id;
  perform private.log(null, 'member', p_id, (select name from public.profiles where id = p_id), 'updated',
    jsonb_build_object('login_id', old), jsonb_build_object('login_id', p_login_id));
  perform private.signal(null, 'member', p_id);
end $$;

create function public.flag_password_reset(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.member_accounts set must_change_password = true where profile_id = p_id;
  if not found then perform private.fail(404, 'メンバーが見つかりません。'); end if;
  perform private.log(null, 'member', p_id, (select name from public.profiles where id = p_id), 'password_reset');
end $$;

-- 削除しても氏名は履歴表示のために残し、ログインIDは再利用できるように消す
create function public.set_member_status(p_id uuid, p_status public.account_status) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  perform private.require_admin();
  if p_id = auth.uid() then perform private.fail(422, '自分自身のアカウントは停止・削除できません。'); end if;
  select * into p from public.profiles where id = p_id and status <> 'deleted' for no key update;
  if not found then perform private.fail(404, 'メンバーが見つかりません。'); end if;
  if p.status = p_status then return; end if;
  update public.profiles set status = p_status, version = version + 1, updated_at = now() where id = p_id;
  perform private.ensure_admin_remains();
  perform private.log(null, 'member', p_id, p.name, case when p_status = 'deleted' then 'deleted' else 'updated' end,
    jsonb_build_object('account_status', p.status), jsonb_build_object('account_status', p_status));
  if p_status = 'deleted' then
    delete from public.member_accounts where profile_id = p_id;
    delete from public.member_fields where profile_id = p_id;
    delete from public.project_members where profile_id = p_id;
    delete from public.event_attendees where profile_id = p_id;
    delete from public.notifications where profile_id = p_id;
  end if;
  perform private.signal(null, 'member', p_id);
  perform private.signal_user(p_id, 'membership');
end $$;

create function public.update_my_name(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare old text;
begin
  perform private.require_active();
  select name into old from public.profiles where id = auth.uid() for no key update;
  if old = btrim(p_name) then return; end if;
  update public.profiles set name = btrim(p_name), version = version + 1, updated_at = now() where id = auth.uid();
  perform private.log(null, 'member', auth.uid(), btrim(p_name), 'updated',
    jsonb_build_object('name', old), jsonb_build_object('name', btrim(p_name)));
  perform private.signal(null, 'member', auth.uid());
end $$;

create function public.password_changed() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.member_accounts set must_change_password = false where profile_id = auth.uid();
end $$;

-- 最初の代表者を登録する。代表者が1人でもいれば実行できない。SQL Editor または秘密鍵からだけ呼べる。
create function public.bootstrap_admin(p_email text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare u uuid; l text := lower(split_part(p_email, '@', 1));
begin
  if exists (select 1 from public.profiles where role = 'admin' and status = 'active') then
    raise exception '代表者はすでに登録されています。メンバー画面から追加してください。';
  end if;
  select id into u from auth.users where email = lower(p_email);
  if u is null then raise exception '認証ユーザー % が見つかりません。先に作成してください。', p_email; end if;
  insert into public.profiles (id, name, title, role) values (u, p_name, '代表', 'admin')
    on conflict (id) do update set role = 'admin', status = 'active';
  insert into public.member_accounts (profile_id, login_id) values (u, l) on conflict (profile_id) do nothing;
  perform private.log(null, 'member', u, p_name, 'created');
  return l;
end $$;

-- ゴミ箱 ===================================================================
create function public.restore_item(p_type text, p_id uuid) returns void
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

-- 完全削除。ゴミ箱にあるものだけが対象で、元に戻せない。
create function public.purge_item(p_type text, p_id uuid) returns void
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
    else perform private.fail(422, '対象の種類が正しくありません。');
  end case;
  if label is null then perform private.fail(404, 'ゴミ箱に見つかりません。'); end if;
  perform private.log(proj, p_type, p_id, label, 'purged');
end $$;

-- バックアップ ===============================================================
create function public.export_backup() returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare result jsonb := '{}'; t text; rows jsonb;
begin
  perform private.require_admin();
  foreach t in array array['fields', 'profiles', 'member_accounts', 'member_fields', 'projects', 'project_members', 'tasks',
    'task_assignees', 'task_dependencies', 'events', 'event_attendees', 'proposals', 'proposal_versions',
    'proposal_reviews', 'activity_logs'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into rows;
    result := result || jsonb_build_object(t, rows);
  end loop;
  perform private.log(null, 'system', null, '全データ', 'exported');
  return jsonb_build_object('format', 'studio-backup', 'format_version', 1, 'exported_at', now(), 'tables', result);
end $$;

-- 消えたデータを戻し、残っているデータはバックアップ時点の内容に戻す。
-- バックアップ後に作られたデータはそのまま残す。メンバーの権限と停止状態は変えない。
create function public.import_backup(p_backup jsonb) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare b jsonb := p_backup -> 'tables'; me uuid := private.require_admin(); counts jsonb;
begin
  if p_backup ->> 'format' is distinct from 'studio-backup' or (p_backup ->> 'format_version')::integer is distinct from 1 then
    perform private.fail(422, 'このシステムのバックアップファイルではありません。');
  end if;
  lock table public.tasks, public.task_dependencies, public.projects in share row exclusive mode;

  insert into public.fields select * from jsonb_populate_recordset(null::public.fields, b -> 'fields') on conflict do nothing;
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
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function
  private.uid(), private.is_active(), private.is_admin(), private.visible_project_ids(), private.can_view_project(uuid),
  private.can_manage_project(uuid), private.can_join_topic(text), private.path_project(text), private.today()
to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.save_task(uuid, integer, jsonb), public.delete_task(uuid), public.duplicate_task(uuid),
  public.save_project(uuid, integer, jsonb), public.delete_project(uuid),
  public.save_event(uuid, integer, jsonb), public.delete_event(uuid),
  public.save_proposal(uuid, integer, jsonb), public.submit_proposal(uuid, integer, boolean),
  public.review_proposal(uuid, integer, public.proposal_status, text), public.delete_proposal(uuid), public.duplicate_proposal(uuid),
  public.mark_notifications_read(uuid[], boolean), public.check_due_notifications(),
  public.register_member(uuid, text, jsonb), public.update_member(uuid, integer, jsonb), public.set_member_login(uuid, text),
  public.flag_password_reset(uuid), public.set_member_status(uuid, public.account_status),
  public.update_my_name(text), public.password_changed(),
  public.restore_item(text, uuid), public.purge_item(text, uuid), public.export_backup(), public.import_backup(jsonb)
to authenticated;
grant execute on function public.bootstrap_admin(text, text) to service_role;
