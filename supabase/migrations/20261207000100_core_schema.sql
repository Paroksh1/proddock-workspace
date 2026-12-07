-- ProdDock Workspace — core schema
-- Hierarchy: ProdDock -> client_organisations -> workspaces -> campaigns -> batches -> prospects
--            -> contacts / evidence / assessments / versions / decisions / outreach / responses ...
-- Every tenant-scoped table carries workspace_id so row-level security can be enforced directly.

create extension if not exists pg_trgm with schema extensions;

create schema if not exists app;
comment on schema app is 'Private helpers and workflow functions. Not exposed through the REST API.';
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------------------------
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Normalise an organisation name for duplicate detection: lower case, no punctuation,
-- common legal suffixes removed. "K Raheja Corp Homes Pvt. Ltd." -> "k raheja corp homes"
create or replace function app.normalize_org(p text) returns text
language sql immutable as $$
  select nullif(trim(regexp_replace(
           regexp_replace(
             regexp_replace(lower(coalesce(p, '')), '[^a-z0-9 ]+', ' ', 'g'),
             '\m(pvt|private|ltd|limited|llp|llc|inc|incorporated|plc|gmbh|the)\M', ' ', 'g'),
           '\s+', ' ', 'g')), '')
$$;

-- Extract a bare domain from a URL or email address. "https://www.maxestates.in/x" -> "maxestates.in"
create or replace function app.domain_of(p text) returns text
language sql immutable as $$
  select nullif(
    regexp_replace(
      regexp_replace(
        regexp_replace(lower(trim(coalesce(p, ''))), '^[a-z]+://', ''),
        '^(.*@)?(www\.)?', ''),
      '[/:?#].*$', ''),
    '')
$$;

-- ---------------------------------------------------------------------------------------------
-- People and tenancy
-- ---------------------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  title text,
  global_role text not null check (global_role in ('super_admin', 'operations', 'client')),
  is_active boolean not null default true,
  must_change_password boolean not null default true,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.profiles.global_role is
  'super_admin and operations are ProdDock staff; client users get reviewer/viewer roles per workspace.';

create table public.client_organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  website text,
  country text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  client_org_id uuid not null references public.client_organisations(id),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
  status text not null default 'active' check (status in ('active', 'archived')),
  timezone text not null default 'UTC',
  client_exports_enabled boolean not null default false,
  is_sample boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index on public.workspaces (client_org_id);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('operations', 'client_reviewer', 'client_viewer')),
  -- Small predefined permission model for operations members (super admins always have both).
  can_publish boolean not null default false,
  can_delete boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
create index on public.workspace_members (user_id);

