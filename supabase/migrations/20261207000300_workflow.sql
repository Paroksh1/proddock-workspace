-- ProdDock Workspace — workflow functions, business-rule triggers, client-safe views and metrics.

-- ---------------------------------------------------------------------------------------------
-- Profiles administration (super admin)
-- ---------------------------------------------------------------------------------------------
create policy profiles_admin_insert on public.profiles for insert to authenticated
  with check (app.is_super_admin());
create policy profiles_admin_update on public.profiles for update to authenticated
  using (app.is_super_admin()) with check (app.is_super_admin());

-- ---------------------------------------------------------------------------------------------
-- Cross-tenant integrity: child rows must belong to the same workspace as their parents.
-- ---------------------------------------------------------------------------------------------
create or replace function app.enforce_workspace_consistency() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ws uuid;
  ok boolean := true;
begin
  case tg_table_name
    when 'prospects' then
      select workspace_id into ws from campaigns where id = new.campaign_id;
      ok := ws = new.workspace_id;
      if ok and new.batch_id is not null then
        ok := exists (select 1 from batches b where b.id = new.batch_id
                      and b.workspace_id = new.workspace_id and b.campaign_id = new.campaign_id);
      end if;
    when 'batches', 'reports', 'campaign_revisions' then
      select workspace_id into ws from campaigns where id = new.campaign_id;
      ok := ws = new.workspace_id;
    when 'exclusions' then
      if new.campaign_id is not null then
        select workspace_id into ws from campaigns where id = new.campaign_id;
        ok := ws = new.workspace_id;
      end if;
    when 'scorecard_criteria' then
      select workspace_id into ws from scorecard_templates where id = new.template_id;
      ok := ws = new.workspace_id;
    when 'campaigns' then
      if new.scorecard_template_id is not null then
        select workspace_id into ws from scorecard_templates where id = new.scorecard_template_id;
        ok := ws = new.workspace_id;
      end if;
    when 'comments' then
      ok := case new.target_type
        when 'prospect' then exists (select 1 from prospects where id = new.target_id and workspace_id = new.workspace_id)
        when 'batch' then exists (select 1 from batches where id = new.target_id and workspace_id = new.workspace_id)
        when 'campaign' then exists (select 1 from campaigns where id = new.target_id and workspace_id = new.workspace_id)
        when 'report' then exists (select 1 from reports where id = new.target_id and workspace_id = new.workspace_id)
        when 'meeting' then exists (select 1 from meetings where id = new.target_id and workspace_id = new.workspace_id)
        else false end;
      -- Clients may only comment on things they can see.
      if ok and not new.author_is_staff then
        ok := case new.target_type
          when 'prospect' then exists (select 1 from prospects where id = new.target_id and current_version_id is not null)
          when 'batch' then exists (select 1 from batches where id = new.target_id and published_at is not null)
          when 'report' then exists (select 1 from report_revisions where report_id = new.target_id)
          else true end;
      end if;
      if ok and new.parent_id is not null then
        ok := exists (select 1 from comments c where c.id = new.parent_id and c.target_id = new.target_id
                      and c.parent_id is null and (c.visibility = new.visibility or new.author_is_staff));
      end if;
    else
      -- prospect children
      select workspace_id into ws from prospects where id = new.prospect_id;
      ok := ws = new.workspace_id;
  end case;
  if not coalesce(ok, false) then
    raise exception 'INTEGRITY: % references a record outside its workspace', tg_table_name;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['prospects','batches','reports','campaign_revisions','exclusions','scorecard_criteria',
    'campaigns','comments','prospect_internal','prospect_contacts','prospect_evidence','score_assessments',
    'outreach_drafts','outreach_events','responses','opportunities','meetings','attachments']
  loop
    execute format('create trigger workspace_consistency before insert or update on public.%I
                    for each row execute function app.enforce_workspace_consistency()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Audit and notifications
-- ---------------------------------------------------------------------------------------------
create or replace function app.actor_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), 'System')
$$;

