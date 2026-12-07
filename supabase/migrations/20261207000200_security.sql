-- ProdDock Workspace — permissions and row-level security
--
-- The application server connects as `postgres`, but every user request runs inside a transaction
-- that executes `set local role authenticated` and sets request.jwt.claims.sub to the verified user.
-- RLS therefore applies to all application reads and writes, exactly as it does for direct calls to
-- the Supabase REST API with the user's token.

-- ---------------------------------------------------------------------------------------------
-- Permission helpers (security definer so they can read membership without recursive RLS)
-- ---------------------------------------------------------------------------------------------
create or replace function app.uid() returns uuid
language sql stable as $$ select auth.uid() $$;

create or replace function app.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and is_active)
$$;

create or replace function app.is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and is_active and global_role = 'super_admin')
$$;

create or replace function app.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                 where id = auth.uid() and is_active and global_role in ('super_admin', 'operations'))
$$;

-- Any access (staff or client) to a workspace.
create or replace function app.has_workspace_access(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_super_admin() or exists (
    select 1 from workspace_members m join profiles p on p.id = m.user_id
    where m.workspace_id = ws and m.user_id = auth.uid() and p.is_active)
$$;

-- ProdDock staff assigned to the workspace (or any super admin).
create or replace function app.is_workspace_staff(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_super_admin() or exists (
    select 1 from workspace_members m join profiles p on p.id = m.user_id
    where m.workspace_id = ws and m.user_id = auth.uid() and p.is_active
      and m.role = 'operations' and p.global_role = 'operations')
$$;

create or replace function app.is_workspace_reviewer(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from workspace_members m join profiles p on p.id = m.user_id
    where m.workspace_id = ws and m.user_id = auth.uid() and p.is_active
      and m.role = 'client_reviewer' and p.global_role = 'client')
$$;

create or replace function app.can_publish(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_super_admin() or exists (
    select 1 from workspace_members m join profiles p on p.id = m.user_id
    where m.workspace_id = ws and m.user_id = auth.uid() and p.is_active
      and m.role = 'operations' and m.can_publish)
$$;

create or replace function app.can_delete(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_super_admin() or exists (
    select 1 from workspace_members m join profiles p on p.id = m.user_id
    where m.workspace_id = ws and m.user_id = auth.uid() and p.is_active
      and m.role = 'operations' and m.can_delete)
$$;

grant execute on all functions in schema app to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Grants: nothing for anon; authenticated gets table privileges that RLS then narrows.
-- ---------------------------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;

-- Audit history is append-only for every application role.
revoke update, delete, truncate on public.audit_events from authenticated;
-- Published history is immutable.
revoke update, delete, truncate on public.prospect_versions from authenticated;
revoke update, delete, truncate on public.approval_decisions from authenticated;
revoke update, delete, truncate on public.report_revisions from authenticated;
revoke update, delete, truncate on public.campaign_revisions from authenticated;
-- Operational records are archived, not deleted.
revoke delete, truncate on public.prospects, public.batches, public.campaigns, public.workspaces,
  public.client_organisations, public.outreach_events, public.responses, public.reports,
  public.exclusions, public.meetings, public.opportunities, public.comments, public.profiles
  from authenticated;

-- ---------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- profiles: yourself, all staff see everyone, clients see people who share a workspace with them.
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or app.is_staff() or exists (
    select 1 from workspace_members a join workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = profiles.id)
  or exists (select 1 from campaigns c where c.assigned_staff_id = profiles.id
             and app.has_workspace_access(c.workspace_id))
);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- Role/activation changes go through app.admin_* functions (super admin only); see below.
create or replace function app.guard_profile_update() returns trigger
language plpgsql as $$
begin
  if current_setting('app.admin_profile_change', true) is distinct from 'on'
     and (new.global_role is distinct from old.global_role or new.is_active is distinct from old.is_active
          or new.email is distinct from old.email) then
    raise exception 'PERMISSION: role, email and activation can only be changed by a super admin';
  end if;
  return new;
end $$;
create trigger guard_profile_update before update on public.profiles
  for each row execute function app.guard_profile_update();

create policy client_orgs_select on public.client_organisations for select to authenticated using (
  app.is_staff() and (app.is_super_admin() or exists (
    select 1 from workspaces w where w.client_org_id = client_organisations.id and app.is_workspace_staff(w.id)))
  or exists (select 1 from workspaces w where w.client_org_id = client_organisations.id
             and app.has_workspace_access(w.id))
);
create policy client_orgs_write on public.client_organisations for all to authenticated
  using (app.is_super_admin()) with check (app.is_super_admin());

create policy workspaces_select on public.workspaces for select to authenticated
  using (app.has_workspace_access(id));
create policy workspaces_write on public.workspaces for all to authenticated
  using (app.is_super_admin()) with check (app.is_super_admin());

create policy members_select on public.workspace_members for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy members_write on public.workspace_members for all to authenticated
  using (app.is_super_admin()) with check (app.is_super_admin());

-- Campaign configuration: readable by everyone in the workspace (the agreed operating parameters),
-- editable by assigned staff.
create policy campaigns_select on public.campaigns for select to authenticated
  using (app.has_workspace_access(workspace_id) and (status <> 'draft' or app.is_workspace_staff(workspace_id)));
create policy campaigns_insert on public.campaigns for insert to authenticated
  with check (app.is_workspace_staff(workspace_id));
create policy campaigns_update on public.campaigns for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy campaign_revisions_select on public.campaign_revisions for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy campaign_revisions_insert on public.campaign_revisions for insert to authenticated
  with check (app.is_workspace_staff(workspace_id) and changed_by = auth.uid());

create policy scorecards_select on public.scorecard_templates for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy scorecards_write on public.scorecard_templates for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy criteria_select on public.scorecard_criteria for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy criteria_write on public.scorecard_criteria for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Batches: clients never see draft or ready batches.
create policy batches_select on public.batches for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and status not in ('draft', 'ready') and published_at is not null)
);
create policy batches_insert on public.batches for insert to authenticated
  with check (app.is_workspace_staff(workspace_id) and status in ('draft', 'ready'));
create policy batches_update on public.batches for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Working research records are staff-only. Clients read published snapshots (prospect_versions)
-- and the client_prospects view, which exposes statuses but never working drafts or internal data.
create policy prospects_staff on public.prospects for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy prospect_internal_staff on public.prospect_internal for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy contacts_staff on public.prospect_contacts for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy evidence_staff on public.prospect_evidence for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy assessments_staff on public.score_assessments for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy versions_select on public.prospect_versions for select to authenticated
  using (app.has_workspace_access(workspace_id));
-- versions are written only by app.publish_* (security definer).

create policy decisions_select on public.approval_decisions for select to authenticated
  using (app.has_workspace_access(workspace_id));
-- decisions are written only by app.record_* (security definer).

-- Message drafts: clients only see drafts that were submitted for their approval.
create policy drafts_select on public.outreach_drafts for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and status in ('submitted', 'approved', 'changes_requested', 'used'))
);
create policy drafts_write on public.outreach_drafts for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Outreach events contain internal notes, so clients read them through client_outreach_events.
create policy outreach_staff on public.outreach_events for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy responses_select on public.responses for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy responses_write on public.responses for insert to authenticated
  with check (app.is_workspace_staff(workspace_id));
