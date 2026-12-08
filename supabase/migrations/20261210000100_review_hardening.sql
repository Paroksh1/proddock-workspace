-- =============================================================================================
-- Independent technical review of a561aa3: qualification enforcement and message approval fixes.
--
-- Backward-compatible: functions are replaced and one trigger is added. No table is altered, no
-- data is rewritten, published versions and client decisions are untouched. Each fix is covered
-- by tests/review.test.ts; docs/REVIEW-FINDINGS.md records what was confirmed before the change.
-- =============================================================================================

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
create or replace function app.norm_key(t text) returns text
language sql immutable as $$ select nullif(regexp_replace(lower(trim(coalesce(t, ''))), '[\s-]+', '_', 'g'), '') $$;

-- What a provider's own wording means. Mirrors PROVIDER_RESULTS in src/lib/research/verification.ts.
-- Unrecognised wording returns null and is never treated as deliverable.
create or replace function app.verification_meaning(t text) returns text
language sql immutable as $$
  select case app.norm_key(t)
    when 'valid' then 'valid' when 'deliverable' then 'valid' when 'ok' then 'valid' when 'safe' then 'valid'
    when 'invalid' then 'invalid' when 'undeliverable' then 'invalid' when 'bounce' then 'invalid' when 'hard_bounce' then 'invalid'
    when 'rejected' then 'invalid' when 'bad' then 'invalid' when 'mailbox_not_found' then 'invalid'
    when 'catch_all' then 'catch_all' when 'catchall' then 'catch_all' when 'accept_all' then 'catch_all' when 'acceptall' then 'catch_all'
    when 'accept_all_unverifiable' then 'catch_all'
    when 'unknown' then 'unknown' when 'unverifiable' then 'unknown' when 'unknown_error' then 'unknown'
    when 'risky' then 'risky' when 'accept_with_risk' then 'risky' when 'do_not_mail' then 'risky' when 'role' then 'risky'
    when 'disposable' then 'disposable' when 'temporary' then 'disposable'
    when 'spamtrap' then 'spam_trap' when 'spam_trap' then 'spam_trap'
    when 'abuse' then 'abuse' when 'complainer' then 'abuse'
    when 'unverified' then 'unverified' when 'not_verified' then 'unverified'
    when 'unavailable' then 'verification_unavailable' when 'verification_unavailable' then 'verification_unavailable'
    when 'error' then 'verification_unavailable' when 'timeout' then 'verification_unavailable'
  end
$$;

-- Jurisdiction / country names compared case-insensitively, with common short forms folded.
-- Mirrors normJurisdiction in src/lib/research/policy.ts.
create or replace function app.norm_jurisdiction(t text) returns text
language sql immutable as $$
  select case k
    when 'us' then 'united states' when 'usa' then 'united states' when 'united states of america' then 'united states' when 'u s' then 'united states'
    when 'uk' then 'united kingdom' when 'gb' then 'united kingdom' when 'great britain' then 'united kingdom'
    when 'ca' then 'canada' when 'in' then 'india'
    else k end
  from (select nullif(regexp_replace(regexp_replace(lower(trim(coalesce(t, ''))), '\.', '', 'g'), '\s+', ' ', 'g'), '') as k) x
$$;

-- Campaign research geography (policy keys permitted_countries, paused_countries). Applies to new
-- research only: callers pass it for unpublished prospects, so published records are preserved.
create or replace function app.geography_block_reason(pol jsonb, p_country text) returns text
language plpgsql immutable as $$
declare
  permitted text[] := coalesce((select array_agg(app.norm_jurisdiction(x)) from jsonb_array_elements_text(coalesce(pol->'permitted_countries', '[]'::jsonb)) x where trim(x) <> ''), '{}');
  paused text[] := coalesce((select array_agg(app.norm_jurisdiction(x)) from jsonb_array_elements_text(coalesce(pol->'paused_countries', '[]'::jsonb)) x where trim(x) <> ''), '{}');
  c text := app.norm_jurisdiction(p_country);
begin
  if cardinality(paused) > 0 and c = any (paused) then
    return format('New research in %s is paused for this campaign.', p_country);
  end if;
  if cardinality(permitted) > 0 then
    if c is null then return 'The organisation''s country is not recorded; this campaign researches only specific countries.'; end if;
    if not (c = any (permitted)) then
      return format('%s is outside this campaign''s research geography (%s).', p_country,
        (select string_agg(x, ', ') from jsonb_array_elements_text(pol->'permitted_countries') x));
    end if;
  end if;
  return null;
end $$;

