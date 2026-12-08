-- ProdDock Workspace — qualification, external verification, outreach eligibility and suppression.
--
-- Additive and backward-compatible:
--   * existing prospects are marked as legacy research records; nothing is marked verified or eligible;
--   * existing campaigns keep their current rules until an administrator adopts the qualification policy
--     (settings.qualification_policy). Campaigns created from now on start with the standard policy;
--   * published versions, approvals, outreach history, responses, meetings and reports are untouched.
--
-- The CRM validates the completeness, consistency and freshness of research recorded elsewhere. It does
-- not verify email addresses or decide legal permission itself.

-- ---------------------------------------------------------------------------------------------
-- 1. Prospects: legacy marker and the recorded target-profile assessment
-- ---------------------------------------------------------------------------------------------
alter table public.prospects add column if not exists research_model text not null default 'legacy'
  check (research_model in ('legacy', 'current'));
alter table public.prospects alter column research_model set default 'current';
alter table public.prospects add column if not exists target_profile_match text
  check (target_profile_match in ('matches', 'does_not_match'));
alter table public.prospects add column if not exists qualification_reasoning text;

-- External duplicate / exclusion screening reported by the research run (internal only).
alter table public.prospect_internal add column if not exists external_screening text;

-- ---------------------------------------------------------------------------------------------
-- 2. Contacts: identity, role verification and email discovery (extends the existing model)
-- ---------------------------------------------------------------------------------------------
alter table public.prospect_contacts
  add column if not exists role_status text check (role_status in ('confirmed', 'probable', 'unconfirmed', 'outdated')),
  add column if not exists role_source text,
  add column if not exists role_checked_on date,
  add column if not exists email_type text check (email_type in ('named', 'role_based')),
  add column if not exists email_discovery_method text check (email_discovery_method in
    ('published_source', 'provider_lookup', 'provider_pattern', 'client_supplied', 'direct_correspondence', 'other')),
  add column if not exists email_source_url text,
  add column if not exists email_source_type text,
  add column if not exists email_discovered_on date,
  add column if not exists email_publication text check (email_publication in ('published', 'inferred', 'other_approved')),
  add column if not exists email_source_excerpt text,
  add column if not exists email_source_notes text;

-- ---------------------------------------------------------------------------------------------
-- 3. External email verification records (historical, append-only)
-- ---------------------------------------------------------------------------------------------
create table if not exists public.email_verifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  email text not null,
  email_normalized text generated always as (lower(trim(email))) stored,
  provider text,
  -- The provider's own result, exactly as reported. Kept separately from the normalised status.
  provider_result text,
  provider_details jsonb,
  status text not null check (status in ('valid', 'invalid', 'catch_all', 'unknown', 'risky', 'disposable',
    'spam_trap', 'abuse', 'unverified', 'verification_unavailable', 'requires_reverification')),
  -- When the provider performed the check (not when it was imported).
  verified_at timestamptz,
  provider_reference text,
  domain_status text,
  mailbox_status text,
  catch_all boolean,
  risk_indicators text[] not null default '{}',
  evidence text,
  evidence_url text,
  origin text not null default 'import' check (origin in ('import', 'manual', 'delivery_failure')),
  -- Development and test data only, clearly labelled. Counts towards readiness only on sample (is_sample) prospects.
  is_illustrative boolean not null default false,
  import_run_id uuid references public.import_runs(id) on delete set null,
  dedupe_key text not null,
  recorded_by uuid references public.profiles(id),
  recorded_at timestamptz not null default now(),
  unique (workspace_id, dedupe_key)
);
create index if not exists email_verifications_lookup on public.email_verifications (prospect_id, email_normalized, verified_at desc);
create index if not exists email_verifications_ws on public.email_verifications (workspace_id, email_normalized);

-- ---------------------------------------------------------------------------------------------
-- 4. Documented outreach eligibility assessments (recorded, not determined, by the CRM)
-- ---------------------------------------------------------------------------------------------
create table if not exists public.eligibility_assessments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  email text not null,
  email_normalized text generated always as (lower(trim(email))) stored,
  recipient_jurisdiction text,
  sender_jurisdiction text,
  framework text,
  status text not null check (status in ('not_assessed', 'eligible', 'conditional', 'requires_review', 'ineligible', 'suppressed')),
  -- Flexible: e.g. "legitimate interest (UK PECR corporate subscriber)", "conspicuous publication (CASL)".
  basis text,
  explanation text,
  source_urls text[] not null default '{}',
  evidence text,
  assessed_on date,
  assessed_by text,
  origin text not null default 'import' check (origin in ('import', 'manual')),
  conditions text,
  review_by date,
  unresolved_concerns text,
  human_review_required boolean not null default false,
  -- The explanation is shown to the client only when this is 'client'. Status and date are always summarised.
  visibility text not null default 'internal' check (visibility in ('internal', 'client')),
  is_illustrative boolean not null default false,
  import_run_id uuid references public.import_runs(id) on delete set null,
  dedupe_key text not null,
  recorded_by uuid references public.profiles(id),
  recorded_at timestamptz not null default now(),
  unique (workspace_id, dedupe_key)
);
create index if not exists eligibility_lookup on public.eligibility_assessments (prospect_id, email_normalized, recorded_at desc);

