-- =============================================================================================
-- Source, privacy-notice, suppression and launch-approval controls.
--
-- Everything here is opt-in per campaign through new Qualification & Outreach Policy keys, which
-- default to off. Campaigns that do not set them behave exactly as before. The exceptions are the
-- suppression safeguards (section 5), which tighten opt-out handling for every client.
--
--   official_website_source_only   only addresses published on the organisation's official website,
--                                  with an exact source URL, collection date and privacy footer type
--   allowed_footer_types           ["A","B","C"] (empty = all three)
--   require_privacy_footer_config  no send-ready status until the privacy notice settings are complete
--   require_launch_approval        no send-ready status until written client launch approval is recorded
-- =============================================================================================

-- ---------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------
alter table public.prospect_contacts
  add column if not exists privacy_footer_type text check (privacy_footer_type in ('A', 'B', 'C')),
  add column if not exists historical_source_approval text,
  add column if not exists privacy_info_provided_at timestamptz;

comment on column public.prospect_contacts.privacy_footer_type is
  'A: published on the official website. B: historical provider discovery, later confirmed on the official website. C: historical job-posting discovery, later confirmed on the official website.';
comment on column public.prospect_contacts.historical_source_approval is
  'For footer types B and C: the client''s written approval to retain the historical address (reference and date).';
comment on column public.prospect_contacts.privacy_info_provided_at is
  'When the privacy information (footer) was first provided to this address, from recorded outreach.';

alter table public.campaigns
  add column if not exists launch_approved_on date,
  add column if not exists launch_approved_by_name text,
  add column if not exists launch_approval_reference text,
  add column if not exists launch_recorded_by uuid references public.profiles(id),
  add column if not exists launch_recorded_at timestamptz;

alter table public.exclusions
  add column if not exists request_channel text,
  add column if not exists response_due_on date,
  add column if not exists resolution_status text check (resolution_status in ('open', 'resolved')),
  add column if not exists resolved_at timestamptz,
  add column if not exists resolved_by uuid references public.profiles(id),
  add column if not exists resolution_note text;

alter table public.outreach_events
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;