create policy responses_update on public.responses for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy opportunities_select on public.opportunities for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy opportunities_insert on public.opportunities for insert to authenticated
  with check (app.is_workspace_staff(workspace_id));
create policy opportunities_update on public.opportunities for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy meetings_select on public.meetings for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy meetings_insert on public.meetings for insert to authenticated
  with check (app.is_workspace_staff(workspace_id));
create policy meetings_update on public.meetings for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Comments: internal comments are never visible to client users. Client viewers are read-only.
create policy comments_select on public.comments for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and visibility = 'shared')
);
create policy comments_insert on public.comments for insert to authenticated with check (
  author_id = auth.uid() and resolved_at is null and (
    (app.is_workspace_staff(workspace_id) and author_is_staff)
    or (app.is_workspace_reviewer(workspace_id) and not author_is_staff and visibility = 'shared')
  )
);
-- resolve / reopen goes through app.set_comment_resolved.

create policy exclusions_staff on public.exclusions for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Working report drafts are staff-only; clients read immutable published revisions.
create policy reports_staff on public.reports for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy report_revisions_select on public.report_revisions for select to authenticated
  using (app.has_workspace_access(workspace_id));
create policy report_revisions_insert on public.report_revisions for insert to authenticated
  with check (app.can_publish(workspace_id) and published_by = auth.uid());

create policy attachments_select on public.attachments for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and client_visible and archived_at is null)
);
create policy attachments_write on public.attachments for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

create policy notifications_own on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- inserted only through app.notify (security definer).
revoke insert, delete on public.notifications from authenticated;

create policy audit_select on public.audit_events for select to authenticated using (
  app.is_super_admin() or (workspace_id is not null and app.is_workspace_staff(workspace_id))
);
-- inserted only through app.log_event (security definer). Clients read client_activity.
revoke insert on public.audit_events from authenticated;