-- ---------------------------------------------------------------------------------------------
-- 5. Evidence provenance: link evidence to a contact, verification, assessment or criterion
-- ---------------------------------------------------------------------------------------------
alter table public.prospect_evidence
  add column if not exists contact_id uuid references public.prospect_contacts(id) on delete set null,
  add column if not exists related_kind text not null default 'prospect'
    check (related_kind in ('prospect', 'contact', 'verification', 'eligibility', 'criterion')),
  add column if not exists related_ref text,
  add column if not exists visibility text not null default 'client' check (visibility in ('client', 'internal')),
  add column if not exists redacted_at timestamptz;

-- ---------------------------------------------------------------------------------------------
-- 6. Private research history: candidates evaluated but not supplied to the client
-- ---------------------------------------------------------------------------------------------
create table if not exists public.research_candidates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  import_run_id uuid references public.import_runs(id) on delete set null,
  research_date date,
  organisation_name text not null,
  normalized_name text generated always as (app.normalize_org(organisation_name)) stored,
  website text,
  domain text generated always as (app.domain_of(website)) stored,
  project_name text,
  category text not null check (category in ('below_threshold', 'no_evidence', 'no_decision_maker', 'no_usable_email',
    'invalid_email', 'catch_all_email', 'verification_unavailable', 'eligibility_unresolved', 'ineligible',
    'existing_client', 'duplicate', 'restricted_competitor', 'suppressed_contact', 'other')),
  explanation text,
  score numeric(6,2),
  score_max numeric(6,2),
  verification_outcome text,
  eligibility_outcome text,
  source_ref text,
  future_research_appropriate boolean,
  revisit_on date,
  dedupe_key text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (campaign_id, dedupe_key)
);
create index if not exists research_candidates_ws on public.research_candidates (workspace_id, normalized_name);
create index if not exists research_candidates_domain on public.research_candidates (workspace_id, domain);

-- ---------------------------------------------------------------------------------------------
-- 7. Import runs: schema version, external run identity and the internal QC report
-- ---------------------------------------------------------------------------------------------
alter table public.import_runs
  add column if not exists schema_version text,
  add column if not exists external_run_id text,
  add column if not exists research_run jsonb,
  -- As reported by the external research run. Never shown to clients.
  add column if not exists qc_reported jsonb,
  -- Calculated from what this import actually recorded.
  add column if not exists qc_calculated jsonb,
  add column if not exists qc_flags jsonb not null default '[]'::jsonb,
  add column if not exists candidates_recorded integer not null default 0;

-- ---------------------------------------------------------------------------------------------
-- 8. Batch documents on the existing private attachment store
-- ---------------------------------------------------------------------------------------------
alter table public.attachments
  add column if not exists batch_id uuid references public.batches(id) on delete cascade,
  add column if not exists import_run_id uuid references public.import_runs(id) on delete set null,
  add column if not exists document_type text check (document_type in
    ('client_research_document', 'internal_research_document', 'structured_import_file', 'internal_qc_file', 'other'));
create index if not exists attachments_batch on public.attachments (batch_id);

drop policy if exists attachments_select on public.attachments;
create policy attachments_select on public.attachments for select to authenticated using (
  app.is_workspace_staff(workspace_id)
  or (app.has_workspace_access(workspace_id) and client_visible and archived_at is null and (
        exists (select 1 from public.prospects p where p.id = prospect_id and p.current_version_id is not null and p.archived_at is null)
        or (prospect_id is null and document_type = 'client_research_document' and exists (
              select 1 from public.batches b where b.id = batch_id and b.published_at is not null and b.archived_at is null))))
);

-- ---------------------------------------------------------------------------------------------
-- 9. Suppression: contact- or organisation-level, protected from accidental removal
-- ---------------------------------------------------------------------------------------------
alter table public.exclusions
  add column if not exists level text not null default 'organisation' check (level in ('organisation', 'contact')),
  add column if not exists is_suppression boolean not null default false,
  add column if not exists basis text,
  add column if not exists requested_on date,
  add column if not exists source_response_id uuid references public.responses(id) on delete set null;
alter table public.exclusions drop constraint if exists exclusions_reason_check;
alter table public.exclusions add constraint exclusions_reason_check check (reason in
  ('existing_client', 'existing_opportunity', 'competitor', 'previous_rejection', 'opt_out',
   'not_relevant', 'client_requested', 'hard_bounce', 'complaint'));
-- Existing opt-outs are suppressions.
update public.exclusions set is_suppression = true where reason = 'opt_out' and not is_suppression;
create index if not exists exclusions_email on public.exclusions (workspace_id, lower(domain_or_email));

create or replace function app.guard_suppression() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    -- Direct deletes only; a workspace being removed cascades normally.
    if old.is_suppression and pg_trigger_depth() = 1 then
      raise exception 'PROTECTED: a suppression cannot be deleted. Lift it with a documented basis instead.';
    end if;
    return old;
  end if;
  if old.is_suppression and not new.is_suppression then
    raise exception 'PROTECTED: a suppression cannot be converted into an ordinary exclusion.';
  end if;
  if old.is_suppression and old.lifted_at is null and new.lifted_at is not null then
    if not app.can_publish(old.workspace_id) then
      raise exception 'PERMISSION: only administrators with publishing rights can lift a suppression';
    end if;
    if length(trim(coalesce(new.lift_reason, ''))) < 10 then
      raise exception 'INVALID: record the documented basis for lifting this suppression';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_suppression on public.exclusions;