create or replace function app.log_event(
  p_ws uuid, p_action text, p_entity_type text, p_entity_id uuid, p_summary text,
  p_before jsonb default null, p_after jsonb default null, p_client_visible boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not app.is_active_user() then raise exception 'PERMISSION: inactive user'; end if;
  if p_ws is null and not app.is_staff() then raise exception 'PERMISSION: global events are staff-only'; end if;
  if p_ws is not null and not app.has_workspace_access(p_ws) then raise exception 'PERMISSION: no workspace access'; end if;
  insert into audit_events (workspace_id, actor_id, action, entity_type, entity_id, summary,
                            before_values, after_values, client_visible)
  values (p_ws, auth.uid(), p_action, p_entity_type, p_entity_id, p_summary, p_before, p_after, p_client_visible)
  returning id into v_id;
  return v_id;
end $$;

-- audience: 'clients' (reviewers + viewers), 'reviewers', 'staff' (assigned operations + super admins)
-- Unread notifications with the same group_key are merged (count incremented) to avoid overload.
-- p_once: skip recipients who already have any notification with this group_key (for date-based alerts).
create or replace function app.notify(
  p_ws uuid, p_audience text, p_kind text, p_title text, p_body text, p_link text,
  p_group_key text default null, p_once boolean default false
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
  existing uuid;
begin
  if not app.has_workspace_access(p_ws) then raise exception 'PERMISSION: no workspace access'; end if;
  for r in
    select p.id from profiles p
    where p.is_active and p.id is distinct from auth.uid() and (
      (p_audience in ('clients', 'reviewers') and exists (
        select 1 from workspace_members m where m.workspace_id = p_ws and m.user_id = p.id
          and m.role = any (case when p_audience = 'clients' then array['client_reviewer','client_viewer']
                                 else array['client_reviewer'] end)))
      or (p_audience = 'staff' and (p.global_role = 'super_admin' or exists (
        select 1 from workspace_members m where m.workspace_id = p_ws and m.user_id = p.id and m.role = 'operations'))))
  loop
    if p_group_key is not null and p_once and exists (
         select 1 from notifications where user_id = r.id and group_key = p_group_key) then
      continue;
    end if;
    existing := null;
    if p_group_key is not null then
      select id into existing from notifications
      where user_id = r.id and group_key = p_group_key and read_at is null
      order by created_at desc limit 1;
    end if;
    if existing is not null then
      update notifications set count = count + 1, title = p_title, body = p_body, link = p_link, created_at = now()
      where id = existing;
    else
      insert into notifications (user_id, workspace_id, kind, title, body, link, group_key)
      values (r.id, p_ws, p_kind, p_title, p_body, p_link, p_group_key);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Client-safe research snapshot. This is the only representation of research a client ever reads.
-- It deliberately excludes prospect_internal and any internal notes.
-- ---------------------------------------------------------------------------------------------
create or replace function app.build_prospect_snapshot(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p prospects;
  s score_assessments;
  t scorecard_templates;
begin
  select * into p from prospects where id = p_id;
  if p.id is null then raise exception 'NOT_FOUND: prospect'; end if;
  if not app.is_workspace_staff(p.workspace_id) then raise exception 'PERMISSION: staff only'; end if;
  select * into s from score_assessments where prospect_id = p_id and is_current order by created_at desc limit 1;
  if s.template_id is not null then select * into t from scorecard_templates where id = s.template_id; end if;
  return jsonb_build_object(
    'organisation', jsonb_build_object(
      'name', p.organisation_name, 'website', p.website, 'industry', p.industry, 'category', p.category,
      'country', p.country, 'region', p.region, 'city', p.city, 'address', p.address,
      'description', p.description, 'parent_company', p.parent_company, 'project_name', p.project_name),
    'research', jsonb_build_object(
      'opportunity_summary', p.opportunity_summary, 'project_identified', p.project_identified,
      'relevance', p.relevance, 'why_now', p.why_now, 'relevant_service', p.relevant_service,
      'business_requirement', p.business_requirement, 'project_stage', p.project_stage,
      'timeframe', p.timeframe, 'commercial_opportunity', p.commercial_opportunity, 'risks', p.risks,
      'competitor_relationship', p.competitor_relationship, 'needs_verification', p.needs_verification),
    'findings', p.findings,
    'rationale', jsonb_build_object(
      'primary_reason', p.primary_reason, 'positioning', p.positioning,
      'personalisation_angle', p.personalisation_angle, 'value_proposition', p.value_proposition,
      'opening_approach', p.opening_approach, 'client_service', p.client_service,
      'suggested_next_action', p.suggested_next_action, 'objections', p.objections),
    'priority', p.priority,
    'confidence', p.confidence,
    'score', case when s.id is null then null else jsonb_build_object(
      'total', s.total, 'max', s.max_score, 'threshold', s.threshold, 'criteria', s.criteria,
      'breakdown_established', s.breakdown_established, 'note', s.note,
      'template_name', t.name, 'template_version', s.template_version) end,
    'contacts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'full_name', c.full_name, 'job_title', c.job_title, 'department', c.department,
        'email', c.email, 'verification_status', c.verification_status, 'profile_url', c.profile_url,
        'phone', c.phone, 'source', c.source, 'relevance', c.relevance, 'is_primary', c.is_primary,
        'last_verified_on', c.last_verified_on) order by c.is_primary desc, c.sort, c.created_at)
      from prospect_contacts c where c.prospect_id = p_id), '[]'::jsonb),
    'evidence', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'publication', e.publication, 'url', e.url,
        'published_on', e.published_on, 'accessed_on', e.accessed_on, 'finding', e.finding,
        'reliability', e.reliability, 'note', e.note) order by e.sort, e.created_at)
      from prospect_evidence e where e.prospect_id = p_id), '[]'::jsonb),
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename,
        'size_bytes', a.size_bytes) order by a.created_at)
      from attachments a where a.prospect_id = p_id and a.client_visible and a.archived_at is null), '[]'::jsonb)
  );
end $$;

-- The fields whose change invalidates an approval: organisation, website, project, primary contact,
-- and the outreach rationale.
create or replace function app.material_signature(s jsonb) returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'name', lower(trim(s->'organisation'->>'name')),
    'website', app.domain_of(s->'organisation'->>'website'),
    'project', lower(trim(coalesce(s->'organisation'->>'project_name', ''))),
    'primary_contact', (select jsonb_build_object('name', lower(trim(coalesce(c->>'full_name', ''))),
                                                 'email', lower(trim(coalesce(c->>'email', ''))))
                        from jsonb_array_elements(coalesce(s->'contacts', '[]'::jsonb)) c
                        order by (c->>'is_primary')::boolean desc limit 1),
    'rationale', s->'rationale')
$$;

