-- Automatic submission of a pre-staged email draft when the client approves a prospect.
--
-- Opt-in per campaign and OFF by default: nothing happens for a campaign unless an enabled row for it
-- exists in public.auto_draft_enrolments. No existing table, function, trigger or record is changed.
--
-- What it does, for an enrolled campaign only:
--   ProdDock stages a prepared first-touch email for a prospect (public.staged_outreach_drafts). When
--   the client reviewer approves that prospect (app.record_client_decision), a trigger in the same
--   transaction submits the staged email as an outreach draft with status 'submitted', which is the
--   existing "awaiting the client's email approval" state, and notifies the client's reviewers.
--
-- What it never does:
--   approve an email, record outreach, send anything, or block the prospect decision. Email approval
--   stays with app.decide_message_draft (the client's own decision); sending stays outside the platform
--   and behind the existing launch-approval, readiness and draft-match gates.
--
-- Failures (no staged email, wrong client/campaign/prospect/recipient, outreach preparation blocked,
-- a draft already exists) never undo the client's approval. They are recorded on the staged row
-- (status 'failed' + last_error) or, when there is no staged row, as an audit event, and ProdDock staff
-- are notified. A failed row is retried automatically when it is corrected or re-staged, or by staff
-- with app.retry_staged_draft(id).

-- ---------------------------------------------------------------------------------------------
-- 1. Enrolment (the feature flag): one row per campaign; absent or disabled = off.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.auto_draft_enrolments (
  campaign_id uuid primary key references public.campaigns(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  -- The ProdDock staff account the draft is submitted as (the same account that would submit it by
  -- hand). The existing readiness checks are staff-only, so they are evaluated as this account.
  submit_as uuid not null references public.profiles(id),
  note text,
  enabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- 2. Staged drafts: prepared before the prospect is approved; never visible to clients.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.staged_outreach_drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  recipient_name text,
  recipient_email text not null check (recipient_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  subject text not null check (length(btrim(subject)) > 0),
  body text not null check (length(btrim(body)) > 0),
  template_ref text,
  source_ref text,
  status text not null default 'staged' check (status in ('staged', 'submitted', 'failed', 'skipped', 'cancelled')),
  draft_id uuid unique references public.outreach_drafts(id) on delete set null,
  attempts integer not null default 0,
  last_error text,
  last_attempt_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- At most one live staged email per prospect: a duplicate cannot be staged.
create unique index if not exists staged_outreach_drafts_one_live
  on public.staged_outreach_drafts (prospect_id) where status in ('staged', 'failed', 'submitted');
create index if not exists staged_outreach_drafts_ws on public.staged_outreach_drafts (workspace_id, status);

create trigger touch_updated_at before update on public.auto_draft_enrolments
  for each row execute function app.touch_updated_at();
create trigger touch_updated_at before update on public.staged_outreach_drafts
  for each row execute function app.touch_updated_at();

create or replace function app.auto_draft_submitter_ok(p_ws uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = p_user and p.is_active and (p.global_role = 'super_admin' or (
    p.global_role = 'operations' and exists (select 1 from workspace_members m
      where m.workspace_id = p_ws and m.user_id = p.id and m.role = 'operations'))))
$$;

-- An enrolment names a campaign of that same workspace and an active staff submitter.
create or replace function app.guard_auto_draft_enrolment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from campaigns where id = new.campaign_id and workspace_id = new.workspace_id) then
    raise exception 'INVALID: the campaign does not belong to this workspace';
  end if;
  if not app.auto_draft_submitter_ok(new.workspace_id, new.submit_as) then
    raise exception 'INVALID: submit_as must be an active ProdDock super admin or operations member of this workspace';
  end if;
  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then new.enabled_at := now(); end if;
  return new;
end $$;
create trigger guard_auto_draft_enrolment before insert or update on public.auto_draft_enrolments
  for each row execute function app.guard_auto_draft_enrolment();

-- A staged email is tied to one prospect of one campaign of one workspace, and to a recipient who is
-- a researched contact of that prospect. A submitted email is final: its content cannot be changed.
create or replace function app.guard_staged_draft() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
begin
  if tg_op = 'UPDATE' and old.status = 'submitted'
     and (new.status, new.subject, new.body, new.recipient_email, new.recipient_name, new.contact_id, new.prospect_id)
         is distinct from (old.status, old.subject, old.body, old.recipient_email, old.recipient_name, old.contact_id, old.prospect_id) then
    raise exception 'IMMUTABLE: this staged email was already submitted for client approval';
  end if;
  select * into p from prospects where id = new.prospect_id;
  if p.id is null then raise exception 'INVALID: unknown prospect'; end if;
  if p.workspace_id <> new.workspace_id then raise exception 'INVALID: the prospect belongs to a different workspace'; end if;
  if p.campaign_id is distinct from new.campaign_id then raise exception 'INVALID: the prospect belongs to a different campaign'; end if;
  if new.contact_id is not null and not exists (
       select 1 from prospect_contacts where id = new.contact_id and prospect_id = new.prospect_id) then
    raise exception 'INVALID: the contact belongs to a different prospect';
  end if;
  if new.contact_id is null then
    select id into new.contact_id from prospect_contacts
     where prospect_id = new.prospect_id and email_normalized = lower(btrim(new.recipient_email)) limit 1;
  end if;
  return new;
end $$;
create trigger guard_staged_draft before insert or update on public.staged_outreach_drafts
  for each row execute function app.guard_staged_draft();

-- ---------------------------------------------------------------------------------------------
-- 3. Notifications without the caller's identity (the trigger also runs for ops scripts).
--    Same table, kinds and grouping as app.notify; unlike app.notify the acting reviewer is included,
--    because the reviewer who approved the prospect is the one who must now review the email.
-- ---------------------------------------------------------------------------------------------
create or replace function app.auto_draft_notify(
  p_ws uuid, p_audience text, p_kind text, p_title text, p_body text, p_link text, p_group_key text
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
  existing uuid;
begin
  for r in
    select p.id from profiles p
    where p.is_active and (
      (p_audience = 'reviewers' and p.global_role = 'client' and exists (
        select 1 from workspace_members m where m.workspace_id = p_ws and m.user_id = p.id and m.role = 'client_reviewer'))
      or (p_audience = 'staff' and (p.global_role = 'super_admin' or exists (
        select 1 from workspace_members m where m.workspace_id = p_ws and m.user_id = p.id and m.role = 'operations'))))
  loop
    existing := null;
    select id into existing from notifications
     where user_id = r.id and group_key = p_group_key and read_at is null order by created_at desc limit 1;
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
-- 4. Submit the staged email for one prospect, if its campaign is enrolled. Returns an outcome code:
--    not_enrolled | not_approved | no_staged | already_submitted | submitted | skipped | failed
-- ---------------------------------------------------------------------------------------------
create or replace function app.submit_staged_draft_as(p_prospect uuid, e auto_draft_enrolments) returns text
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  c campaigns;
  w workspaces;
  s staged_outreach_drafts;
  ct prospect_contacts;
  ex exclusions;
  reason text;
  v integer;
  new_draft uuid;
begin
  select * into p from prospects where id = p_prospect;
  if p.approval_status <> 'approved' then return 'not_approved'; end if;

  select * into c from campaigns where id = p.campaign_id;
  select * into w from workspaces where id = p.workspace_id;

  select * into s from staged_outreach_drafts
   where prospect_id = p.id and status in ('staged', 'failed', 'submitted')
   order by created_at desc limit 1 for update;

  if s.id is null then
    -- Missing staged email: visible to staff, never to the client; the approval stands.
    insert into audit_events (workspace_id, action, entity_type, entity_id, summary, client_visible)
    values (p.workspace_id, 'message.auto_submit_failed', 'prospect', p.id,
            format('No staged email was found for %s, so no draft was submitted automatically.', p.organisation_name), false);
    perform app.auto_draft_notify(p.workspace_id, 'staff', 'auto_draft_failed',
      format('No staged email for %s', p.organisation_name),
      'The client approved this prospect, but no staged email exists. Prepare and submit the draft.',
      format('/admin/outreach/%s', p.id), format('autodraft-missing:%s', p.id));
    return 'no_staged';
  end if;
  if s.status = 'submitted' then return 'already_submitted'; end if;

  -- Validation. Each failure leaves the client's approval in place and records why.
  if s.workspace_id <> p.workspace_id or s.campaign_id is distinct from p.campaign_id then
    reason := 'The staged email belongs to a different client or campaign than the prospect.';
  elsif not app.auto_draft_submitter_ok(p.workspace_id, e.submit_as) then
    reason := 'The ProdDock account set to submit these drafts is no longer active staff for this client.';
  elsif not c.message_approval_required then
    reason := 'This campaign does not use email approval, so a draft cannot be submitted for approval.';
  elsif exists (select 1 from outreach_drafts d where d.prospect_id = p.id
                 and d.status in ('draft', 'submitted', 'approved', 'changes_requested', 'used')) then
    update staged_outreach_drafts set status = 'skipped', attempts = attempts + 1, last_attempt_at = now(),
      last_error = 'An email draft already exists for this prospect; the staged email was not submitted.'
     where id = s.id;
    return 'skipped';
  else
    select * into ct from prospect_contacts
     where prospect_id = p.id and email_normalized = lower(btrim(s.recipient_email))
       and (s.contact_id is null or id = s.contact_id)
     limit 1;
    if ct.id is null then
      reason := format('The recipient %s is not a researched contact of %s.', s.recipient_email, p.organisation_name);
    else
      reason := app.outreach_block_reason(p, 'prepare');
      if reason is not null then
        reason := 'Outreach preparation is blocked: ' || reason;
      else
        ex := app.address_restriction(p, s.recipient_email);
        if ex.id is not null then
          reason := format('The recipient is %s (%s).',
            case when ex.is_suppression then 'suppressed' else 'on the exclusion list' end, replace(ex.reason, '_', ' '));
        end if;
      end if;
    end if;
  end if;

  if reason is not null then
    update staged_outreach_drafts set status = 'failed', attempts = attempts + 1, last_attempt_at = now(), last_error = reason
     where id = s.id;
    insert into audit_events (workspace_id, action, entity_type, entity_id, summary, after_values, client_visible)
    values (p.workspace_id, 'message.auto_submit_failed', 'prospect', p.id,
            format('The staged email for %s was not submitted: %s', p.organisation_name, reason),
            jsonb_build_object('staged_id', s.id), false);
    perform app.auto_draft_notify(p.workspace_id, 'staff', 'auto_draft_failed',
      format('Staged email not submitted: %s', p.organisation_name), reason,
      format('/admin/outreach/%s', p.id), format('autodraft-failed:%s', p.id));
    return 'failed';
  end if;

  -- Submit through the same records the manual path writes (saveEmailDraft with intent "submit").
  select coalesce(max(version), 0) + 1 into v from outreach_drafts where prospect_id = p.id;
  insert into outreach_drafts (prospect_id, workspace_id, contact_id, recipient_name, recipient_email,
                               subject, body, version, status, created_by)
  values (p.id, p.workspace_id, ct.id, coalesce(s.recipient_name, ct.full_name), ct.email,
          s.subject, s.body, v, 'submitted', e.submit_as)
  returning id into new_draft;
  if p.outreach_status = 'not_contacted' then
    update prospects set outreach_status = 'message_prepared', last_activity_at = now() where id = p.id;
  end if;
  update staged_outreach_drafts set status = 'submitted', draft_id = new_draft, attempts = attempts + 1,
    last_attempt_at = now(), submitted_at = now(), last_error = null
   where id = s.id;
  insert into audit_events (workspace_id, actor_id, action, entity_type, entity_id, summary, after_values, client_visible)
  values (p.workspace_id, e.submit_as, 'message.submitted', 'prospect', p.id,
          format('ProdDock submitted a proposed email to %s for approval.', p.organisation_name),
          jsonb_build_object('draft_id', new_draft, 'staged_id', s.id, 'automatic', true), true);
  perform app.auto_draft_notify(p.workspace_id, 'reviewers', 'message_approval',
    format('Email draft awaiting your approval: %s', p.organisation_name), null,
    format('/c/%s/prospects/%s#outreach', w.slug, p.id), format('msg:%s', p.id));
  return 'submitted';
end $$;

-- Entry point. Not enrolled (every campaign by default): returns at once, no writes. Otherwise the
-- checks and writes run as the enrolment's staff submitter, and the caller's identity is restored.
create or replace function app.submit_staged_draft(p_prospect uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  e auto_draft_enrolments;
  old_claims text := current_setting('request.jwt.claims', true);
  old_sub text := current_setting('request.jwt.claim.sub', true);
  outcome text;
begin
  select * into p from prospects where id = p_prospect;
  if p.id is null then return 'not_enrolled'; end if;
  select * into e from auto_draft_enrolments where campaign_id = p.campaign_id;
  if e.campaign_id is null or not e.enabled or e.workspace_id <> p.workspace_id then
    return 'not_enrolled';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', e.submit_as, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', e.submit_as::text, true);
  begin
    outcome := app.submit_staged_draft_as(p_prospect, e);
  exception when others then
    perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);
    raise;
  end;
  perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
  perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);
  return outcome;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 5. Triggers. The prospect trigger runs in the client's approval transaction, so the draft exists
--    only if the approval commits, and an automation error can never undo or block the approval.
-- ---------------------------------------------------------------------------------------------
create or replace function app.auto_submit_on_approval() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  outcome text;
begin
  -- Cheapest possible exit for campaigns that are not enrolled (every campaign by default).
  if not exists (select 1 from auto_draft_enrolments where campaign_id = new.campaign_id and enabled) then
    return null;
  end if;
  begin
    outcome := app.submit_staged_draft(new.id);
  exception when others then
    begin
      update staged_outreach_drafts set status = 'failed', attempts = attempts + 1, last_attempt_at = now(),
        last_error = 'Unexpected error: ' || sqlerrm
       where prospect_id = new.id and status in ('staged', 'failed');
      insert into audit_events (workspace_id, action, entity_type, entity_id, summary, client_visible)
      values (new.workspace_id, 'message.auto_submit_failed', 'prospect', new.id,
              format('Automatic email submission for %s failed: %s', new.organisation_name, sqlerrm), false);
      perform app.auto_draft_notify(new.workspace_id, 'staff', 'auto_draft_failed',
        format('Staged email not submitted: %s', new.organisation_name), sqlerrm,
        format('/admin/outreach/%s', new.id), format('autodraft-failed:%s', new.id));
    exception when others then
      raise warning 'auto draft: could not record failure for prospect %: %', new.id, sqlerrm;
    end;
  end;
  return null;
end $$;
create trigger auto_submit_on_approval
  after update of approval_status on public.prospects
  for each row when (new.approval_status = 'approved' and old.approval_status is distinct from 'approved')
  execute function app.auto_submit_on_approval();

-- Staging (or correcting) an email for a prospect that is already approved submits it at once.
create or replace function app.auto_submit_on_staging() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from auto_draft_enrolments where campaign_id = new.campaign_id and enabled)
     and exists (select 1 from prospects where id = new.prospect_id and approval_status = 'approved') then
    perform app.submit_staged_draft(new.prospect_id);
  end if;
  return null;
end $$;
create trigger auto_submit_on_staging
  after insert or update of subject, body, recipient_email, recipient_name, contact_id, status
  on public.staged_outreach_drafts
  for each row when (new.status = 'staged')
  execute function app.auto_submit_on_staging();

-- Staff retry of a failed (or still staged) email after the cause is fixed.
create or replace function app.retry_staged_draft(p_staged uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  s staged_outreach_drafts;
begin
  select * into s from staged_outreach_drafts where id = p_staged;
  if s.id is null or not app.is_workspace_staff(s.workspace_id) then
    raise exception 'PERMISSION: you cannot retry this staged email';
  end if;
  if s.status not in ('staged', 'failed') then
    raise exception 'INVALID: this staged email is %', s.status;
  end if;
  return app.submit_staged_draft(s.prospect_id);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 6. Access. Staff can read both tables; clients see neither. Writes go through ops tooling
--    (service role / database owner) and the functions above.
-- ---------------------------------------------------------------------------------------------
alter table public.auto_draft_enrolments enable row level security;
alter table public.staged_outreach_drafts enable row level security;
revoke all on public.auto_draft_enrolments, public.staged_outreach_drafts from anon, authenticated;
grant select on public.auto_draft_enrolments, public.staged_outreach_drafts to authenticated;
create policy auto_draft_enrolments_staff_read on public.auto_draft_enrolments for select to authenticated
  using (app.is_workspace_staff(workspace_id));
create policy staged_outreach_drafts_staff_read on public.staged_outreach_drafts for select to authenticated
  using (app.is_workspace_staff(workspace_id));

revoke execute on function app.submit_staged_draft(uuid), app.submit_staged_draft_as(uuid, auto_draft_enrolments),
  app.auto_draft_submitter_ok(uuid, uuid), app.auto_draft_notify(uuid, text, text, text, text, text, text),
  app.auto_submit_on_approval(), app.auto_submit_on_staging(), app.guard_staged_draft(), app.guard_auto_draft_enrolment()
  from anon, authenticated, public;
revoke execute on function app.retry_staged_draft(uuid) from anon, public;
grant execute on function app.retry_staged_draft(uuid) to authenticated, service_role;