create trigger guard_suppression before update or delete on public.exclusions
  for each row execute function app.guard_suppression();

-- ---------------------------------------------------------------------------------------------
-- 10. Outreach events: bounce type. A hard bounce restricts the address.
-- ---------------------------------------------------------------------------------------------
alter table public.outreach_events add column if not exists bounce_type text check (bounce_type in ('hard', 'soft', 'unknown'));

create or replace function app.record_hard_bounce() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'delivery_failed' and new.bounce_type = 'hard' and nullif(trim(coalesce(new.recipient_email, '')), '') is not null then
    -- A delivery observation, not a verification: it outranks any earlier successful verification
    -- of the same address until a later qualifying verification is recorded.
    insert into email_verifications (workspace_id, prospect_id, contact_id, email, provider, provider_result, status,
                                     verified_at, evidence, origin, dedupe_key, recorded_by)
    values (new.workspace_id, new.prospect_id, new.contact_id, new.recipient_email, 'Recorded delivery failure', 'hard_bounce',
            'invalid', new.occurred_at, 'Hard bounce recorded in the Outreach Desk.', 'delivery_failure',
            'bounce:' || new.id, auth.uid())
    on conflict (workspace_id, dedupe_key) do nothing;
    perform app.log_event(new.workspace_id, 'contact.hard_bounce', 'prospect', new.prospect_id,
      format('Hard bounce recorded for %s. The address is restricted until a later qualifying verification is recorded.', new.recipient_email),
      null, null, false);
  end if;
  return new;
end $$;
drop trigger if exists record_hard_bounce on public.outreach_events;
create trigger record_hard_bounce after insert on public.outreach_events
  for each row execute function app.record_hard_bounce();

-- ---------------------------------------------------------------------------------------------
-- 11. Verification and assessment history is append-only; corrections are new records.
-- ---------------------------------------------------------------------------------------------
create or replace function app.guard_append_only() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    -- Only the contact link may change (e.g. when a contact row is replaced by the prospect form).
    if (to_jsonb(new) - 'contact_id') is distinct from (to_jsonb(old) - 'contact_id') then
      raise exception 'IMMUTABLE: % records are historical; record a new one instead', tg_table_name;
    end if;
    return new;
  end if;
  if pg_trigger_depth() = 1 then
    raise exception 'IMMUTABLE: % records are historical and cannot be deleted', tg_table_name;
  end if;
  return old;
end $$;
drop trigger if exists append_only on public.email_verifications;
create trigger append_only before update or delete on public.email_verifications
  for each row execute function app.guard_append_only();
drop trigger if exists append_only on public.eligibility_assessments;
create trigger append_only before update or delete on public.eligibility_assessments
  for each row execute function app.guard_append_only();

-- Keep the legacy summary column on the contact in step with the latest external record, so older
-- screens never show "verified" without a documented verification.
create or replace function app.sync_contact_verification() returns trigger
language plpgsql security definer set search_path = public as $$
declare v email_verifications;
begin
  select * into v from email_verifications
   where prospect_id = new.prospect_id and email_normalized = new.email_normalized and (not is_illustrative or exists (select 1 from prospects x where x.id = new.prospect_id and x.is_sample))
   order by verified_at desc nulls last, recorded_at desc limit 1;
  update prospect_contacts c set
    verification_status = case v.status when 'valid' then 'verified_externally' when 'invalid' then 'invalid' else 'requires_verification' end,
    last_verified_on = (v.verified_at at time zone 'UTC')::date
  where c.prospect_id = new.prospect_id and c.email_normalized = new.email_normalized and v.id is not null;
  return new;
end $$;
drop trigger if exists sync_contact_verification on public.email_verifications;
create trigger sync_contact_verification after insert on public.email_verifications
  for each row execute function app.sync_contact_verification();

-- ---------------------------------------------------------------------------------------------
-- 12. Tenant integrity and row-level security for the new tables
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
    when 'batches', 'reports', 'campaign_revisions', 'research_candidates' then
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
    when 'attachments' then
      if new.prospect_id is not null then
        select workspace_id into ws from prospects where id = new.prospect_id;
        ok := ws = new.workspace_id;
      elsif new.batch_id is not null then
        select workspace_id into ws from batches where id = new.batch_id;
        ok := ws = new.workspace_id;
      else
        ok := false;
      end if;
    else
      -- prospect children
      select workspace_id into ws from prospects where id = new.prospect_id;
      ok := ws = new.workspace_id;
      -- Nested so the contact_id field is only read on tables that have it.
      if ok and tg_table_name in ('email_verifications', 'eligibility_assessments', 'prospect_evidence') then
        if new.contact_id is not null then
          ok := exists (select 1 from prospect_contacts c where c.id = new.contact_id and c.prospect_id = new.prospect_id);
        end if;
      end if;
  end case;
  if not coalesce(ok, false) then
    raise exception 'INTEGRITY: % references a record outside its workspace', tg_table_name;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['email_verifications', 'eligibility_assessments', 'research_candidates'] loop
    execute format('drop trigger if exists workspace_consistency on public.%I', t);
    execute format('create trigger workspace_consistency before insert or update on public.%I
                    for each row execute function app.enforce_workspace_consistency()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Staff only. Clients read verification and eligibility summaries through the published snapshot.
create policy email_verifications_select on public.email_verifications for select to authenticated
  using (app.is_workspace_staff(workspace_id));
create policy email_verifications_insert on public.email_verifications for insert to authenticated
  with check (app.is_workspace_staff(workspace_id) and recorded_by = auth.uid());
create policy email_verifications_relink on public.email_verifications for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy eligibility_select on public.eligibility_assessments for select to authenticated
  using (app.is_workspace_staff(workspace_id));
create policy eligibility_insert on public.eligibility_assessments for insert to authenticated
  with check (app.is_workspace_staff(workspace_id) and recorded_by = auth.uid());
create policy eligibility_relink on public.eligibility_assessments for update to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
create policy research_candidates_staff on public.research_candidates for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));
revoke delete, truncate on public.email_verifications, public.eligibility_assessments from authenticated;