-- Recompute "has unpublished changes" and "pending material change" after an edit.
create or replace function app.refresh_change_flags(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  live jsonb;
  pub jsonb;
begin
  select * into p from prospects where id = p_id;
  if not app.is_workspace_staff(p.workspace_id) then raise exception 'PERMISSION: staff only'; end if;
  if p.current_version_id is null then
    update prospects set has_unpublished_changes = false, pending_material_change = false where id = p_id;
    return;
  end if;
  live := app.build_prospect_snapshot(p_id);
  select snapshot into pub from prospect_versions where id = p.current_version_id;
  update prospects set
    has_unpublished_changes = live is distinct from pub,
    pending_material_change = app.material_signature(live) is distinct from app.material_signature(pub)
  where id = p_id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Outreach gating (applies to every write path, including direct API calls)
-- ---------------------------------------------------------------------------------------------
create or replace function app.outreach_block_reason(p prospects, p_stage text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  c campaigns;
  ex exclusions;
begin
  select * into c from campaigns where id = p.campaign_id;
  if p.archived_at is not null then return 'The prospect is archived.'; end if;
  if p.do_not_contact then return 'The prospect is marked do not contact.'; end if;
  if p.approval_status = 'rejected' then return 'The client rejected this prospect.'; end if;
  if p.approval_status = 'withdrawn' then return 'The client withdrew approval for this prospect.'; end if;
  if c.approval_required and p.approval_status <> 'approved' then
    return format('Client approval is required before outreach (current status: %s).',
                  replace(p.approval_status, '_', ' '));
  end if;
  if not c.approval_required and p.approval_status in ('changes_requested', 'on_hold') then
    return format('The client placed this prospect %s.', replace(p.approval_status, '_', ' '));
  end if;
  if c.approval_required and p.pending_material_change then
    return 'Material research changes have not been re-approved by the client.';
  end if;
  select * into ex from exclusions e
  where e.workspace_id = p.workspace_id and e.lifted_at is null
    and (e.scope = 'workspace' or e.campaign_id = p.campaign_id)
    and ((e.normalized_org is not null and e.normalized_org = p.normalized_name)
         or (e.domain is not null and (e.domain = p.domain or exists (
               select 1 from prospect_contacts pc where pc.prospect_id = p.id
                 and (pc.email_normalized = lower(e.domain_or_email) or app.domain_of(pc.email) = e.domain)))))
  limit 1;
  if ex.id is not null then
    return format('Matches the exclusion list (%s).', replace(ex.reason, '_', ' '));
  end if;
  if p_stage = 'ready' and c.message_approval_required and not exists (
       select 1 from outreach_drafts d where d.prospect_id = p.id and d.status in ('approved', 'used')) then
    return 'This campaign requires client approval of the email draft before outreach.';
  end if;
  return null;
end $$;

create or replace function app.guard_prospect_outreach() returns trigger
language plpgsql as $$
declare reason text;
begin
  if new.outreach_status is distinct from old.outreach_status
     and new.outreach_status in ('message_prepared', 'ready', 'scheduled', 'initial_sent',
                                 'follow_up_pending', 'awaiting_response')
     and coalesce(current_setting('app.outreach_exception', true), '') <> 'on' then
    reason := app.outreach_block_reason(new, case when new.outreach_status = 'message_prepared'
                                                  then 'prepare' else 'ready' end);
    if reason is not null then
      raise exception 'OUTREACH_BLOCKED: %', reason;
    end if;
  end if;
  return new;
end $$;
create trigger guard_prospect_outreach before update of outreach_status on public.prospects
  for each row execute function app.guard_prospect_outreach();

create or replace function app.guard_outreach_event() returns trigger
language plpgsql as $$
declare
  p prospects;
  reason text;
begin
  if new.kind in ('initial', 'follow_up', 'scheduled') then
    select * into p from prospects where id = new.prospect_id;
    reason := app.outreach_block_reason(p, 'ready');
    if reason is not null then
      if not new.is_exception then
        raise exception 'OUTREACH_BLOCKED: %', reason;
      end if;
      if not app.can_publish(new.workspace_id) then
        raise exception 'PERMISSION: only staff with publishing rights can record an exception';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger guard_outreach_event before insert on public.outreach_events
  for each row execute function app.guard_outreach_event();

-- Recorded history is corrected by new records, not rewritten.
create or replace function app.guard_outreach_event_update() returns trigger
language plpgsql as $$
begin
  if new.kind is distinct from old.kind or new.occurred_at is distinct from old.occurred_at
     or new.body is distinct from old.body or new.subject is distinct from old.subject
     or new.recipient_email is distinct from old.recipient_email or new.prospect_id is distinct from old.prospect_id then
    raise exception 'IMMUTABLE: recorded outreach cannot be rewritten; record a correction instead';
  end if;
  return new;
end $$;
create trigger guard_outreach_event_update before update on public.outreach_events
  for each row execute function app.guard_outreach_event_update();

-- ---------------------------------------------------------------------------------------------
-- Batches
-- ---------------------------------------------------------------------------------------------
create or replace function app.refresh_batch_status(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  b batches;
  pending integer;
  decided integer;
begin
  select * into b from batches where id = p_batch;
  if b.id is null or b.status not in ('published', 'under_review', 'partially_reviewed', 'review_completed') then
    return;
  end if;
  select count(*) filter (where approval_status = 'pending_approval'),
         count(*) filter (where approval_status in ('approved','rejected','changes_requested','on_hold','withdrawn'))
    into pending, decided
  from prospects where batch_id = p_batch and archived_at is null;
  if decided > 0 and pending = 0 then
    update batches set status = 'review_completed', review_completed_at = coalesce(review_completed_at, now())
    where id = p_batch;
  elsif decided > 0 then
    update batches set status = 'partially_reviewed', review_completed_at = null where id = p_batch;
  end if;
end $$;

create or replace function app.mark_batch_viewed(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b batches;
begin
  select * into b from batches where id = p_batch;
  if b.id is null or not app.has_workspace_access(b.workspace_id) or app.is_workspace_staff(b.workspace_id) then
    return;
  end if;
  update batches set first_viewed_at = coalesce(first_viewed_at, now()),
                     status = case when status = 'published' then 'under_review' else status end
  where id = p_batch and published_at is not null;
end $$;

create or replace function app.publish_batch(p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b batches;
  c campaigns;
  ws workspaces;
  r record;
  v_id uuid;
  n integer := 0;
  not_ready integer;
  snap jsonb;
begin
  select * into b from batches where id = p_batch for update;
  if b.id is null then raise exception 'NOT_FOUND: batch'; end if;
  if not app.can_publish(b.workspace_id) then raise exception 'PERMISSION: you do not have publishing rights'; end if;
  if b.status not in ('draft', 'ready') then raise exception 'INVALID: this batch has already been published'; end if;
  select * into c from campaigns where id = b.campaign_id;
  select * into ws from workspaces where id = b.workspace_id;
  select count(*) into not_ready from prospects
   where batch_id = p_batch and archived_at is null and research_status in ('draft', 'in_progress');
  if not_ready > 0 then
    raise exception 'INVALID: % prospect(s) in this batch are still drafts. Mark them ready or remove them.', not_ready;
  end if;
  for r in select id from prospects where batch_id = p_batch and archived_at is null
           and current_version_id is null order by created_at for update loop
    snap := app.build_prospect_snapshot(r.id);
    insert into prospect_versions (prospect_id, workspace_id, campaign_id, batch_id, version_number, kind,
                                   snapshot, published_by)
    values (r.id, b.workspace_id, b.campaign_id, p_batch, 1, 'initial', snap, auth.uid())
    returning id into v_id;
    update prospects set current_version_id = v_id, current_version_number = 1, research_status = 'published',
      approval_status = case when c.approval_required then 'pending_approval' else 'not_required' end,
      first_published_at = now(), last_published_at = now(), has_unpublished_changes = false,
      pending_material_change = false, last_activity_at = now()
    where id = r.id;
    insert into approval_decisions (prospect_id, workspace_id, version_id, decision, previous_status, new_status, decided_by)
    values (r.id, b.workspace_id, v_id, case when c.approval_required then 'submitted' else 'not_required' end,
            'not_submitted', case when c.approval_required then 'pending_approval' else 'not_required' end, auth.uid());
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'INVALID: there are no unpublished prospects in this batch'; end if;
  update batches set status = 'published', published_at = now(), published_by = auth.uid() where id = p_batch;
  perform app.log_event(b.workspace_id, 'batch.published', 'batch', p_batch,
    format('ProdDock published %s with %s prospect%s.', b.title, n, case when n = 1 then '' else 's' end),
    null, jsonb_build_object('prospects', n), true);
  perform app.notify(b.workspace_id, 'clients', 'batch_published',
    format('New research batch: %s', b.title),
    format('%s prospect%s ready for your review.', n, case when n = 1 then ' is' else 's are' end),
    format('/c/%s/batches/%s', ws.slug, p_batch), 'batch:' || p_batch);
  return n;
end $$;

-- Publish an updated version of an already-published prospect.
-- p_kind: 'revision' (requires renewed approval) or 'minor_correction' (keeps the decision unless the
-- change is material, in which case it is treated as a revision).
create or replace function app.publish_revision(p_prospect uuid, p_kind text, p_summary text) returns text
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  c campaigns;
  ws workspaces;
  prev jsonb;
  snap jsonb;
  material boolean;
  eff_kind text;
  v_id uuid;
  new_approval text;
begin
  select * into p from prospects where id = p_prospect for update;
  if p.id is null then raise exception 'NOT_FOUND: prospect'; end if;
  if not app.can_publish(p.workspace_id) then raise exception 'PERMISSION: you do not have publishing rights'; end if;
  if p.current_version_id is null then raise exception 'INVALID: publish this prospect through a research batch first'; end if;
  if p_kind not in ('revision', 'minor_correction') then raise exception 'INVALID: unknown revision type'; end if;
  if length(trim(coalesce(p_summary, ''))) = 0 then raise exception 'INVALID: describe what changed'; end if;
  select * into c from campaigns where id = p.campaign_id;
  select * into ws from workspaces where id = p.workspace_id;
  select snapshot into prev from prospect_versions where id = p.current_version_id;
  snap := app.build_prospect_snapshot(p_prospect);
  if snap = prev then raise exception 'INVALID: there are no changes to publish'; end if;
  material := app.material_signature(snap) is distinct from app.material_signature(prev);
  eff_kind := p_kind;
  if material or p.approval_status in ('changes_requested', 'pending_approval', 'on_hold', 'withdrawn') then
    eff_kind := 'revision';
  end if;
  insert into prospect_versions (prospect_id, workspace_id, campaign_id, batch_id, version_number, kind,
                                 material_change, change_summary, snapshot, published_by)
  values (p_prospect, p.workspace_id, p.campaign_id, p.batch_id, p.current_version_number + 1, eff_kind,
          material, p_summary, snap, auth.uid())
  returning id into v_id;

  if eff_kind = 'revision' and p.approval_status <> 'rejected' then
    new_approval := case when c.approval_required then 'pending_approval' else 'not_required' end;
    update prospects set current_version_id = v_id, current_version_number = p.current_version_number + 1,
      research_status = 'published', approval_status = new_approval, hold_revisit_on = null,
      outreach_status = case when outreach_status in ('message_prepared','ready','scheduled') and c.approval_required
                             then 'paused' else outreach_status end,
      last_published_at = now(), has_unpublished_changes = false, pending_material_change = false,
      last_activity_at = now()
    where id = p_prospect;
    insert into approval_decisions (prospect_id, workspace_id, version_id, decision, comment, previous_status,
                                    new_status, decided_by)
    values (p_prospect, p.workspace_id, v_id, 'resubmitted', p_summary, p.approval_status, new_approval, auth.uid());
    perform app.log_event(p.workspace_id, 'prospect.resubmitted', 'prospect', p_prospect,
      format('ProdDock revised %s and resubmitted it for review.', p.organisation_name),
      jsonb_build_object('version', p.current_version_number), jsonb_build_object('version', p.current_version_number + 1,
      'summary', p_summary), true);
    perform app.notify(p.workspace_id, 'clients', 'prospect_revised',
      format('Revised prospect ready for review: %s', p.organisation_name), p_summary,
      format('/c/%s/review/%s', ws.slug, p_prospect), 'revised:' || p_prospect);
  else
    -- Minor correction (or a revision of a rejected record): decision stands, history is recorded.
    update prospects set current_version_id = v_id, current_version_number = p.current_version_number + 1,
      research_status = case when research_status = 'revision_required' then 'published' else research_status end,
      last_published_at = now(), has_unpublished_changes = false, pending_material_change = false,
      last_activity_at = now()
    where id = p_prospect;
    perform app.log_event(p.workspace_id, 'prospect.corrected', 'prospect', p_prospect,
      format('ProdDock published a correction to %s: %s', p.organisation_name, p_summary),
      jsonb_build_object('version', p.current_version_number), jsonb_build_object('version', p.current_version_number + 1),
      true);
  end if;
  if p.batch_id is not null then perform app.refresh_batch_status(p.batch_id); end if;
  return eff_kind;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Client decisions (approve / reject / request changes / hold / withdraw approval)
-- ---------------------------------------------------------------------------------------------
create or replace function app.record_client_decision(
  p_prospects uuid[], p_decision text, p_reason text, p_comment text, p_revisit date
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  ws workspaces;
  pid uuid;
  applied integer := 0;
  grp uuid := case when array_length(p_prospects, 1) > 1 then gen_random_uuid() end;
  batches_touched uuid[] := '{}';
  names text[] := '{}';
  the_ws uuid;
  verb text;
  link text;
  b uuid;
begin
  if p_decision not in ('approved', 'rejected', 'changes_requested', 'on_hold', 'withdrawn') then
    raise exception 'INVALID: unknown decision';
  end if;
  if coalesce(array_length(p_prospects, 1), 0) = 0 then raise exception 'INVALID: select at least one prospect'; end if;
  if p_decision = 'rejected' and p_reason is null then raise exception 'INVALID: choose a reason for rejecting'; end if;
  if p_decision = 'rejected' and p_reason = 'other' and length(trim(coalesce(p_comment, ''))) = 0 then
    raise exception 'INVALID: explain the reason for rejecting';
  end if;
  if p_decision = 'changes_requested' and length(trim(coalesce(p_comment, ''))) = 0 then
    raise exception 'INVALID: describe the changes you need';
  end if;
  if p_decision = 'withdrawn' and length(trim(coalesce(p_comment, ''))) = 0 then
    raise exception 'INVALID: explain why approval is being withdrawn';
  end if;

  foreach pid in array p_prospects loop
    select * into p from prospects where id = pid for update;
    if p.id is null or not app.is_workspace_reviewer(p.workspace_id) then
      raise exception 'PERMISSION: you cannot review this prospect';
    end if;
    if the_ws is null then the_ws := p.workspace_id;
    elsif the_ws <> p.workspace_id then raise exception 'INVALID: prospects span workspaces'; end if;
    if p.current_version_id is null or p.archived_at is not null then
      raise exception 'INVALID: % is not available for review', p.organisation_name;
    end if;
    if p_decision = 'withdrawn' then
      if p.approval_status <> 'approved' then
        raise exception 'INVALID: only approved prospects can have approval withdrawn (%).', p.organisation_name;
      end if;
    elsif p.approval_status = 'approved' then
      raise exception 'INVALID: % is already approved. Withdraw the approval first.', p.organisation_name;
    elsif p.approval_status not in ('pending_approval', 'on_hold', 'changes_requested', 'rejected', 'withdrawn', 'not_required') then
      raise exception 'INVALID: % cannot be reviewed in its current state.', p.organisation_name;
    end if;
    if p.approval_status = p_decision and p_decision <> 'on_hold' then
      continue; -- nothing to change
    end if;

    insert into approval_decisions (prospect_id, workspace_id, version_id, decision, reason_code, comment, revisit_on,
                                    previous_status, new_status, bulk_group, decided_by)
    values (pid, p.workspace_id, p.current_version_id, p_decision,
            case when p_decision = 'rejected' then p_reason end, nullif(trim(coalesce(p_comment, '')), ''),
            case when p_decision = 'on_hold' then p_revisit end, p.approval_status, p_decision, grp, auth.uid());

    update prospects set
      approval_status = p_decision,
      hold_revisit_on = case when p_decision = 'on_hold' then p_revisit else null end,
      research_status = case when p_decision = 'changes_requested' then 'revision_required'
                             when research_status = 'revision_required' then 'published' else research_status end,
      outreach_status = case when p_decision <> 'approved' and outreach_status in ('message_prepared', 'ready', 'scheduled')
                             then 'paused' else outreach_status end,
      last_activity_at = now()
    where id = pid;

    if p.batch_id is not null and not (p.batch_id = any (batches_touched)) then
      batches_touched := batches_touched || p.batch_id;
    end if;
    names := names || p.organisation_name;
    applied := applied + 1;
  end loop;

  foreach b in array batches_touched loop perform app.refresh_batch_status(b); end loop;

  if applied > 0 then
    select * into ws from workspaces where id = the_ws;
    verb := case p_decision when 'approved' then 'approved' when 'rejected' then 'rejected'
                            when 'changes_requested' then 'requested changes to'
                            when 'on_hold' then 'placed on hold' else 'withdrew approval for' end;
    perform app.log_event(the_ws, 'approval.' || p_decision, 'prospect',
      case when applied = 1 then p_prospects[1] end,
      case when applied = 1 then format('%s %s %s.', app.actor_name(), verb, names[1])
           else format('%s %s %s prospects.', app.actor_name(), verb, applied) end,
      null, jsonb_build_object('prospects', to_jsonb(p_prospects), 'reason', p_reason, 'comment', p_comment),
      true);
    link := case when applied = 1 then format('/admin/prospects/%s', p_prospects[1]) else '/admin/approvals' end;
    perform app.notify(the_ws, 'staff', 'client_decision',
      case when applied = 1 then format('%s %s %s', app.actor_name(), verb, names[1])
           else format('%s %s %s prospects', app.actor_name(), verb, applied) end,
      case when p_decision in ('changes_requested', 'withdrawn', 'rejected') then p_comment end,
      link,
      case when p_decision in ('approved', 'on_hold') then format('decisions:%s:%s:%s', the_ws, p_decision, current_date) end);
  end if;
  return applied;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Message approval (optional per campaign)
-- ---------------------------------------------------------------------------------------------
create or replace function app.decide_message_draft(p_draft uuid, p_decision text, p_feedback text) returns void
language plpgsql security definer set search_path = public as $$
declare
  d outreach_drafts;
  p prospects;
begin
  select * into d from outreach_drafts where id = p_draft for update;
  if d.id is null or not app.is_workspace_reviewer(d.workspace_id) then
    raise exception 'PERMISSION: you cannot review this message';
  end if;
  if d.status <> 'submitted' then raise exception 'INVALID: this message is not awaiting approval'; end if;
  if p_decision not in ('approved', 'changes_requested') then raise exception 'INVALID: unknown decision'; end if;
  if p_decision = 'changes_requested' and length(trim(coalesce(p_feedback, ''))) = 0 then
    raise exception 'INVALID: describe the changes you need';
  end if;
  select * into p from prospects where id = d.prospect_id;
  update outreach_drafts set status = p_decision, client_feedback = nullif(trim(coalesce(p_feedback, '')), ''),
    decided_by = auth.uid(), decided_at = now() where id = p_draft;
  perform app.log_event(d.workspace_id, 'message.' || p_decision, 'prospect', d.prospect_id,
    format('%s %s the proposed email to %s (version %s).', app.actor_name(),
           case when p_decision = 'approved' then 'approved' else 'requested changes to' end,
           p.organisation_name, d.version), null, null, true);
  perform app.notify(d.workspace_id, 'staff', 'message_decision',
    format('%s %s the email draft for %s', app.actor_name(),
           case when p_decision = 'approved' then 'approved' else 'requested changes to' end, p.organisation_name),
    p_feedback, format('/admin/prospects/%s?tab=outreach', d.prospect_id), null);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Comments: resolve / reopen
-- ---------------------------------------------------------------------------------------------
create or replace function app.set_comment_resolved(p_comment uuid, p_resolved boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c comments;
begin
  select * into c from comments where id = p_comment;
  if c.id is null or c.parent_id is not null then raise exception 'NOT_FOUND: discussion'; end if;
  if not (app.is_workspace_staff(c.workspace_id)
          or (c.visibility = 'shared' and app.is_workspace_reviewer(c.workspace_id))) then
    raise exception 'PERMISSION: you cannot change this discussion';
  end if;
  update comments set resolved_at = case when p_resolved then now() end,
                      resolved_by = case when p_resolved then auth.uid() end
  where id = p_comment;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Duplicate detection and exclusion checks (stored records only)
-- ---------------------------------------------------------------------------------------------
create or replace function app.find_duplicates(
  p_ws uuid, p_name text, p_website text, p_emails text[], p_project text, p_exclude uuid
) returns table (prospect_id uuid, organisation_name text, project_name text, campaign_name text,
                 research_status text, approval_status text, reasons text[])
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  n text := app.normalize_org(p_name);
  d text := app.domain_of(p_website);
  pr text := lower(trim(coalesce(p_project, '')));
  em text[] := (select coalesce(array_agg(lower(trim(e))), '{}') from unnest(coalesce(p_emails, '{}')) e
                where length(trim(e)) > 0);
begin
  if not app.is_workspace_staff(p_ws) then raise exception 'PERMISSION: staff only'; end if;
  return query
  select p.id, p.organisation_name, p.project_name, c.name, p.research_status, p.approval_status,
    array_remove(array[
      case when n is not null and p.normalized_name = n then 'Same organisation name' end,
      case when n is not null and p.normalized_name <> n and similarity(p.normalized_name, n) >= 0.5
           then 'Similar organisation name' end,
      case when d is not null and p.domain = d then 'Same website domain' end,
      case when exists (select 1 from prospect_contacts pc where pc.prospect_id = p.id
                        and pc.email_normalized = any (em)) then 'Same contact email' end,
      case when pr <> '' and lower(trim(coalesce(p.project_name, ''))) = pr then 'Same project or opportunity' end
    ], null)
  from prospects p join campaigns c on c.id = p.campaign_id
  where p.workspace_id = p_ws and p.archived_at is null and p.id is distinct from p_exclude
    and ((n is not null and (p.normalized_name = n or similarity(p.normalized_name, n) >= 0.5))
         or (d is not null and p.domain = d)
         or exists (select 1 from prospect_contacts pc where pc.prospect_id = p.id and pc.email_normalized = any (em))
         or (pr <> '' and lower(trim(coalesce(p.project_name, ''))) = pr))
  order by p.created_at desc
  limit 10;
end $$;

create or replace function app.matching_exclusions(
  p_ws uuid, p_campaign uuid, p_name text, p_website text, p_emails text[]
) returns setof public.exclusions
language sql stable security definer set search_path = public as $$
  select e.* from exclusions e
  where app.is_workspace_staff(p_ws) and e.workspace_id = p_ws and e.lifted_at is null
    and (e.scope = 'workspace' or e.campaign_id = p_campaign)
    and ((e.normalized_org is not null and e.normalized_org = app.normalize_org(p_name))
      or (e.domain is not null and e.domain = app.domain_of(p_website))
      or (e.domain_or_email is not null and lower(e.domain_or_email) = any (
            select lower(trim(x)) from unnest(coalesce(p_emails, '{}')) x))
      or (e.domain is not null and e.domain = any (
            select app.domain_of(x) from unnest(coalesce(p_emails, '{}')) x)))
$$;

-- ---------------------------------------------------------------------------------------------
-- Date-based staff alerts (hold dates reached, follow-ups due). Idempotent; run on staff page loads.
-- ---------------------------------------------------------------------------------------------
create or replace function app.sync_due_notifications() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not app.is_staff() then return; end if;
  for r in select p.id, p.workspace_id, p.organisation_name, p.hold_revisit_on from prospects p
           where p.approval_status = 'on_hold' and p.hold_revisit_on <= current_date and p.archived_at is null
             and app.is_workspace_staff(p.workspace_id) loop
    perform app.notify(r.workspace_id, 'staff', 'hold_date_reached',
      format('Hold date reached: %s', r.organisation_name),
      format('The client asked to revisit this prospect on %s.', to_char(r.hold_revisit_on, 'DD Mon YYYY')),
      format('/admin/prospects/%s', r.id), format('hold:%s:%s', r.id, r.hold_revisit_on), true);
  end loop;
  for r in select p.workspace_id, count(*) as n, w.name from prospects p join workspaces w on w.id = p.workspace_id
           where p.next_follow_up_on <= current_date and p.archived_at is null and not p.do_not_contact
             and p.outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response')
             and app.is_workspace_staff(p.workspace_id)
           group by p.workspace_id, w.name loop
    perform app.notify(r.workspace_id, 'staff', 'follow_up_due',
      format('%s: follow-up due for %s prospect%s', r.name, r.n, case when r.n = 1 then '' else 's' end),
      'Recorded follow-up dates have been reached.', '/admin/outreach?view=followups',
      format('followups:%s:%s', r.workspace_id, current_date), true);
  end loop;
  for r in select p.workspace_id, count(*) as n, w.name from prospects p join workspaces w on w.id = p.workspace_id
           where p.approval_status = 'pending_approval' and p.archived_at is null
             and p.last_published_at < now() - interval '2 days'
             and app.is_workspace_staff(p.workspace_id)
           group by p.workspace_id, w.name loop
    perform app.notify(r.workspace_id, 'staff', 'pending_client_decisions',
      format('%s: %s prospect%s awaiting the client for over two days', r.name, r.n, case when r.n = 1 then '' else 's' end),
      null, '/admin/approvals', format('pending:%s:%s', r.workspace_id, current_date), true);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Client-safe views. They run as their owner and filter with app.has_workspace_access, exposing only
-- published research and client-visible columns.
-- ---------------------------------------------------------------------------------------------
create view public.client_prospects as
select p.id, p.workspace_id, p.campaign_id, p.batch_id,
       p.approval_status, p.outreach_status, p.outcome, p.do_not_contact, p.hold_revisit_on,
       p.current_version_number, p.first_published_at, p.last_published_at, p.last_activity_at,
       p.next_follow_up_on, p.is_sample,
       v.id as version_id, v.kind as version_kind, v.published_at as version_published_at, v.snapshot,
       v.snapshot->'organisation'->>'name' as organisation_name,
       v.snapshot->'organisation'->>'project_name' as project_name,
       v.snapshot->'organisation'->>'city' as city,
       v.snapshot->'organisation'->>'region' as region,
       v.snapshot->'organisation'->>'country' as country,
       v.snapshot->'organisation'->>'category' as category,
       v.snapshot->>'priority' as priority,
       (v.snapshot->'score'->>'total')::numeric as score_total,
       (v.snapshot->'score'->>'max')::numeric as score_max
from public.prospects p
join public.prospect_versions v on v.id = p.current_version_id
where p.archived_at is null and app.has_workspace_access(p.workspace_id);

create view public.client_outreach_events as
select e.id, e.prospect_id, e.workspace_id, e.campaign_id, e.kind, e.follow_up_number,
       e.recipient_name, e.recipient_email, e.sender_email, e.subject, e.body,
       e.occurred_at, e.recorded_at, e.recorded_by, e.next_follow_up_on, e.is_exception, e.exception_reason
from public.outreach_events e
join public.prospects p on p.id = e.prospect_id
where e.kind <> 'note' and p.current_version_id is not null and app.has_workspace_access(e.workspace_id);

create view public.client_activity as
select a.id, a.workspace_id, a.actor_id, pr.full_name as actor_name,
       pr.global_role in ('super_admin', 'operations') as actor_is_staff,
       a.action, a.entity_type, a.entity_id, a.summary, a.created_at
from public.audit_events a
left join public.profiles pr on pr.id = a.actor_id
where a.client_visible and a.workspace_id is not null and app.has_workspace_access(a.workspace_id);

revoke all on public.client_prospects, public.client_outreach_events, public.client_activity from anon;
grant select on public.client_prospects, public.client_outreach_events, public.client_activity to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Metrics: computed from stored records only.
-- ---------------------------------------------------------------------------------------------
create or replace function app.campaign_metrics(
  p_ws uuid, p_campaign uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  result jsonb;
begin
  if not app.has_workspace_access(p_ws) then raise exception 'PERMISSION: no workspace access'; end if;
  with base as (
    select p.* from prospects p
    where p.workspace_id = p_ws and (p_campaign is null or p.campaign_id = p_campaign) and p.archived_at is null
      and (p_filters->>'category' is null or p.category = p_filters->>'category')
      and (p_filters->>'country' is null or p.country = p_filters->>'country')
      and (p_filters->>'city' is null or p.city = p_filters->>'city')
      and (p_filters->>'min_score' is null or p.score_total >= (p_filters->>'min_score')::numeric)
      and (p_filters->>'max_score' is null or p.score_total <= (p_filters->>'max_score')::numeric)
  ),
  dec as (
    select d.* from approval_decisions d join base b on b.id = d.prospect_id
    where d.decided_at >= p_from and d.decided_at < p_to
  ),
  final_dec as (
    select distinct on (prospect_id) prospect_id, decision from dec
    where decision in ('approved', 'rejected') order by prospect_id, decided_at desc
  ),
  ev as (
    select e.* from outreach_events e join base b on b.id = e.prospect_id
    where e.occurred_at >= p_from and e.occurred_at < p_to
  ),
  first_contact as (
    select e.prospect_id, min(e.occurred_at) as first_at from outreach_events e join base b on b.id = e.prospect_id
    where e.kind in ('initial', 'follow_up') group by e.prospect_id
  ),
  cohort as (select prospect_id from first_contact where first_at >= p_from and first_at < p_to),
  genuine as (
    select r.* from responses r join base b on b.id = r.prospect_id
    where r.category <> 'out_of_office' and r.received_at < p_to
  ),
  resp_in as (select * from genuine where received_at >= p_from),
  booked as (
    select m.* from meetings m join base b on b.id = m.prospect_id where m.confirmed_at is not null
  )
  select jsonb_build_object(
    'researched', (select count(*) from base where created_at >= p_from and created_at < p_to
                   and research_status not in ('draft')),
    'published', (select count(*) from base where first_published_at >= p_from and first_published_at < p_to),
    'approved', (select count(distinct prospect_id) from dec where decision = 'approved'),
    'rejected', (select count(distinct prospect_id) from dec where decision = 'rejected'),
    'on_hold', (select count(distinct prospect_id) from dec where decision = 'on_hold'),
    'changes_requested', (select count(distinct prospect_id) from dec where decision = 'changes_requested'),
    'pending_approval_now', (select count(*) from base where approval_status = 'pending_approval'),
    'approved_awaiting_outreach_now', (select count(*) from base where approval_status in ('approved', 'not_required')
        and current_version_id is not null and outreach_status in ('not_contacted', 'message_prepared', 'ready', 'scheduled')
        and not do_not_contact),
    'contacted', (select count(distinct prospect_id) from ev where kind in ('initial', 'follow_up')),
    'initial_sent', (select count(*) from ev where kind = 'initial'),
    'follow_ups_sent', (select count(*) from ev where kind = 'follow_up'),
    'delivery_failed', (select count(*) from ev where kind = 'delivery_failed'),
    'responses_total', (select count(*) from resp_in),
    'responded', (select count(distinct prospect_id) from resp_in),
    'positive', (select count(distinct prospect_id) from resp_in
                 where category in ('positive_interest', 'request_for_information')),
    'qualified_opportunities', (select count(distinct o.prospect_id) from opportunities o join base b on b.id = o.prospect_id
                                where o.qualified_at >= p_from and o.qualified_at < p_to),
    'meetings_booked', (select count(*) from booked where confirmed_at >= p_from and confirmed_at < p_to),
    'meetings_completed', (select count(*) from meetings m join base b on b.id = m.prospect_id
                           where m.completed_at >= p_from and m.completed_at < p_to),
    'approval_rate', jsonb_build_object(
        'num', (select count(*) from final_dec where decision = 'approved'),
        'den', (select count(*) from final_dec)),
    'response_rate', jsonb_build_object(
        'num', (select count(*) from cohort c where exists (select 1 from genuine g where g.prospect_id = c.prospect_id)),
        'den', (select count(*) from cohort)),
    'positive_rate', jsonb_build_object(
        'num', (select count(*) from cohort c where exists (select 1 from genuine g where g.prospect_id = c.prospect_id
                and g.category in ('positive_interest', 'request_for_information'))),
        'den', (select count(*) from cohort)),
    'meeting_rate', jsonb_build_object(
        'num', (select count(*) from cohort c where exists (select 1 from booked m where m.prospect_id = c.prospect_id
                and m.confirmed_at < p_to)),
        'den', (select count(*) from cohort)),
    'from', p_from, 'to', p_to, 'generated_at', now()
  ) into result;
  return result;
end $$;

create or replace function app.metrics_daily(
  p_ws uuid, p_campaign uuid, p_from date, p_to date, p_tz text
) returns table (day date, published bigint, approved bigint, initial_sent bigint, follow_ups bigint,
                 responses bigint, meetings bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.has_workspace_access(p_ws) then raise exception 'PERMISSION: no workspace access'; end if;
  return query
  with days as (select generate_series(p_from, p_to, interval '1 day')::date as d),
  base as (select id from prospects where workspace_id = p_ws and archived_at is null
           and (p_campaign is null or campaign_id = p_campaign))
  select days.d,
    (select count(*) from prospects p join base b on b.id = p.id
      where (p.first_published_at at time zone p_tz)::date = days.d),
    (select count(distinct d.prospect_id) from approval_decisions d join base b on b.id = d.prospect_id
      where d.decision = 'approved' and (d.decided_at at time zone p_tz)::date = days.d),
    (select count(*) from outreach_events e join base b on b.id = e.prospect_id
      where e.kind = 'initial' and (e.occurred_at at time zone p_tz)::date = days.d),
    (select count(*) from outreach_events e join base b on b.id = e.prospect_id
      where e.kind = 'follow_up' and (e.occurred_at at time zone p_tz)::date = days.d),
    (select count(*) from responses r join base b on b.id = r.prospect_id
      where r.category <> 'out_of_office' and (r.received_at at time zone p_tz)::date = days.d),
    (select count(*) from meetings m join base b on b.id = m.prospect_id
      where (m.confirmed_at at time zone p_tz)::date = days.d)
  from days order by days.d;
end $$;

grant execute on all functions in schema app to authenticated, service_role;
revoke execute on all functions in schema app from anon, public;
grant execute on all functions in schema app to authenticated, service_role;