-- Why a recorded message is not covered by the client's message approval (null when it is).
create or replace function app.draft_mismatch_reason(e outreach_events, d outreach_drafts) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  approved_to text;
  norm_s text; norm_b text;
begin
  if d.id is null then
    return 'This campaign requires a client-approved email draft for each message, and none is linked.';
  end if;
  if d.prospect_id <> e.prospect_id then return 'The linked email draft belongs to a different prospect.'; end if;
  if d.status = 'used' then
    return 'The linked draft was already used for an earlier message. Each approved draft covers one message; a follow-up needs its own approved draft.';
  end if;
  if d.status <> 'approved' then
    return format('The linked email draft is not client-approved (status: %s).', replace(d.status, '_', ' '));
  end if;
  approved_to := coalesce(d.recipient_email, (select email from prospect_contacts where id = d.contact_id));
  if approved_to is null then
    return 'The approved draft does not name a recipient, so the client has not approved who receives it.';
  end if;
  if lower(trim(approved_to)) <> lower(trim(coalesce(e.recipient_email, ''))) then
    return format('The recipient %s is not the recipient the client approved (%s).', coalesce(e.recipient_email, '(none)'), approved_to);
  end if;
  norm_s := regexp_replace(trim(coalesce(e.subject, '')), '\s+', ' ', 'g');
  norm_b := regexp_replace(trim(coalesce(e.body, '')), '\s+', ' ', 'g');
  if norm_s <> regexp_replace(trim(coalesce(d.subject, '')), '\s+', ' ', 'g') then
    return 'The subject recorded differs from the client-approved draft.';
  end if;
  if norm_b <> regexp_replace(trim(coalesce(d.body, '')), '\s+', ' ', 'g') then
    return 'The message recorded differs from the client-approved draft.';
  end if;
  return null;
end $$;

-- Review fix 2c: what the client approved (or was asked to approve) cannot be edited in place.
create or replace function app.guard_draft_content() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    -- A direct delete is refused; removal as part of deleting the prospect or workspace (a cascade) is not.
    if old.status in ('approved', 'used') and pg_trigger_depth() = 1 then
      raise exception 'IMMUTABLE: an approved or used email draft cannot be deleted';
    end if;
    return old;
  end if;
  if old.status in ('submitted', 'approved', 'used')
     and (new.subject, new.body, new.recipient_email, new.recipient_name, new.contact_id, new.sender_email, new.prospect_id, new.version)
         is distinct from (old.subject, old.body, old.recipient_email, old.recipient_name, old.contact_id, old.sender_email, old.prospect_id, old.version) then
    raise exception 'IMMUTABLE: an email draft cannot be changed once it has been submitted for client approval; save a new version instead';
  end if;
  return new;
end $$;
drop trigger if exists guard_draft_content on public.outreach_drafts;
create trigger guard_draft_content before update or delete on public.outreach_drafts
  for each row execute function app.guard_draft_content();