-- When the prospect form replaces a contact row, carry its history links to the row with the same address.
create or replace function app.relink_contact_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_normalized is not null then
    update email_verifications set contact_id = new.id
     where prospect_id = new.prospect_id and email_normalized = new.email_normalized and contact_id is null;
    update eligibility_assessments set contact_id = new.id
     where prospect_id = new.prospect_id and email_normalized = new.email_normalized and contact_id is null;
  end if;
  return new;
end $$;
drop trigger if exists relink_contact_history on public.prospect_contacts;
create trigger relink_contact_history after insert or update of email on public.prospect_contacts
  for each row execute function app.relink_contact_history();

-- ---------------------------------------------------------------------------------------------
-- 13. Readiness: derived from recorded fields, evaluated on the server
-- ---------------------------------------------------------------------------------------------

-- Active suppression or exclusion for a single address (contact level) or its organisation.
create or replace function app.address_restriction(p prospects, p_email text) returns exclusions
language sql stable security definer set search_path = public as $$
  select e.* from exclusions e
  where e.workspace_id = p.workspace_id and e.lifted_at is null
    and (e.scope = 'workspace' or e.campaign_id = p.campaign_id)
    and ((e.level = 'contact' and lower(trim(e.domain_or_email)) = lower(trim(p_email)))
      or (e.level = 'organisation' and (
            (e.normalized_org is not null and e.normalized_org = p.normalized_name)
         or (e.domain is not null and (e.domain = p.domain or e.domain = app.domain_of(p_email)))
         or (e.domain_or_email is not null and lower(trim(e.domain_or_email)) = lower(trim(p_email))))))
  order by e.is_suppression desc, e.added_at
  limit 1
$$;

-- One contact address against the campaign policy. Returns {ok, code, reason, verification_id, eligibility_id}.
create or replace function app.contact_readiness(p prospects, pol jsonb, ct prospect_contacts) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v email_verifications;
  a eligibility_assessments;
  ex exclusions;
  max_age integer := nullif(pol->>'verification_max_age_days', '')::integer;
  elig_age integer := nullif(pol->>'eligibility_max_age_days', '')::integer;
  providers text[] := coalesce((select array_agg(lower(trim(x))) from jsonb_array_elements_text(coalesce(pol->'approved_providers', '[]'::jsonb)) x where trim(x) <> ''), '{}');
  accepted text[] := array['valid'];
  fail jsonb;
