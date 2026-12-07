-- Research import centre: import history and retry-safe imports.
-- Additive only: existing records are untouched.

-- A stable fingerprint of an imported prospect (organisation, website host and project), unique per
-- campaign. A retried or repeated import of the same record is recognised and skipped instead of
-- creating a second prospect. Prospects created by hand keep a null fingerprint.
alter table public.prospects add column if not exists import_fingerprint text;
create unique index if not exists prospects_campaign_import_fingerprint
  on public.prospects (campaign_id, import_fingerprint) where import_fingerprint is not null;

-- One row per import submission. Staff-only: clients never see import history.
create table if not exists public.import_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  batch_id uuid references public.batches(id) on delete set null,
  source_kind text not null check (source_kind in ('json', 'file', 'spreadsheet', 'document')),
  filename text,
  -- Sent by the browser with each submission so a double-click or retry of the same submission is
  -- answered with the first result rather than processed twice.
  submission_key text not null,
  total_rows integer not null default 0,
  imported_rows integer not null default 0,
  skipped_rows integer not null default 0,
  issues jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, submission_key)
);
create index if not exists import_runs_workspace_created on public.import_runs (workspace_id, created_at desc);

alter table public.import_runs enable row level security;
revoke all on public.import_runs from anon;
create policy import_runs_staff on public.import_runs for all to authenticated
  using (app.is_workspace_staff(workspace_id)) with check (app.is_workspace_staff(workspace_id));

-- Today's draft batch for a campaign, created when missing. If today's daily batch has already been
-- published, a draft supplement to it is used instead, so new research never lands in published work.
create or replace function app.todays_draft_batch(p_campaign uuid, p_date date)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  c record;
  daily record;
  v_id uuid;
  v_seq integer;
begin
  select id, workspace_id, name into c from campaigns where id = p_campaign;
  if c.id is null then raise exception 'NOT_FOUND: campaign'; end if;
  if not app.is_workspace_staff(c.workspace_id) then raise exception 'PERMISSION: not a member of this workspace'; end if;

  -- An open draft (daily or supplement) for that date is reused.
  select id into v_id from batches
   where campaign_id = p_campaign and research_date = p_date and status in ('draft', 'ready') and archived_at is null
   order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;

  select coalesce(max(sequence), 0) + 1 into v_seq from batches where campaign_id = p_campaign;
  select id, title into daily from batches
   where campaign_id = p_campaign and research_date = p_date and kind = 'daily' and archived_at is null
   order by created_at limit 1;

  if daily.id is null then
    insert into batches (workspace_id, campaign_id, title, sequence, kind, research_date, created_by)
    values (c.workspace_id, p_campaign, 'Research ' || to_char(p_date, 'FMDD Mon YYYY'), v_seq, 'daily', p_date, auth.uid())
    returning id into v_id;
  else
    insert into batches (workspace_id, campaign_id, title, sequence, kind, supplement_of, research_date, created_by)
    values (c.workspace_id, p_campaign, daily.title || ' (additional research)', v_seq, 'supplement', daily.id, p_date, auth.uid())
    returning id into v_id;
  end if;
  perform app.log_event(c.workspace_id, 'batch.created', 'batch', v_id, 'Draft batch created for imported research.', null, null, false);
  return v_id;
end $$;

revoke execute on function app.todays_draft_batch(uuid, date) from anon, public;
grant execute on function app.todays_draft_batch(uuid, date) to authenticated, service_role;
