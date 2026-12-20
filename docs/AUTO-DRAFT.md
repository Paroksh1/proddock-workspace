# Automatic draft submission after prospect approval (opt-in per campaign)

Migration: `supabase/migrations/20261220000200_auto_draft_on_approval.sql`. Tests: `tests/auto-draft.test.ts`.

**Off by default.** Nothing changes for a campaign unless it has an enabled row in
`public.auto_draft_enrolments`. As of 20 Dec 2026 only the GoSportz campaign is enrolled.

## What it does

1. ProdDock stages a prepared first-touch email for an existing prospect in `public.staged_outreach_drafts`
   (staff-readable, invisible to clients). Staging is checked: same workspace and campaign as the prospect,
   contact (if given) belongs to that prospect. At most one live staged email per prospect.
2. When the client reviewer approves the prospect (`app.record_client_decision`), the trigger
   `auto_submit_on_approval` runs in the same transaction. For an enrolled campaign it calls
   `app.submit_staged_draft`, which re-checks the association, that the campaign uses email approval, that
   the recipient is a researched contact, the existing "prepare" outreach check and address suppressions,
   then writes the same records as `saveEmailDraft(intent: "submit")`: an `outreach_drafts` row with status
   `submitted`, outreach status `message_prepared`, a client-visible `message.submitted` audit event and the
   reviewers' "Email draft awaiting your approval" notification (including the reviewer who approved).
   The readiness checks are staff-only, so they run as the enrolment's `submit_as` staff account.
3. The client approves or requests changes on the email exactly as before (`app.decide_message_draft`).

It never approves an email, records outreach or sends anything. An automation failure never blocks or
undoes the client's prospect decision.

## Failures, retries, duplicates

- No staged email, wrong association, blocked recipient, campaign without email approval: the staged row
  becomes `failed` with `last_error` (or, with no staged row, a staff-only audit event); ProdDock staff get an
  `auto_draft_failed` notification linking to the prospect. The approval stands.
- Retry: correct the staged row and set `status = 'staged'` (it re-submits at once if the prospect is
  approved), or a staff member calls `select app.retry_staged_draft('<staged id>')`.
- Duplicates: a submitted staged row is final; withdraw-and-re-approve, repeated calls and concurrent
  approvals produce one draft; a prospect that already has a live draft is marked `skipped`.

## Enrol / disable a campaign

```sql
insert into auto_draft_enrolments (campaign_id, workspace_id, enabled, submit_as, note)
values ('<campaign id>', '<workspace id>', true, '<super admin or operations profile id>', '<why>');
update auto_draft_enrolments set enabled = false where campaign_id = '<campaign id>';  -- turn off
```

## Rollback

Disable (above) to stop it instantly. To remove it entirely, in one transaction:

```sql
drop trigger if exists auto_submit_on_approval on public.prospects;
drop trigger if exists auto_submit_on_staging on public.staged_outreach_drafts;
drop function if exists app.retry_staged_draft(uuid);
drop function if exists app.auto_submit_on_staging();
drop function if exists app.auto_submit_on_approval();
drop function if exists app.submit_staged_draft(uuid);
drop function if exists app.submit_staged_draft_as(uuid, public.auto_draft_enrolments);
drop function if exists app.auto_draft_notify(uuid, text, text, text, text, text, text);
drop table if exists public.staged_outreach_drafts;
drop table if exists public.auto_draft_enrolments;
drop function if exists app.guard_staged_draft();
drop function if exists app.guard_auto_draft_enrolment();
drop function if exists app.auto_draft_submitter_ok(uuid, uuid);
delete from supabase_migrations.schema_migrations where version = '20261220000200';
```

Drafts already submitted stay in `outreach_drafts`, as if ProdDock had submitted them by hand.