begin
  fail := jsonb_build_object('ok', false, 'contact_id', ct.id, 'email', ct.email);
  if ct.email_normalized is null then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason', 'No business email address is recorded for this contact.');
  end if;
  ex := app.address_restriction(p, ct.email);
  if ex.id is not null then
    return fail || jsonb_build_object('code', case when ex.is_suppression then 'outreach_blocked' else 'duplicate_or_excluded' end,
      'reason', format('%s (%s).', case when ex.is_suppression then 'Suppressed' else 'Matches the exclusion list' end, replace(ex.reason, '_', ' ')));
  end if;
  if ct.role_status = 'outdated' then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason', 'The contact''s recorded role is no longer current.');
  end if;
  if ct.email_type = 'role_based' and coalesce((pol->>'allow_role_based')::boolean, true) = false then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason', 'Role-based addresses are not permitted by the campaign policy.');
  end if;
  if coalesce((pol->>'require_published_email')::boolean, false) and coalesce(ct.email_publication, '') <> 'published' then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason',
      case when ct.email_publication = 'inferred' then 'The address was inferred; the campaign requires a publicly published address.'
           else 'The campaign requires a publicly published address and no publication source is recorded.' end);
  end if;
  if coalesce((pol->>'allow_inferred_email')::boolean, true) = false and ct.email_publication = 'inferred' then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason', 'Inferred addresses are not permitted by the campaign policy.');
  end if;

  -- Email deliverability: the latest record for this exact address.
  select * into v from email_verifications
   where prospect_id = p.id and email_normalized = ct.email_normalized and (not is_illustrative or p.is_sample)
   order by verified_at desc nulls last, recorded_at desc limit 1;
  if coalesce((pol->>'require_verification')::boolean, true) then
    if v.id is null then
      return fail || jsonb_build_object('code', 'verification_incomplete', 'reason', 'External verification not documented for this address.');
    end if;
    if v.provider is null or v.provider_result is null or v.verified_at is null then
      return fail || jsonb_build_object('code', 'verification_incomplete', 'verification_id', v.id,
        'reason', 'The verification record is incomplete (provider, provider result and verification date are all required).');
    end if;
    if v.verified_at > now() + interval '1 day' then
      return fail || jsonb_build_object('code', 'verification_incomplete', 'verification_id', v.id, 'reason', 'The verification date is in the future.');
    end if;
    if v.status = 'requires_reverification' then
      return fail || jsonb_build_object('code', 'reverification_required', 'verification_id', v.id, 'reason', 'Reverification has been requested for this address.');
    end if;
    if v.status = 'unverified' then
      return fail || jsonb_build_object('code', 'verification_incomplete', 'verification_id', v.id, 'reason', 'The address is recorded as unverified.');
    end if;
    if not (v.status = any (accepted)) then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', case when v.origin = 'delivery_failure' then 'A hard bounce was recorded for this address after verification.'
                       else format('External verification result: %s. Only a valid / deliverable result qualifies.', replace(v.status, '_', ' ')) end);
    end if;
    if cardinality(providers) > 0 and not (lower(trim(v.provider)) = any (providers)) then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', format('%s is not an approved verification provider for this campaign.', v.provider));
    end if;
    if max_age is not null and v.verified_at < now() - make_interval(days => max_age) then
      return fail || jsonb_build_object('code', 'reverification_required', 'verification_id', v.id,
        'reason', format('Verification is older than the campaign''s %s-day freshness policy.', max_age));
    end if;
  end if;

  -- Documented outreach eligibility for the same address.
  select * into a from eligibility_assessments
   where prospect_id = p.id and email_normalized = ct.email_normalized and (not is_illustrative or p.is_sample)
   order by recorded_at desc limit 1;
  if coalesce((pol->>'require_eligibility')::boolean, true) then
    if a.id is null or a.status = 'not_assessed' then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'reason', 'Eligibility assessment not recorded for this address.');
    end if;
    if a.status in ('ineligible', 'suppressed') then
      return fail || jsonb_build_object('code', 'outreach_blocked', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', case when a.status = 'suppressed' then 'The eligibility assessment records this address as suppressed / do not contact.'
                       else 'The documented assessment found this outreach ineligible.' end);
    end if;
    if a.status <> 'eligible' then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', format('Eligibility is %s.', case a.status when 'conditional' then 'conditional — requirements outstanding' else 'awaiting review' end));
    end if;
    if a.human_review_required or nullif(trim(coalesce(a.unresolved_concerns, '')), '') is not null then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', 'The eligibility assessment has unresolved concerns or needs human review.');
    end if;
    if a.basis is null or a.explanation is null or a.assessed_on is null or a.recipient_jurisdiction is null then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', 'The eligibility assessment is incomplete (jurisdiction, basis, explanation and date are required).');
    end if;
    if coalesce((pol->>'require_eligibility_evidence')::boolean, true) and cardinality(a.source_urls) = 0 and a.evidence is null then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', 'The eligibility assessment has no supporting evidence (add a source link).');
    end if;
    if a.review_by is not null and a.review_by < current_date then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', 'The eligibility assessment has passed its review date.');
    end if;
    if elig_age is not null and a.assessed_on < current_date - elig_age then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', format('The eligibility assessment is older than the campaign''s %s-day review policy.', elig_age));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'code', 'ok', 'contact_id', ct.id, 'email', ct.email,
                            'verification_id', v.id, 'eligibility_id', a.id, 'reason', null);
end $$;