-- ---------------------------------------------------------------------------------------------
-- Replaced functions (full definitions; changes are marked "Review fix")
-- ---------------------------------------------------------------------------------------------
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
  recips text[] := coalesce((select array_agg(app.norm_jurisdiction(x)) from jsonb_array_elements_text(coalesce(pol->'recipient_jurisdictions', '[]'::jsonb)) x where trim(x) <> ''), '{}');
  sender text := app.norm_jurisdiction(pol->>'sender_jurisdiction');
  meaning text;
  ind text;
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
  -- Review fix 1a: a relevant contact needs a confirmed current role, not merely the absence of an outdated one.
  if coalesce((pol->>'require_relevant_contact')::boolean, true) and ct.role_status is distinct from 'confirmed' then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason',
      format('The contact''s current role is not confirmed (recorded as %s).', coalesce(ct.role_status, 'not checked')));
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
    -- Review fix 1f: a "valid" status must agree with everything else the provider reported.
    meaning := app.verification_meaning(v.provider_result);
    if meaning is distinct from 'valid' then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', format('The provider result "%s" does not mean deliverable, so the "valid" status is not accepted.', v.provider_result));
    end if;
    if v.catch_all then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', 'The provider reported the domain as catch-all / accept-all, which contradicts a valid result.');
    end if;
    if app.verification_meaning(v.mailbox_status) is distinct from 'valid' and app.verification_meaning(v.mailbox_status) is not null then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', format('The provider reported the mailbox as "%s", which contradicts a valid result.', v.mailbox_status));
    end if;
    if app.verification_meaning(v.domain_status) is distinct from 'valid' and app.verification_meaning(v.domain_status) is not null then
      return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
        'reason', format('The provider reported the domain as "%s", which contradicts a valid result.', v.domain_status));
    end if;
    foreach ind in array coalesce(v.risk_indicators, '{}') loop
      if app.verification_meaning(ind) is not null and app.verification_meaning(ind) <> 'valid'
         and not (app.norm_key(ind) in ('role', 'role_account', 'role_based') and coalesce((pol->>'allow_role_based')::boolean, true)) then
        return fail || jsonb_build_object('code', 'verification_failed', 'verification_id', v.id,
          'reason', format('The provider flagged "%s", which contradicts a valid result.', ind));
      end if;
    end loop;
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
   order by assessed_on desc nulls last, recorded_at desc limit 1;  -- review fix 1e: newest assessment, not newest recording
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
    -- Review fix 1b / 1c: the assessment must be for a jurisdiction and sender the campaign actually uses.
    if cardinality(recips) > 0 and not (app.norm_jurisdiction(a.recipient_jurisdiction) = any (recips)) then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', format('Recipient jurisdiction %s is not one this campaign permits (%s).', a.recipient_jurisdiction,
          (select string_agg(x, ', ') from jsonb_array_elements_text(pol->'recipient_jurisdictions') x)));
    end if;
    if sender is not null and app.norm_jurisdiction(a.sender_jurisdiction) is distinct from sender then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', format('The assessment''s sender jurisdiction (%s) does not match the campaign''s sender jurisdiction (%s).',
          coalesce(a.sender_jurisdiction, 'not recorded'), pol->>'sender_jurisdiction'));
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
                            'verification_id', v.id, 'eligibility_id', a.id, 'reason', null,
                            'conditions', nullif(trim(coalesce(a.conditions, '')), ''));
end $$;

create or replace function app.prospect_readiness(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p prospects;
  c campaigns;
  pol jsonb;
  enforced boolean;
  thr numeric;
  tpl scorecard_templates;
  geo text;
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
  -- Review fix 1h: the campaign's current threshold applies (stored score assessments are not rewritten).
  select * into tpl from scorecard_templates where id = c.scorecard_template_id;
  if tpl.id is not null and tpl.threshold is not null and (p.score_max is null or p.score_max = tpl.max_score) then
    thr := tpl.threshold;
  else
    thr := coalesce(nullif(c.settings->>'min_qualification_score', '')::numeric, p.score_threshold);
  end if;
  geo := case when p.current_version_id is null then app.geography_block_reason(pol, p.country) end;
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
  elsif geo is not null then
    state := 'qualification_failed'; reason := geo;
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
    'conditions', best->>'conditions',
    'flags', to_jsonb(flags));
end $$;

create or replace function app.guard_outreach_event() returns trigger
language plpgsql as $$
declare
  p prospects;
  c campaigns;
  d outreach_drafts;
  reason text;
begin
  if new.kind in ('initial', 'follow_up', 'scheduled') then
    select * into p from prospects where id = new.prospect_id;
    select * into c from campaigns where id = p.campaign_id;
    if new.draft_id is not null then
      select * into d from outreach_drafts where id = new.draft_id;
      -- What was sent is recorded; an empty subject or body means "as in the linked draft".
      if d.id is not null and d.prospect_id = new.prospect_id then
        new.subject := coalesce(new.subject, d.subject);
        new.body := coalesce(new.body, d.body);
      end if;
    end if;
    -- Review fix 2d: ordinary outreach names the address it went to.
    if new.kind in ('initial', 'follow_up') and nullif(trim(coalesce(new.recipient_email, '')), '') is null then
      reason := 'No recipient email address is recorded for this outreach.';
    end if;
    if reason is null then reason := app.outreach_block_reason(p, 'ready'); end if;
    if reason is null then reason := app.recipient_block_reason(p, new.recipient_email); end if;
    -- Review fixes 2a–2c, 2f: client message approval covers one exact message to one recipient.
    if reason is null and c.message_approval_required then
      reason := app.draft_mismatch_reason(new, d);
    end if;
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
  -- Review fix 2h: Gate A applies to every publication, including revisions and corrections.
  if c.settings ? 'qualification_policy' then
    declare r jsonb := app.prospect_readiness(p_prospect);
    begin
      if not (r->>'publish_ok')::boolean then
        raise exception 'QUALIFICATION: this revision cannot be published: %', r->>'reason';
      end if;
    end;
  end if;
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
                        order by a.assessed_on desc nulls last, a.recorded_at desc limit 1))  -- review fix 1e (same order as the gate)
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
