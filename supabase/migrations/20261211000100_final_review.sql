-- Final production-readiness review (after 170fdcd). Each change fixes a defect reproduced by
-- tests/final.test.ts; see docs/REVIEW-FINDINGS.md ("Final review"). Functions and one trigger are
-- replaced; no table is altered and no existing record is rewritten except the backfill noted below.

-- Final review A3: approved text is compared exactly, except for line-ending style, trailing spaces
-- and runs of spaces inside a line. Line breaks and blank lines are part of the approved message.
create or replace function app.norm_message(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(replace(replace(coalesce(t, ''), E'\r\n', E'\n'), E'\r', E'\n'),
         E'[ \t]+\n', E'\n', 'g'), E'[ \t]+', ' ', 'g'), E' \t\n')
$$;

create or replace function app.draft_mismatch_reason(e outreach_events, d outreach_drafts) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  approved_to text;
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
  -- Final review A2: the address fixed when the draft was submitted, not the contact's current address.
  approved_to := d.recipient_email;
  if approved_to is null then
    return 'The approved draft does not name a recipient, so the client has not approved who receives it.';
  end if;
  if lower(trim(approved_to)) <> lower(trim(coalesce(e.recipient_email, ''))) then
    return format('The recipient %s is not the recipient the client approved (%s).', coalesce(e.recipient_email, '(none)'), approved_to);
  end if;
  if regexp_replace(btrim(coalesce(e.subject, '')), '\s+', ' ', 'g') <> regexp_replace(btrim(coalesce(d.subject, '')), '\s+', ' ', 'g') then
    return 'The subject recorded differs from the client-approved draft.';
  end if;
  if app.norm_message(e.body) <> app.norm_message(d.body) then
    return 'The message recorded differs from the client-approved draft.';
  end if;
  return null;
end $$;

-- Final review A2 and A4: drafts move through their statuses only along the approval workflow.
-- Approval and change requests are recorded only by app.decide_message_draft (the client's decision);
-- a used draft is final; the recipient is fixed when the draft is submitted for approval.
create or replace function app.guard_draft_content() returns trigger
language plpgsql as $$
declare
  direct boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'DELETE' then
    -- A direct delete is refused; removal as part of deleting the prospect or workspace (a cascade) is not.
    if old.status in ('approved', 'used') and pg_trigger_depth() = 1 then
      raise exception 'IMMUTABLE: an approved or used email draft cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if direct and new.status not in ('draft', 'submitted') then
      raise exception 'IMMUTABLE: a new email draft starts as a draft; only the client''s decision approves it';
    end if;
  else
    if old.status in ('submitted', 'approved', 'used')
       and (new.subject, new.body, new.recipient_email, new.recipient_name, new.contact_id, new.sender_email, new.prospect_id, new.version)
           is distinct from (old.subject, old.body, old.recipient_email, old.recipient_name, old.contact_id, old.sender_email, old.prospect_id, old.version) then
      raise exception 'IMMUTABLE: an email draft cannot be changed once it has been submitted for client approval; save a new version instead';
    end if;
    if new.status is distinct from old.status then
      if old.status = 'used' then
        raise exception 'IMMUTABLE: a used email draft cannot change status';
      end if;
      if direct and new.status in ('approved', 'changes_requested') then
        raise exception 'IMMUTABLE: only the client''s decision can approve an email draft or request changes';
      end if;
      if direct and old.status = 'approved' and new.status not in ('used', 'superseded') then
        raise exception 'IMMUTABLE: an approved email draft can only be used or withdrawn';
      end if;
    end if;
  end if;
  -- Fix the recipient at submission: the client approves a message to a specific address.
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted')
     and nullif(trim(coalesce(new.recipient_email, '')), '') is null and new.contact_id is not null then
    new.recipient_email := (select email from prospect_contacts where id = new.contact_id);
  end if;
  return new;
end $$;
drop trigger if exists guard_draft_content on public.outreach_drafts;

-- Drafts already awaiting or holding approval with no stored address: store the contact's address now.
update outreach_drafts d set recipient_email = c.email
  from prospect_contacts c
 where c.id = d.contact_id and d.status in ('submitted', 'approved') and nullif(trim(coalesce(d.recipient_email, '')), '') is null;

create trigger guard_draft_content before insert or update or delete on public.outreach_drafts
  for each row execute function app.guard_draft_content();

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
  -- Final review B1: a confirmed role is backed by a source and the date it was checked.
  if coalesce((pol->>'require_relevant_contact')::boolean, true)
     and (nullif(trim(coalesce(ct.role_source, '')), '') is null or ct.role_checked_on is null) then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason',
      'The contact''s role confirmation has no source and date recorded.');
  end if;
  -- Final review B1: how the address was obtained is recorded.
  if ct.email_discovery_method is null
     or coalesce(nullif(trim(coalesce(ct.email_source_url, '')), ''), nullif(trim(coalesce(ct.email_source_type, '')), ''),
                 nullif(trim(coalesce(ct.email_source_excerpt, '')), '')) is null then
    return fail || jsonb_build_object('code', 'contact_unavailable', 'reason',
      'How this email address was obtained is not recorded (discovery method and source).');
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
    -- Final review B1: a "valid" claim carries a provider reference, an evidence note or an evidence link.
    if coalesce(nullif(trim(coalesce(v.provider_reference, '')), ''), nullif(trim(coalesce(v.evidence, '')), ''),
                nullif(trim(coalesce(v.evidence_url, '')), '')) is null then
      return fail || jsonb_build_object('code', 'verification_incomplete', 'verification_id', v.id,
        'reason', 'The verification record has no supporting evidence (provider reference, evidence note or link).');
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
    -- Final review B2: a future-dated assessment is not a current assessment, and it cannot hide one.
    if a.assessed_on > current_date + 1 then
      return fail || jsonb_build_object('code', 'eligibility_review_required', 'verification_id', v.id, 'eligibility_id', a.id,
        'reason', 'The latest eligibility assessment is dated in the future.');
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
      -- Final review A1: the draft row is locked so two recordings cannot both use it.
      select * into d from outreach_drafts where id = new.draft_id for update;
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
      -- Final review A1: the approved draft is consumed in the same statement that records the send.
      if reason is null and new.kind in ('initial', 'follow_up') then
        update outreach_drafts set status = 'used', updated_at = now() where id = d.id;
      end if;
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