-- The derived operational state of a prospect. Nothing here is stored; it is recalculated on demand.
--   publish_ok:  Gate A (client batch publication)
--   outreach_ok: Gate B (ordinary outreach readiness)
--   enforced:    false for campaigns that have not adopted the qualification policy (legacy rules apply)
create or replace function app.prospect_readiness(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p prospects;
  c campaigns;
  pol jsonb;
  enforced boolean;
  thr numeric;
  ex exclusions;
  ct prospect_contacts;
  r jsonb;
  first_fail jsonb;
  best jsonb;
  state text;
  reason text;
  flags text[] := '{}';
  qa text;
  has_contact boolean := false;
  publish_ok boolean;
  outreach_ok boolean := false;
  out_reason text;
begin
  select * into p from prospects where id = p_id;
  if p.id is null then return null; end if;
  if not app.is_workspace_staff(p.workspace_id) then raise exception 'PERMISSION: staff only'; end if;
  select * into c from campaigns where id = p.campaign_id;
  enforced := c.settings ? 'qualification_policy';
  -- Legacy campaigns are evaluated against the standard policy for information only.
  pol := coalesce(c.settings->'qualification_policy', '{}'::jsonb);
  if p.research_model = 'legacy' then flags := array_append(flags, 'legacy_record'); end if;

  -- Prospect-level conditions (1, 2, 3, 7, 8)
  select qa_status into qa from prospect_internal where prospect_id = p.id;
  thr := coalesce(p.score_threshold, nullif(c.settings->>'min_qualification_score', '')::numeric);
  if p.archived_at is not null then
    state := 'outreach_blocked'; reason := 'The prospect is archived.';
  elsif p.research_status in ('draft', 'in_progress') then
    state := 'research_incomplete'; reason := 'The research is still a draft.';
  elsif qa = 'needs_work' then
    state := 'research_incomplete'; reason := 'Internal QA marked this research as needing work.';
  elsif coalesce((pol->>'require_selection_evidence')::boolean, true)
        and (nullif(trim(coalesce(p.relevance, '')), '') is null
             or not exists (select 1 from prospect_evidence e where e.prospect_id = p.id and e.redacted_at is null)) then
    state := 'research_incomplete'; reason := 'An evidence-backed reason for selection is required (reason and at least one source).';
  elsif p.target_profile_match = 'does_not_match' then
    state := 'qualification_failed'; reason := 'Recorded as not matching the campaign''s target customer profile.';
  elsif p.target_profile_match is null and enforced then
    state := 'research_incomplete'; reason := 'Target profile match is not recorded.';
  elsif p.score_total is null then
    state := 'qualification_failed'; reason := 'The prospect has not been scored.';
  elsif thr is null then
    state := 'qualification_failed'; reason := 'No qualification threshold is set for this campaign (scorecard threshold or minimum qualification score).';
  elsif p.score_total < thr then
    state := 'qualification_failed'; reason := format('Score %s is below the threshold of %s.', trim(to_char(p.score_total, 'FM999990.##')), trim(to_char(thr, 'FM999990.##')));
  elsif p.do_not_contact then
    state := 'outreach_blocked'; reason := 'The prospect is marked do not contact.';
  end if;
  if state is null then
    select e.* into ex from exclusions e
     where e.workspace_id = p.workspace_id and e.lifted_at is null and e.level = 'organisation'
       and (e.scope = 'workspace' or e.campaign_id = p.campaign_id)
       and ((e.normalized_org is not null and e.normalized_org = p.normalized_name) or (e.domain is not null and e.domain = p.domain))
     order by e.is_suppression desc limit 1;
    if ex.id is not null then
      state := case when ex.is_suppression then 'outreach_blocked' else 'duplicate_or_excluded' end;
      reason := format('%s (%s).', case when ex.is_suppression then 'The organisation is suppressed' else 'Matches the exclusion list' end, replace(ex.reason, '_', ' '));
    end if;
  end if;

  -- Contact conditions (4, 5, 6): one address must satisfy verification and eligibility itself.
  for ct in select * from prospect_contacts where prospect_id = p.id order by is_primary desc, sort, created_at loop
    if ct.email_normalized is not null then has_contact := true; end if;
    r := app.contact_readiness(p, pol, ct);
    if (r->>'ok')::boolean then
      best := coalesce(best, r);
    elsif first_fail is null and ct.email_normalized is not null then
      first_fail := r;
    end if;
  end loop;
  if not exists (select 1 from email_verifications v where v.prospect_id = p.id and (not v.is_illustrative or p.is_sample)) then
    flags := array_append(flags, 'verification_not_documented');
  end if;
  if not exists (select 1 from eligibility_assessments a where a.prospect_id = p.id and (not a.is_illustrative or p.is_sample)) then
    flags := array_append(flags, 'eligibility_not_recorded');
  end if;

  if state is null and best is null then
    if not has_contact then
      state := 'contact_unavailable'; reason := 'No relevant business contact with an email address is recorded.';
    else
      state := first_fail->>'code'; reason := first_fail->>'reason';
    end if;
  end if;
  publish_ok := state is null;

  -- Gate B: outreach readiness (only meaningful once published)
  if publish_ok then
    if p.current_version_id is null then
      state := 'qualified_for_client_review';
      out_reason := 'Not yet published to the client.';
    elsif c.approval_required and p.approval_status = 'pending_approval' then
      state := 'awaiting_client_approval'; out_reason := 'Client approval is required before outreach.';
    elsif c.approval_required and p.approval_status <> 'approved' then
      state := 'outreach_blocked'; out_reason := format('Client decision: %s.', replace(p.approval_status, '_', ' '));
    elsif not c.approval_required and p.approval_status in ('rejected', 'changes_requested', 'on_hold', 'withdrawn') then
      state := 'outreach_blocked'; out_reason := format('Client decision: %s.', replace(p.approval_status, '_', ' '));
    elsif c.approval_required and p.pending_material_change then
      state := 'awaiting_client_approval'; out_reason := 'Material research changes have not been re-approved by the client.';
    elsif c.message_approval_required and not exists (
            select 1 from outreach_drafts d where d.prospect_id = p.id and d.status in ('approved', 'used')) then
      state := 'awaiting_draft_approval'; out_reason := 'The email draft needs client approval.';
    else
      state := 'approved_ready_for_outreach'; outreach_ok := true;
    end if;
  else
    out_reason := reason;
  end if;

  return jsonb_build_object(
    'enforced', enforced,
    'state', state,
    'reason', coalesce(reason, out_reason),
    'publish_ok', publish_ok,
    'outreach_ok', outreach_ok,
    'contact_id', best->>'contact_id',
    'email', best->>'email',
    'verification_id', coalesce(best->>'verification_id', first_fail->>'verification_id'),
    'eligibility_id', coalesce(best->>'eligibility_id', first_fail->>'eligibility_id'),
    'threshold', thr,
    'flags', to_jsonb(flags));
end $$;

-- Gate B for one intended recipient address.
create or replace function app.recipient_block_reason(p prospects, p_email text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  c campaigns;
  ct prospect_contacts;
  ex exclusions;
  r jsonb;
begin
  if p_email is null then return null; end if;
  -- Suppressions and exclusions of this exact address apply to every campaign, with or without the policy.
  ex := app.address_restriction(p, p_email);
  if ex.id is not null then
    return format('%s is %s (%s).', p_email, case when ex.is_suppression then 'suppressed' else 'on the exclusion list' end, replace(ex.reason, '_', ' '));
  end if;
  select * into c from campaigns where id = p.campaign_id;
  if not (c.settings ? 'qualification_policy') then return null; end if;
  select * into ct from prospect_contacts where prospect_id = p.id and email_normalized = lower(trim(p_email)) limit 1;
  if ct.id is null then
    return 'The recipient is not a researched contact on this prospect, so its verification and eligibility are not documented.';
  end if;
  r := app.contact_readiness(p, c.settings->'qualification_policy', ct);
  if not (r->>'ok')::boolean then return r->>'reason'; end if;
  return null;
end $$;

-- Existing gating, extended with the qualification policy where a campaign has adopted it.
create or replace function app.outreach_block_reason(p prospects, p_stage text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  c campaigns;
  ex exclusions;
  r jsonb;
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
  select e.* into ex from exclusions e
  where e.workspace_id = p.workspace_id and e.lifted_at is null and e.level = 'organisation'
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
  if c.settings ? 'qualification_policy' then
    r := app.prospect_readiness(p.id);
    if not (r->>'publish_ok')::boolean then
      return 'Outreach readiness: ' || (r->>'reason');
    end if;
  end if;
  return null;
end $$;

-- Gate B is evaluated for the actual intended recipient when an outreach action is recorded.
create or replace function app.guard_outreach_event() returns trigger
language plpgsql as $$
declare
  p prospects;
  reason text;
begin
  if new.kind in ('initial', 'follow_up', 'scheduled') then
    select * into p from prospects where id = new.prospect_id;
    reason := app.outreach_block_reason(p, 'ready');
    if reason is null then reason := app.recipient_block_reason(p, new.recipient_email); end if;
    if reason is not null then
      if not new.is_exception then
        raise exception 'OUTREACH_BLOCKED: %', reason;
      end if;
      if not app.can_publish(new.workspace_id) then
        raise exception 'PERMISSION: only staff with publishing rights can record an exception';
      end if;
      perform app.log_event(new.workspace_id, 'outreach.exception_recorded', 'prospect', new.prospect_id,
        format('Outreach recorded despite a restriction (%s). Reason given: %s', reason, new.exception_reason), null, null, false);
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 14. Client-safe snapshot: adds verification and eligibility summaries, hides internal evidence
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
      'competitor_relationship', p.competitor_relationship, 'needs_verification', p.needs_verification,
      'qualification_reasoning', p.qualification_reasoning),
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
        'last_verified_on', c.last_verified_on,
        'email_type', c.email_type, 'email_publication', c.email_publication, 'email_source_url', c.email_source_url,
        'role_status', c.role_status,
        -- Client-facing summary of the latest external verification. Raw provider responses stay internal.
        'verification', (select jsonb_build_object('status', v.status, 'provider', v.provider,
                                'verified_at', v.verified_at, 'origin', v.origin, 'illustrative', v.is_illustrative)
                         from email_verifications v
                         where v.prospect_id = p.id and v.email_normalized = c.email_normalized and (not v.is_illustrative or p.is_sample)
                         order by v.verified_at desc nulls last, v.recorded_at desc limit 1),
        'eligibility', (select jsonb_build_object('status', a.status, 'assessed_on', a.assessed_on,
                                'recipient_jurisdiction', a.recipient_jurisdiction, 'framework', a.framework,
                                'summary', case when a.visibility = 'client' then a.explanation end, 'illustrative', a.is_illustrative)
                        from eligibility_assessments a
                        where a.prospect_id = p.id and a.email_normalized = c.email_normalized and (not a.is_illustrative or p.is_sample)
                        order by a.recorded_at desc limit 1))
        order by c.is_primary desc, c.sort, c.created_at)
      from prospect_contacts c where c.prospect_id = p_id), '[]'::jsonb),
    'evidence', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'publication', e.publication, 'url', e.url,
        'published_on', e.published_on, 'accessed_on', e.accessed_on, 'finding', e.finding,
        'reliability', e.reliability, 'note', e.note, 'related_kind', e.related_kind) order by e.sort, e.created_at)
      from prospect_evidence e where e.prospect_id = p_id and e.visibility = 'client' and e.redacted_at is null), '[]'::jsonb),
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename,
        'size_bytes', a.size_bytes) order by a.created_at)
      from attachments a where a.prospect_id = p_id and a.client_visible and a.archived_at is null), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------------------------