-- Existing contacts are not given a footer type here: it is recorded per contact from the evidence
-- on file (and the client's approval for historical types B and C), so nothing is assumed.

-- ---------------------------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------------------------
create or replace function app.add_business_days(d date, n integer) returns date
language plpgsql immutable as $$
declare r date := d; k integer := 0;
begin
  if d is null then return null; end if;
  while k < n loop
    r := r + 1;
    if extract(isodow from r) < 6 then k := k + 1; end if;
  end loop;
  return r;
end $$;

-- Why an address does not meet the official-website source rule (null = it does).
create or replace function app.source_block_reason(p prospects, pol jsonb, ct prospect_contacts) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  host text;
  types text[] := coalesce((select array_agg(upper(trim(x))) from jsonb_array_elements_text(coalesce(pol->'allowed_footer_types', '[]'::jsonb)) x
                            where trim(x) <> ''), '{}');
begin
  if not coalesce((pol->>'official_website_source_only')::boolean, false) then return null; end if;
  if cardinality(types) = 0 then types := array['A', 'B', 'C']; end if;
  if coalesce(ct.email_publication, '') <> 'published'
     or coalesce(ct.email_discovery_method, '') not in ('published_source', 'provider_lookup') then
    return 'Only addresses published on the organisation''s official website are permitted; this address is not recorded as published there.';
  end if;
  if nullif(trim(coalesce(ct.email_source_url, '')), '') is null then
    return 'The exact official website page where this address is published is not recorded.';
  end if;
  if ct.email_source_url !~* '^https?://' then
    return 'The recorded source is not a web address on the organisation''s official website.';
  end if;
  if p.domain is null then
    return 'The organisation''s official website is not recorded, so the address source cannot be confirmed as official.';
  end if;
  host := app.domain_of(ct.email_source_url);
  if host is distinct from p.domain and host not like '%.' || p.domain then
    return format('The source page (%s) is not on the organisation''s official website (%s).', host, p.domain);
  end if;
  if ct.email_discovered_on is null then
    return 'The original collection date of this address is not recorded.';
  end if;
  if ct.email_discovered_on > current_date then
    return 'The recorded collection date is in the future.';
  end if;
  if ct.privacy_footer_type is null then
    return 'The privacy footer type (A, B or C) for this address is not recorded.';
  end if;
  if not (ct.privacy_footer_type = any (types)) then
    return format('Privacy footer type %s is not permitted for this campaign.', ct.privacy_footer_type);
  end if;
  if ct.privacy_footer_type = 'A' and ct.email_discovery_method <> 'published_source' then
    return 'Footer type A applies only to addresses found on the official website; record the historical source type (B or C).';
  end if;
  if ct.privacy_footer_type in ('B', 'C') and length(trim(coalesce(ct.historical_source_approval, ''))) < 5 then
    return format('A historical (type %s) address needs the client''s written approval to retain it recorded.', ct.privacy_footer_type);
  end if;
  return null;
end $$;

-- Why the campaign is not ready to send (privacy notice configuration and launch approval). Null = ready.
create or replace function app.send_ready_block_reason(c campaigns, p_contact uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  pol jsonb := c.settings->'qualification_policy';
  s jsonb := c.settings;
  ft text;
  blank text := '^\s*$';
begin
  if pol is null then return null; end if;
  if coalesce((pol->>'require_privacy_footer_config')::boolean, false) then
    if coalesce(s->>'privacy_notice_url', '') !~* '^https?://\S+$' then
      return 'The approved privacy notice URL is not configured for this campaign.';
    end if;
    if coalesce(s->>'privacy_notice_published_on', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      return 'The publication date of the privacy notice is not recorded for this campaign.';
    end if;
    if coalesce(s->>'sender_identity', '') ~ blank then
      return 'The sender identity for the privacy footer is not configured.';
    end if;
    if coalesce(s->>'sender_postal_address', '') ~ blank then
      return 'The sender postal address for the privacy footer is not configured.';
    end if;
    if coalesce(s->>'opt_out_wording', '') ~ blank then
      return 'The opt-out wording for the privacy footer is not configured.';
    end if;
    if p_contact is not null then
      select privacy_footer_type into ft from prospect_contacts where id = p_contact;
      if ft is null then
        return 'The privacy footer type for the recipient is not recorded.';
      end if;
      if coalesce(s->>('footer_text_' || lower(ft)), '') ~ blank then
        return format('The privacy footer text for source type %s is not configured.', ft);
      end if;
    end if;
  end if;
  if coalesce((pol->>'require_launch_approval')::boolean, false) and c.launch_approved_on is null then
    return 'Written client launch approval for this campaign has not been recorded.';
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Readiness: the existing functions are kept unchanged and extended by wrappers.
-- ---------------------------------------------------------------------------------------------
alter function app.contact_readiness(prospects, jsonb, prospect_contacts) rename to contact_readiness_core;
alter function app.prospect_readiness(uuid) rename to prospect_readiness_core;
alter function app.outreach_block_reason(prospects, text) rename to outreach_block_reason_core;
alter function app.recipient_block_reason(prospects, text) rename to recipient_block_reason_core;

create or replace function app.contact_readiness(p prospects, pol jsonb, ct prospect_contacts) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb := app.contact_readiness_core(p, pol, ct);
  src text;
begin
  -- Suppressions, exclusions and a missing address keep their own (more specific) result.
  if ct.email_normalized is null or r->>'code' in ('outreach_blocked', 'duplicate_or_excluded') then return r; end if;
  src := app.source_block_reason(p, pol, ct);
  if src is null then return r; end if;
  return jsonb_build_object('ok', false, 'code', 'contact_unavailable', 'contact_id', ct.id, 'email', ct.email, 'reason', src,
                            'verification_id', r->>'verification_id', 'eligibility_id', r->>'eligibility_id');
end $$;

create or replace function app.prospect_readiness(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb := app.prospect_readiness_core(p_id);
  c campaigns;
  why text;
begin
  if r is null or not coalesce((r->>'outreach_ok')::boolean, false) then return r; end if;
  select c2.* into c from campaigns c2 join prospects p on p.campaign_id = c2.id where p.id = p_id;
  why := app.send_ready_block_reason(c, nullif(r->>'contact_id', '')::uuid);
  if why is null then return r; end if;
  return r || jsonb_build_object('state', 'outreach_blocked', 'reason', why, 'outreach_ok', false);
end $$;

create or replace function app.outreach_block_reason(p prospects, p_stage text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  reason text;
  c campaigns;
begin
  -- Called from BEFORE triggers with NEW, whose generated columns are not yet computed: derive them,
  -- so organisation-level exclusions and the official-website rule see the real name and domain.
  p.normalized_name := app.normalize_org(p.organisation_name);
  p.domain := app.domain_of(p.website);
  reason := app.outreach_block_reason_core(p, p_stage);
  if reason is not null or p_stage <> 'ready' then return reason; end if;
  select * into c from campaigns where id = p.campaign_id;
  return app.send_ready_block_reason(c, null);
end $$;

create or replace function app.recipient_block_reason(p prospects, p_email text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  reason text := app.recipient_block_reason_core(p, p_email);
  c campaigns;
  ct uuid;
begin
  if reason is not null or p_email is null then return reason; end if;
  select * into c from campaigns where id = p.campaign_id;
  select id into ct from prospect_contacts where prospect_id = p.id and email_normalized = lower(trim(p_email)) limit 1;
  if ct is null then return null; end if;
  return app.send_ready_block_reason(c, ct);
end $$;

revoke execute on function app.contact_readiness_core(prospects, jsonb, prospect_contacts), app.prospect_readiness_core(uuid),
  app.outreach_block_reason_core(prospects, text), app.recipient_block_reason_core(prospects, text),
  app.contact_readiness(prospects, jsonb, prospect_contacts), app.prospect_readiness(uuid),
  app.outreach_block_reason(prospects, text), app.recipient_block_reason(prospects, text),
  app.source_block_reason(prospects, jsonb, prospect_contacts), app.send_ready_block_reason(campaigns, uuid) from anon, public;
grant execute on function app.contact_readiness_core(prospects, jsonb, prospect_contacts), app.prospect_readiness_core(uuid),
  app.outreach_block_reason_core(prospects, text), app.recipient_block_reason_core(prospects, text),
  app.contact_readiness(prospects, jsonb, prospect_contacts), app.prospect_readiness(uuid),
  app.outreach_block_reason(prospects, text), app.recipient_block_reason(prospects, text),
  app.source_block_reason(prospects, jsonb, prospect_contacts), app.send_ready_block_reason(campaigns, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. Launch approval: recorded only by a super administrator, with a written reference.
-- ---------------------------------------------------------------------------------------------
create or replace function app.guard_launch_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.launch_approved_on, new.launch_approved_by_name, new.launch_approval_reference)
     is not distinct from (old.launch_approved_on, old.launch_approved_by_name, old.launch_approval_reference) then
    return new;
  end if;
  if not app.is_super_admin() then
    raise exception 'PERMISSION: only a super administrator can record or withdraw campaign launch approval';
  end if;
  if new.launch_approved_on is not null then
    if length(trim(coalesce(new.launch_approval_reference, ''))) < 10 or length(trim(coalesce(new.launch_approved_by_name, ''))) < 2 then
      raise exception 'INVALID: record who approved the launch and the written approval reference';
    end if;
    if new.launch_approved_on > current_date then
      raise exception 'INVALID: the launch approval date cannot be in the future';
    end if;
  end if;
  new.launch_recorded_by := auth.uid();
  new.launch_recorded_at := now();
  return new;
end $$;
drop trigger if exists guard_launch_approval on public.campaigns;
create trigger guard_launch_approval before update of launch_approved_on, launch_approved_by_name, launch_approval_reference
  on public.campaigns for each row execute function app.guard_launch_approval();

-- ---------------------------------------------------------------------------------------------
-- 5. Suppressions (every client): workspace-wide, deadline tracked, applied immediately.
-- ---------------------------------------------------------------------------------------------
create or replace function app.prepare_suppression() returns trigger
language plpgsql as $$
begin
  if new.is_suppression then
    -- A suppression applies to every campaign of the client.
    new.scope := 'workspace';
    new.requested_on := coalesce(new.requested_on, current_date);
    if new.reason = 'opt_out' then
      new.response_due_on := coalesce(new.response_due_on, app.add_business_days(new.requested_on, 2));
      new.resolution_status := coalesce(new.resolution_status, 'open');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists prepare_suppression on public.exclusions;
create trigger prepare_suppression before insert on public.exclusions
  for each row execute function app.prepare_suppression();

create or replace function app.apply_suppression() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  addr text := lower(trim(new.domain_or_email));
  ids uuid[];
  n_drafts integer := 0;
  n_events integer := 0;
begin
  if not new.is_suppression or new.lifted_at is not null then return new; end if;
  select coalesce(array_agg(pr.id), '{}') into ids from prospects pr
   where pr.workspace_id = new.workspace_id
     and ((new.level = 'contact' and exists (select 1 from prospect_contacts pc where pc.prospect_id = pr.id and pc.email_normalized = addr))
       or (new.level = 'organisation' and (
             (new.normalized_org is not null and new.normalized_org = pr.normalized_name)
          or (new.domain is not null and (new.domain = pr.domain or exists (
                select 1 from prospect_contacts pc where pc.prospect_id = pr.id
                  and (pc.email_normalized = addr or app.domain_of(pc.email) = new.domain)))))));
  -- Pending follow-ups stop and prepared or scheduled outreach is paused.
  update prospects
     set next_follow_up_on = null,
         outreach_status = case when outreach_status in ('message_prepared', 'ready', 'scheduled', 'follow_up_pending') then 'paused' else outreach_status end,
         do_not_contact = do_not_contact or new.level = 'organisation',
         updated_at = now()
   where id = any (ids);
  -- Unsent drafts to the address (or to anyone at a suppressed organisation) are withdrawn.
  update outreach_drafts
     set status = 'superseded', updated_at = now()
   where prospect_id = any (ids) and status in ('draft', 'submitted', 'approved', 'changes_requested')
     and (new.level = 'organisation' or lower(trim(coalesce(recipient_email, ''))) = addr
          or contact_id in (select id from prospect_contacts where prospect_id = any (ids) and email_normalized = addr));
  get diagnostics n_drafts = row_count;
  -- Scheduled sends that have not happened yet are cancelled.
  update outreach_events
     set cancelled_at = now(), cancel_reason = 'Cancelled automatically: the recipient is suppressed (' || replace(new.reason, '_', ' ') || ').'
   where prospect_id = any (ids) and kind in ('scheduled', 'initial', 'follow_up') and occurred_at > now() and cancelled_at is null
     and (new.level = 'organisation' or lower(trim(coalesce(recipient_email, ''))) = addr);
  get diagnostics n_events = row_count;
  insert into audit_events (workspace_id, actor_id, action, entity_type, entity_id, summary, after_values, client_visible)
  values (new.workspace_id, auth.uid(), 'suppression.applied', 'exclusion', new.id,
          format('Suppression applied immediately: %s prospect(s) paused with follow-ups cleared, %s draft(s) withdrawn, %s scheduled send(s) cancelled.',
                 cardinality(ids), n_drafts, n_events),
          jsonb_build_object('prospects', cardinality(ids), 'drafts', n_drafts, 'scheduled', n_events), false);
  return new;
end $$;
drop trigger if exists apply_suppression on public.exclusions;
create trigger apply_suppression after insert on public.exclusions
  for each row execute function app.apply_suppression();

-- A suppressed organisation cannot be reactivated by clearing "do not contact".
create or replace function app.guard_do_not_contact() returns trigger
language plpgsql security definer set search_path = public as $$
declare ex exclusions;
begin
  if old.do_not_contact and not new.do_not_contact then
    select e.* into ex from exclusions e
     where e.workspace_id = new.workspace_id and e.lifted_at is null and e.is_suppression and e.level = 'organisation'
       -- Generated columns are not yet computed in a BEFORE trigger, so they are derived here.
       and ((e.normalized_org is not null and e.normalized_org = app.normalize_org(new.organisation_name))
         or (e.domain is not null and e.domain = app.domain_of(new.website)))
     limit 1;
    if ex.id is not null then
      raise exception 'PROTECTED: this organisation is suppressed (%). Lift the suppression with a documented basis first.', replace(ex.reason, '_', ' ');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_do_not_contact on public.prospects;
create trigger guard_do_not_contact before update of do_not_contact on public.prospects
  for each row execute function app.guard_do_not_contact();

-- Outreach events: no exception can schedule a send to a suppressed address; a send recorded as an
-- exception to a suppressed address is logged as a breach and administrators are told. Recorded
-- initial / follow-up outreach marks the privacy information as provided where the campaign requires the footer.
create or replace function app.guard_suppressed_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p prospects;
  ex exclusions;
begin
  if new.kind not in ('initial', 'follow_up', 'scheduled') or nullif(trim(coalesce(new.recipient_email, '')), '') is null then
    return new;
  end if;
  select * into p from prospects where id = new.prospect_id;
  ex := app.address_restriction(p, new.recipient_email);
  if ex.id is null or not ex.is_suppression then return new; end if;
  if new.kind = 'scheduled' or new.occurred_at > now() + interval '5 minutes' then
    raise exception 'OUTREACH_BLOCKED: % is suppressed (%); a send to it cannot be scheduled.', new.recipient_email, replace(ex.reason, '_', ' ');
  end if;
  if new.is_exception then
    perform app.log_event(new.workspace_id, 'outreach.suppression_breach', 'prospect', new.prospect_id,
      format('Outreach to a suppressed address was recorded (%s). Reason given: %s', replace(ex.reason, '_', ' '), new.exception_reason), null, null, false);
    perform app.notify(new.workspace_id, 'staff', 'compliance', 'Outreach recorded to a suppressed address',
      'A send to a suppressed address was recorded as an exception. Review it on the compliance page.', '/admin/compliance', null, false);
  end if;
  return new;
end $$;
drop trigger if exists guard_suppressed_event on public.outreach_events;
create trigger guard_suppressed_event before insert on public.outreach_events
  for each row execute function app.guard_suppressed_event();

create or replace function app.record_privacy_info_provided() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('initial', 'follow_up') and new.cancelled_at is null and new.occurred_at <= now() + interval '5 minutes'
     and nullif(trim(coalesce(new.recipient_email, '')), '') is not null
     and exists (select 1 from campaigns c where c.id = new.campaign_id
                   and coalesce((c.settings->'qualification_policy'->>'require_privacy_footer_config')::boolean, false)) then
    update prospect_contacts set privacy_info_provided_at = least(coalesce(privacy_info_provided_at, new.occurred_at), new.occurred_at)
     where prospect_id = new.prospect_id and email_normalized = lower(trim(new.recipient_email));
  end if;
  return new;
end $$;
drop trigger if exists record_privacy_info_provided on public.outreach_events;
create trigger record_privacy_info_provided after insert on public.outreach_events
  for each row execute function app.record_privacy_info_provided();

-- ---------------------------------------------------------------------------------------------
-- 6. Article 14: privacy-notice deadline for retained records (collection date + one month).
-- ---------------------------------------------------------------------------------------------
create or replace view public.privacy_notice_deadlines with (security_invoker = true) as
select pc.id as contact_id, pc.prospect_id, pc.workspace_id, p.campaign_id, p.organisation_name, pc.full_name, pc.email,
       pc.email_discovered_on as collected_on,
       (pc.email_discovered_on + interval '1 month')::date as notice_due_on,
       pc.privacy_info_provided_at, pc.privacy_footer_type,
       case when pc.privacy_info_provided_at is not null then 'provided'
            when (pc.email_discovered_on + interval '1 month')::date < current_date then 'overdue'
            when (pc.email_discovered_on + interval '1 month')::date <= current_date + 7 then 'due_soon'
            else 'open' end as notice_status
  from prospect_contacts pc
  join prospects p on p.id = pc.prospect_id
  join campaigns c on c.id = p.campaign_id
 where pc.email_normalized is not null and pc.email_discovered_on is not null and p.archived_at is null
   and coalesce((c.settings->'qualification_policy'->>'official_website_source_only')::boolean, false);
grant select on public.privacy_notice_deadlines to authenticated;
