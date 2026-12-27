-- 権限: 判定関数、RLS ポリシー、GRANT
--
-- 方針
--  * authenticated には SELECT だけを許可し、見える行は RLS で絞る。
--  * 書き込みは 0003 / 0004 の関数(security definer)だけを通す。関数の中で必ず権限を確認する。
--  * anon(未ログイン)には何も許可しない。

create function private.uid() returns uuid
language sql stable set search_path = '' as $$ select (select auth.uid()) $$;

-- 停止・削除されたアカウントは、有効なトークンを持っていてもここで弾かれる。
create function private.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active')
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and status = 'active' and role = 'admin')
$$;

-- 自分が閲覧できるプロジェクト(削除済みは含まない)
create function private.visible_project_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.projects p
  where p.deleted_at is null and (
    private.is_admin()
    or (private.is_active() and exists (
      select 1 from public.project_members m where m.project_id = p.id and m.profile_id = auth.uid())))
$$;

create function private.can_view_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_project in (select private.visible_project_ids())
$$;

-- 代表者またはプロジェクト責任者
create function private.can_manage_project(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_view_project(p_project) and (
    private.is_admin() or exists (
      select 1 from public.project_members
      where project_id = p_project and profile_id = auth.uid() and role = 'lead'))
$$;

-- Realtime のチャンネルに参加できるか
create function private.can_join_topic(p_topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_topic = 'studio:all' then return private.is_active(); end if;
  if p_topic = 'studio:admin' then return private.is_admin(); end if;
  if p_topic = 'user:' || auth.uid()::text then return private.is_active(); end if;
  if p_topic ~ '^project:[0-9a-f-]{36}$' then
    return private.can_view_project(substr(p_topic, 9)::uuid);
  end if;
  return false;
exception when others then return false;
end $$;

-- Storage のパス <project_id>/<ファイル名> からプロジェクトIDを取り出す
create function private.path_project(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9._-]+$'
    then substr(p_name, 1, 36)::uuid end
$$;

-- GRANT ------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public;

grant select on
  public.profiles, public.member_accounts, public.fields, public.member_fields,
  public.projects, public.project_members, public.tasks, public.task_assignees,
  public.task_dependencies, public.events, public.event_attendees, public.proposals,
  public.proposal_versions, public.proposal_reviews, public.notifications, public.activity_logs
to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke execute on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- RLS --------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy "有効なメンバーは名簿を閲覧できる" on public.profiles
  for select to authenticated using ((select private.is_active()));
create policy "ログインIDは本人と代表者だけ" on public.member_accounts
  for select to authenticated
  using ((select private.is_admin()) or (profile_id = (select auth.uid()) and (select private.is_active())));
create policy "分野を閲覧できる" on public.fields
  for select to authenticated using ((select private.is_active()));
create policy "担当分野を閲覧できる" on public.member_fields
  for select to authenticated using ((select private.is_active()));

create policy "参加プロジェクトを閲覧できる" on public.projects
  for select to authenticated
  using (id in (select private.visible_project_ids()) or (select private.is_admin()));
create policy "参加プロジェクトの参加者を閲覧できる" on public.project_members
  for select to authenticated using (project_id in (select private.visible_project_ids()));

create policy "参加プロジェクトのタスクを閲覧できる" on public.tasks
  for select to authenticated
  using (project_id in (select private.visible_project_ids())
    and (deleted_at is null or (select private.is_admin())));
create policy "参加プロジェクトの担当者を閲覧できる" on public.task_assignees
  for select to authenticated using (project_id in (select private.visible_project_ids()));
create policy "参加プロジェクトの依存関係を閲覧できる" on public.task_dependencies
  for select to authenticated using (project_id in (select private.visible_project_ids()));

create policy "全体と参加プロジェクトの予定を閲覧できる" on public.events
  for select to authenticated
  using (((project_id is null and (select private.is_active()))
      or project_id in (select private.visible_project_ids()))
    and (deleted_at is null or (select private.is_admin())));
create policy "見える予定の参加者を閲覧できる" on public.event_attendees
  for select to authenticated using (event_id in (select id from public.events));

create policy "参加プロジェクトと自分の新規企画を閲覧できる" on public.proposals
  for select to authenticated
  using ((project_id in (select private.visible_project_ids())
      or (project_id is null and ((select private.is_admin())
        or (created_by = (select auth.uid()) and (select private.is_active())))))
    and (deleted_at is null or (select private.is_admin())));
create policy "見える企画書の変更履歴を閲覧できる" on public.proposal_versions
  for select to authenticated using (proposal_id in (select id from public.proposals));
create policy "見える企画書の確認結果を閲覧できる" on public.proposal_reviews
  for select to authenticated using (proposal_id in (select id from public.proposals));

create policy "自分の通知だけ閲覧できる" on public.notifications
  for select to authenticated
  using (profile_id = (select auth.uid()) and (select private.is_active()));

create policy "参加プロジェクトと自分の履歴を閲覧できる" on public.activity_logs
  for select to authenticated
  using ((select private.is_admin())
    or project_id in (select private.visible_project_ids())
    or (actor_id = (select auth.uid()) and (select private.is_active())));

-- Realtime: 変更の合図を受け取るだけ。送信ポリシーは作らない。
create policy "許可されたチャンネルだけ受信できる" on realtime.messages
  for select to authenticated using (private.can_join_topic((select realtime.topic())));

-- Storage ----------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-images', 'project-images', false, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "参加プロジェクトの画像を閲覧できる" on storage.objects
  for select to authenticated
  using (bucket_id = 'project-images' and private.can_view_project(private.path_project(name)));
create policy "責任者が画像を登録できる" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'project-images' and private.can_manage_project(private.path_project(name)));
create policy "責任者が画像を削除できる" on storage.objects
  for delete to authenticated
  using (bucket_id = 'project-images' and private.can_manage_project(private.path_project(name)));

-- 締め切りの判定は日本時間の日付で行う
create function private.today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Tokyo')::date $$;