-- 15. Publication: Gate A, plus a client-safe assurance record kept with each published version
-- ---------------------------------------------------------------------------------------------
alter table public.prospect_versions add column if not exists assurance jsonb;

create or replace function app.version_assurance(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb := app.prospect_readiness(p_id);
  v email_verifications;
  a eligibility_assessments;
begin
  if r->>'verification_id' is not null then select * into v from email_verifications where id = (r->>'verification_id')::uuid; end if;
  if r->>'eligibility_id' is not null then select * into a from eligibility_assessments where id = (r->>'eligibility_id')::uuid; end if;
  return jsonb_build_object(
    'policy_applied', (r->>'enforced')::boolean,
    'accepted', (r->>'publish_ok')::boolean,
    'meets_threshold', not exists (select 1 from prospects x where x.id = p_id and (x.score_total is null or r->>'threshold' is null
                                    or x.score_total < (r->>'threshold')::numeric)),
    'deliverable_contact', (r->>'publish_ok')::boolean and v.status = 'valid',
    'eligibility_documented', (r->>'publish_ok')::boolean and a.status = 'eligible',
    'screened', (r->>'publish_ok')::boolean,
    'verified_at', case when (r->>'publish_ok')::boolean then v.verified_at end,
    'provider', case when (r->>'publish_ok')::boolean then v.provider end,
    'assessed_on', case when (r->>'publish_ok')::boolean then a.assessed_on end,
    'checked_at', now());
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
  rd jsonb;
  blocked text[] := '{}';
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
  -- Gate A: every prospect must pass the acceptance check under the campaign's policy.
  if c.settings ? 'qualification_policy' then
    for r in select id, organisation_name from prospects where batch_id = p_batch and archived_at is null
             and current_version_id is null order by created_at loop
      rd := app.prospect_readiness(r.id);
      if not (rd->>'publish_ok')::boolean then
        blocked := array_append(blocked, format('%s — %s', r.organisation_name, rd->>'reason'));
      end if;
    end loop;
    if cardinality(blocked) > 0 then
      raise exception 'QUALIFICATION: % prospect(s) do not pass the acceptance check. Set them aside or correct them first: %',
        cardinality(blocked), array_to_string(blocked[1:5], '; ') || case when cardinality(blocked) > 5 then '; …' else '' end;
    end if;
  end if;
  for r in select id from prospects where batch_id = p_batch and archived_at is null
           and current_version_id is null order by created_at for update loop
    snap := app.build_prospect_snapshot(r.id);
    insert into prospect_versions (prospect_id, workspace_id, campaign_id, batch_id, version_number, kind,
                                   snapshot, assurance, published_by)
    values (r.id, b.workspace_id, b.campaign_id, p_batch, 1, 'initial', snap, app.version_assurance(r.id), auth.uid())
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

-- Assurance for revisions: recorded on the new version as well (the function body is otherwise unchanged).
create or replace function app.set_version_assurance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assurance is null then new.assurance := app.version_assurance(new.prospect_id); end if;
  return new;
end $$;
drop trigger if exists set_version_assurance on public.prospect_versions;
create trigger set_version_assurance before insert on public.prospect_versions
  for each row execute function app.set_version_assurance();

-- Client view: adds the assurance record (appended column; existing columns unchanged).
create or replace view public.client_prospects as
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
       (v.snapshot->'score'->>'max')::numeric as score_max,
       v.assurance
from public.prospects p
join public.prospect_versions v on v.id = p.current_version_id
where p.archived_at is null and app.has_workspace_access(p.workspace_id);

-- ---------------------------------------------------------------------------------------------
-- 16. Exclusion matching for imports: contact-level suppressions match the exact address only
-- ---------------------------------------------------------------------------------------------
create or replace function app.matching_exclusions(
  p_ws uuid, p_campaign uuid, p_name text, p_website text, p_emails text[]
) returns setof public.exclusions
language sql stable security definer set search_path = public as $$
  select e.* from exclusions e
  where app.is_workspace_staff(p_ws) and e.workspace_id = p_ws and e.lifted_at is null
    and (e.scope = 'workspace' or e.campaign_id = p_campaign)
    and ((e.level = 'contact' and lower(trim(e.domain_or_email)) = any (
            select lower(trim(x)) from unnest(coalesce(p_emails, '{}')) x))
      or (e.level = 'organisation' and (
            (e.normalized_org is not null and e.normalized_org = app.normalize_org(p_name))
         or (e.domain is not null and e.domain = app.domain_of(p_website))
         or (e.domain_or_email is not null and lower(e.domain_or_email) = any (
               select lower(trim(x)) from unnest(coalesce(p_emails, '{}')) x))
         or (e.domain is not null and e.domain = any (
               select app.domain_of(x) from unnest(coalesce(p_emails, '{}')) x)))))
  order by e.is_suppression desc
$$;

-- Private research history matches (staff only).
create or replace function app.matching_candidates(p_ws uuid, p_name text, p_website text)
returns setof public.research_candidates
language sql stable security definer set search_path = public as $$
  select r.* from research_candidates r
  where app.is_workspace_staff(p_ws) and r.workspace_id = p_ws
    and ((app.normalize_org(p_name) is not null and r.normalized_name = app.normalize_org(p_name))
      or (app.domain_of(p_website) is not null and r.domain = app.domain_of(p_website)))
  order by r.created_at desc
  limit 5
$$;

revoke execute on function app.prospect_readiness(uuid), app.contact_readiness(prospects, jsonb, prospect_contacts),
  app.recipient_block_reason(prospects, text), app.address_restriction(prospects, text), app.version_assurance(uuid),
  app.matching_candidates(uuid, text, text) from anon, public;
grant execute on function app.prospect_readiness(uuid), app.contact_readiness(prospects, jsonb, prospect_contacts),
  app.recipient_block_reason(prospects, text), app.address_restriction(prospects, text), app.version_assurance(uuid),
  app.matching_candidates(uuid, text, text) to authenticated, service_role;