-- ---------------------------------------------------------------------------------------------
-- Campaigns, operating agreement and scorecards
-- ---------------------------------------------------------------------------------------------
create table public.scorecard_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid, -- set after the campaign exists (fk added below)
  name text not null,
  version integer not null default 1,
  max_score numeric(6,2) not null check (max_score > 0),
  threshold numeric(6,2) not null,
  notes text,
  is_current boolean not null default true,
  supersedes_id uuid references public.scorecard_templates(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.scorecard_templates (workspace_id);

create table public.scorecard_criteria (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.scorecard_templates(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  label text not null,
  description text,
  points numeric(6,2) not null check (points <> 0), -- negative = deduction
  sort integer not null default 0
);
create index on public.scorecard_criteria (template_id);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  status text not null default 'active'
    check (status in ('draft', 'active', 'paused', 'completed', 'archived')),
  objective text,
  approval_required boolean not null default true,
  message_approval_required boolean not null default false,
  start_date date,
  end_date date,
  assigned_staff_id uuid references public.profiles(id),
  client_contact_name text,
  scorecard_template_id uuid references public.scorecard_templates(id),
  -- The remaining operating-agreement fields (targeting, exclusions, tone, volumes, timings ...)
  settings jsonb not null default '{}'::jsonb,
  settings_version integer not null default 1,
  lock_version integer not null default 1,
  is_sample boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index on public.campaigns (workspace_id);
alter table public.scorecard_templates
  add constraint scorecard_templates_campaign_fk foreign key (campaign_id) references public.campaigns(id) on delete cascade;

create table public.campaign_revisions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version integer not null,
  snapshot jsonb not null,
  changed_fields text[] not null default '{}',
  summary text,
  changed_by uuid references public.profiles(id),
  changed_at timestamptz not null default now(),
  unique (campaign_id, version)
);

-- ---------------------------------------------------------------------------------------------
-- Research batches and prospects
-- ---------------------------------------------------------------------------------------------
create table public.batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  title text not null,
  sequence integer not null default 1,
  kind text not null default 'daily' check (kind in ('daily', 'supplement')),
  supplement_of uuid references public.batches(id),
  research_date date not null,
  summary text,
  targeting_focus text,
  observations text,
  client_questions text,
  client_notes text,
  status text not null default 'draft' check (status in
    ('draft', 'ready', 'published', 'under_review', 'partially_reviewed', 'review_completed', 'archived')),
  published_at timestamptz,
  published_by uuid references public.profiles(id),
  first_viewed_at timestamptz,
  review_completed_at timestamptz,
  lock_version integer not null default 1,
  is_sample boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index on public.batches (workspace_id, research_date desc);
create index on public.batches (campaign_id);

create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  batch_id uuid references public.batches(id),
  -- A. Organisation
  organisation_name text not null,
  normalized_name text generated always as (app.normalize_org(organisation_name)) stored,
  website text,
  domain text generated always as (app.domain_of(website)) stored,
  industry text,
  category text,
  country text,
  region text,
  city text,
  address text,
  description text,
  parent_company text,
  project_name text,
  -- B. Opportunity research
  opportunity_summary text,
  project_identified text,
  relevance text,
  why_now text,
  relevant_service text,
  business_requirement text,
  project_stage text,
  timeframe text,
  commercial_opportunity text,
  risks text,
  competitor_relationship text,
  needs_verification text,
  -- Structured findings, each labelled confirmed / reported / hypothesis.
  findings jsonb not null default '[]'::jsonb,
  -- E. Outreach rationale
  primary_reason text,
  positioning text,
  personalisation_angle text,
  value_proposition text,
  opening_approach text,
  client_service text,
  suggested_next_action text,
  objections text,
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  confidence text not null default 'medium' check (confidence in ('high', 'medium', 'low')),
  -- F. Score (denormalised from the current assessment)
  score_total numeric(6,2),
  score_max numeric(6,2),
  score_threshold numeric(6,2),
  -- Independent status dimensions
  research_status text not null default 'draft' check (research_status in
    ('draft', 'in_progress', 'ready_for_review', 'internally_reviewed', 'published', 'revision_required', 'archived')),
  approval_status text not null default 'not_submitted' check (approval_status in
    ('not_submitted', 'pending_approval', 'approved', 'rejected', 'changes_requested', 'on_hold', 'withdrawn', 'not_required')),
  outreach_status text not null default 'not_contacted' check (outreach_status in
    ('not_contacted', 'message_prepared', 'ready', 'scheduled', 'initial_sent', 'follow_up_pending',
     'awaiting_response', 'response_received', 'completed', 'paused', 'delivery_failed')),
  outcome text not null default 'not_established' check (outcome in
    ('not_established', 'interested', 'more_info_requested', 'referred', 'meeting_proposed', 'meeting_booked',
     'meeting_completed', 'qualified_opportunity', 'future_opportunity', 'not_interested', 'no_response',
     'closed_won', 'closed_lost', 'do_not_contact')),
  do_not_contact boolean not null default false,
  hold_revisit_on date,
  next_action text,
  next_action_on date,
  next_follow_up_on date,
  follow_up_review_required boolean not null default false,
  -- Publication / versioning
  current_version_id uuid,
  current_version_number integer not null default 0,
  first_published_at timestamptz,
  last_published_at timestamptz,
  has_unpublished_changes boolean not null default false,
  pending_material_change boolean not null default false,
  last_activity_at timestamptz not null default now(),
  lock_version integer not null default 1,
  is_sample boolean not null default false,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index on public.prospects (workspace_id, campaign_id);
create index on public.prospects (batch_id);
create index on public.prospects (workspace_id, approval_status);
create index on public.prospects (workspace_id, outreach_status);
create index on public.prospects (workspace_id, normalized_name);
create index on public.prospects (workspace_id, domain);
create index prospects_name_trgm on public.prospects using gin (normalized_name extensions.gin_trgm_ops);

-- G. Internal operations: kept in its own table so that no client path can ever select it.
create table public.prospect_internal (
  prospect_id uuid primary key references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  assigned_researcher_id uuid references public.profiles(id),
  research_completed_on date,
  qa_status text not null default 'not_reviewed'
    check (qa_status in ('not_reviewed', 'in_review', 'passed', 'needs_work')),
  internal_priority text check (internal_priority in ('urgent', 'high', 'normal', 'low')),
  internal_notes text,
  info_required text,
  updated_at timestamptz not null default now()
);

create table public.prospect_contacts (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  full_name text,
  job_title text,
  department text,
  email text,
  email_normalized text generated always as (nullif(lower(trim(email)), '')) stored,
  verification_status text not null default 'requires_verification' check (verification_status in
    ('verified_externally', 'unverified', 'role_based', 'email_unavailable', 'invalid', 'requires_verification')),
  profile_url text,
  phone text,
  source text,
  relevance text,
  is_primary boolean not null default false,
  last_verified_on date,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  check (coalesce(full_name, job_title) is not null)
);
create index on public.prospect_contacts (prospect_id);
create index on public.prospect_contacts (workspace_id, email_normalized);

create table public.prospect_evidence (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  publication text,
  url text,
  published_on date,
  accessed_on date,
  finding text,
  reliability text not null default 'not_assessed' check (reliability in
    ('primary_source', 'reputable_media', 'secondary', 'unverified', 'not_assessed')),
  note text,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index on public.prospect_evidence (prospect_id);

create table public.score_assessments (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  template_id uuid references public.scorecard_templates(id),
  template_version integer,
  total numeric(6,2),
  max_score numeric(6,2),
  threshold numeric(6,2),
  -- [{criterion_id, label, points, status: awarded|not_awarded|unverified, awarded, justification}]
  criteria jsonb not null default '[]'::jsonb,
  breakdown_established boolean not null default true,
  note text,
  is_current boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.score_assessments (prospect_id, is_current);

create table public.prospect_versions (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  batch_id uuid references public.batches(id),
  version_number integer not null,
  kind text not null check (kind in ('initial', 'revision', 'minor_correction')),
  material_change boolean not null default false,
  change_summary text,
  snapshot jsonb not null,
  published_by uuid references public.profiles(id),
  published_at timestamptz not null default now(),
  unique (prospect_id, version_number)
);
create index on public.prospect_versions (workspace_id);
alter table public.prospects
  add constraint prospects_current_version_fk foreign key (current_version_id) references public.prospect_versions(id);

create table public.approval_decisions (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_id uuid references public.prospect_versions(id),
  decision text not null check (decision in
    ('submitted', 'resubmitted', 'approved', 'rejected', 'changes_requested', 'on_hold', 'withdrawn',
     'not_required', 'override')),
  reason_code text check (reason_code in
    ('existing_customer', 'already_in_discussion', 'not_relevant', 'wrong_contact', 'wrong_geography',
     'wrong_organisation_type', 'competitor_relationship', 'insufficient_evidence', 'timing_unsuitable', 'other')),
  comment text,
  revisit_on date,
  previous_status text,
  new_status text,
  bulk_group uuid,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz not null default now()
);
create index on public.approval_decisions (prospect_id, decided_at desc);
create index on public.approval_decisions (workspace_id, decided_at desc);

-- ---------------------------------------------------------------------------------------------
-- Outreach records (all emails are sent outside this platform; these rows record that work)
-- ---------------------------------------------------------------------------------------------
create table public.outreach_drafts (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  recipient_name text,
  recipient_email text,
  sender_email text,
  subject text,
  body text not null,
  version integer not null default 1,
  status text not null default 'draft' check (status in
    ('draft', 'submitted', 'approved', 'changes_requested', 'superseded', 'used')),
  client_feedback text,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.outreach_drafts (prospect_id);

create table public.outreach_events (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  draft_id uuid references public.outreach_drafts(id),
  kind text not null check (kind in
    ('initial', 'follow_up', 'scheduled', 'status_update', 'delivery_failed', 'note')),
  follow_up_number integer check (follow_up_number is null or follow_up_number > 0),
  recipient_name text,
  recipient_email text,
  sender_email text,
  subject text,
  body text,
  occurred_at timestamptz not null,       -- when it actually happened (external)
  recorded_at timestamptz not null default now(), -- when it was entered here
  recorded_by uuid references public.profiles(id),
  next_action text,
  next_follow_up_on date,
  internal_notes text,
  is_exception boolean not null default false,
  exception_reason text,
  check (not is_exception or length(trim(coalesce(exception_reason, ''))) > 0),
  check (kind <> 'follow_up' or follow_up_number is not null)
);
create index on public.outreach_events (prospect_id, occurred_at);
create index on public.outreach_events (workspace_id, occurred_at);

create table public.responses (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  contact_name text,
  received_at timestamptz not null,
  subject text,
  content text not null,
  category text not null check (category in
    ('positive_interest', 'request_for_information', 'referral', 'not_currently_relevant',
     'negative', 'out_of_office', 'unsubscribe', 'other')),
  interpretation text,
  recommended_action text,
  follow_up_required boolean not null default false,
  assigned_to uuid references public.profiles(id),
  client_attention_required boolean not null default false,
  recorded_by uuid references public.profiles(id),
  recorded_at timestamptz not null default now()
);
create index on public.responses (prospect_id, received_at);
create index on public.responses (workspace_id, received_at);

create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid references public.prospect_contacts(id) on delete set null,
  contact_name text,
  description text not null,
  relevant_service text,
  qualification_notes text,
  stage text not null default 'identified' check (stage in
    ('identified', 'qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won', 'lost', 'on_hold')),
  qualified_at timestamptz,
  next_action text,
  owner_id uuid references public.profiles(id),
  estimated_value numeric(14,2),
  value_currency text,
  client_involvement_required boolean not null default false,
  last_activity_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index on public.opportunities (workspace_id);

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  title text not null,
  contact_name text,
  starts_at timestamptz not null,
  timezone text not null default 'UTC',
  location text,
  status text not null default 'proposed' check (status in
    ('proposed', 'awaiting_confirmation', 'confirmed', 'rescheduled', 'completed', 'cancelled', 'no_show')),
  confirmed_at timestamptz,
  completed_at timestamptz,
  participants text,
  objective text,
  prep_notes text,
  outcome text,
  next_action text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.meetings (workspace_id, starts_at);

-- ---------------------------------------------------------------------------------------------
-- Collaboration, exclusions, reports, notifications, audit
-- ---------------------------------------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  target_type text not null check (target_type in ('prospect', 'batch', 'campaign', 'report', 'meeting')),
  target_id uuid not null,
  parent_id uuid references public.comments(id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  visibility text not null default 'shared' check (visibility in ('shared', 'internal')),
  author_id uuid not null references public.profiles(id),
  author_is_staff boolean not null,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.comments (workspace_id, target_type, target_id);

create table public.exclusions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade,
  organisation text,
  normalized_org text generated always as (app.normalize_org(organisation)) stored,
  domain_or_email text,
  domain text generated always as (app.domain_of(domain_or_email)) stored,
  reason text not null check (reason in
    ('existing_client', 'existing_opportunity', 'competitor', 'previous_rejection', 'opt_out',
     'not_relevant', 'client_requested')),
  scope text not null default 'workspace' check (scope in ('workspace', 'campaign')),
  notes text,
  revisit_on date,
  added_by uuid references public.profiles(id),
  added_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references public.profiles(id),
  lift_reason text,
  check (coalesce(organisation, domain_or_email) is not null),
  check (scope <> 'campaign' or campaign_id is not null)
);
create index on public.exclusions (workspace_id, normalized_org);
create index on public.exclusions (workspace_id, domain);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  kind text not null default 'daily' check (kind in ('daily', 'weekly')),
  title text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  sections jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'published')),
  current_revision integer not null default 0,
  has_unpublished_changes boolean not null default true,
  lock_version integer not null default 1,
  is_sample boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (period_end > period_start)
);
create index on public.reports (workspace_id, period_end desc);

create table public.report_revisions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id),
  kind text not null,
  title text not null,
  revision integer not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  cutoff_at timestamptz not null,
  sections jsonb not null,
  metrics jsonb not null,  -- snapshot captured at publication; never recomputed
  revision_note text,
  published_by uuid references public.profiles(id),
  published_at timestamptz not null default now(),
  unique (report_id, revision)
);
create index on public.report_revisions (workspace_id, published_at desc);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  prospect_id uuid references public.prospects(id) on delete cascade,
  storage_path text not null unique,
  filename text not null,
  mime_type text,
  size_bytes integer,
  client_visible boolean not null default false,
  uploaded_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index on public.attachments (prospect_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  group_key text,
  count integer not null default 1,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, read_at, created_at desc);
create index on public.notifications (user_id, group_key);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  summary text not null,
  before_values jsonb,
  after_values jsonb,
  client_visible boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.audit_events (workspace_id, created_at desc);
create index on public.audit_events (entity_type, entity_id);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['profiles','client_organisations','workspaces','campaigns','batches','prospects',
                           'prospect_internal','outreach_drafts','opportunities','meetings','reports']
  loop
    execute format('create trigger touch_updated_at before update on public.%I
                    for each row execute function app.touch_updated_at()', t);
  end loop;
end $$;
