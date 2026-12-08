# Independent technical review: findings and fixes

Reviewed revision: `a561aa36f3c6fe11daf0e0ce327d54f204134f85`. Fix migration:
`supabase/migrations/20261210000100_review_hardening.sql` (functions replaced, one trigger added; no
table altered, no data rewritten). Reproduction and regression tests: `tests/review.test.ts`.

Each test asserts the required behaviour. It was run against the reviewed revision first. A
failure there is what makes an item a **confirmed defect**. The same test passing after the change
is the regression evidence.

## 1. Qualification enforcement

| # | Finding | Classification | Reproduced on a561aa3 | Fix | After |
|---|---|---|---|---|---|
| 1a | Missing or unconfirmed contact roles pass | **Confirmed defect**, with a second, deeper defect: the importer re-normalised rows on the server and dropped `role_status`, so **no imported role confirmation was ever stored** | Fail: an `unconfirmed` role was publishable | `app.contact_readiness` requires `role_status = 'confirmed'` when the policy requires a relevant contact; `contactV2` in `format.ts` accepts the normalised shape | Pass |
| 1b | Recipient jurisdiction not checked against the campaign's list | **Confirmed defect** | Fail: a Canada assessment passed a US-only campaign | Membership check against `recipient_jurisdictions` (case-insensitive, common short forms folded) | Pass |
| 1c | Sender jurisdiction not checked | **Confirmed defect** | Fail: a mismatched or missing sender jurisdiction passed | Must equal the campaign's `sender_jurisdiction` when one is set | Pass |
| 1d | Outstanding conditions not enforced | **Not a defect / potential risk.** `conditional` and `requires_review` already block, and that part of the test passed. `conditions` on an `eligible` assessment are sending conditions (e.g. include an opt-out) and were not surfaced | Partial: blocking passed; conditions were not reported | Readiness returns `conditions`; Outreach Desk shows them; instructions define the field | Pass |
| 1e | An older assessment imported later overrides a newer adverse one | **Confirmed defect** (proved by re-running the test against the old function) | Fail: an older `eligible` assessment recorded later overrode a newer `ineligible` one | Latest by `assessed_on`, then `recorded_at`, in readiness, the client snapshot, the prospect page and the Outreach Desk | Pass |
| 1f | A "valid" status contradicted by other provider data passes | **Confirmed defect** | Fail: `catch_all: true`, a `mailbox_not_found` mailbox, a `disposable` risk indicator, or `valid` stored with provider result `accept_all` all passed | `app.verification_meaning()` (mirrors the TypeScript map); provider result, catch-all flag, mailbox and domain status, and risk indicators must not contradict "valid" | Pass |
| 1g | Verification freshness defaulted to none | **Confirmed configuration defect** | Fail: new campaigns had no freshness period | Standard policy default is 30 days (new campaigns). Existing campaigns are changed only by a versioned policy change | Pass |
| 1h | Threshold used the value stored at scoring time | **Confirmed defect** | Fail: raising the threshold from 6 to 7 left a 6/10 prospect publishable | Readiness uses the campaign's current scorecard threshold on the same scale; `score_assessments` keep their historical threshold (asserted) | Pass |

## 2. Actual recipient and email draft approval

Readiness and the outreach guard only checked that *some* approved or used draft existed for the
prospect.

| # | Scenario | Classification | Reproduced on a561aa3 | After |
|---|---|---|---|---|
| 2a | Approve draft A, record draft B as sent | **Confirmed defect** | Accepted | Refused |
| 2b | Approved for contact A, sent to contact B | **Confirmed defect** | Accepted | Refused |
| 2c | Subject or body edited after approval | **Confirmed defect** | The update succeeded, and a send with different content was accepted | Edits refused (`IMMUTABLE`); different content refused |
| 2d | Ordinary outreach without a recipient, bypassing the form | **Confirmed defect** (the form required one; the database did not) | Accepted | Refused |
| 2e | Approved draft sent as approved (control) | — | Accepted | Accepted; draft becomes `used` |
| 2f | A used draft reused for a different follow-up, or a follow-up with no draft | **Confirmed defect** | Accepted | Refused: one approved draft covers one message |
| 2g | A real mistake made outside the CRM is still recordable | Requirement | Not exercised, because 2b was never blocked | Recorded as an audited exception (`outreach.exception_recorded`) |
| 2h | Publishing a revision that no longer meets verification | **Confirmed defect** (`app.publish_revision` had no Gate A) | Published | Refused (`QUALIFICATION`) |
| 2i | Direct deletion of an approved draft | Added | Allowed | Refused. A cascade from deleting the prospect or workspace still works (test 4a) |

Authoritative layer: `app.guard_outreach_event` (BEFORE INSERT) calls the new
`app.draft_mismatch_reason`, which checks that the linked draft is approved and unused, belongs to the
prospect, and matches the approved recipient, subject and body. An empty subject or body on the
event is filled from the draft, so the record shows what was sent. `app.guard_draft_content`
freezes submitted, approved and used drafts. The application now marks a draft `used` only if it
was approved (or, in campaigns without email approval, a plain draft). Bulk recording links the
approved draft and skips refused rows instead of failing the whole batch. Exceptions keep working
and are audited.

## 3. Campaign configuration

The policy gains `permitted_countries` and `paused_countries`. They are enforced for unpublished
prospects at import (rows are kept out of the batch with the reason) and at publication; published
records are preserved (test 3b). Configuration changes go through `applyPolicyPatch`
(`src/lib/research/policy-patch.ts`). It writes a new settings version, a `campaign_revisions` row
with the full snapshot and change author, and a client-visible audit event, and it supports an
expected-version guard. `scripts/campaign-policy.ts` applies a reviewed change; it is a dry run
unless `--apply` is given (test 3a).

## 4. Found while fixing

- Leftover test workspaces showed that the new draft trigger blocked the cascade when a workspace
  was deleted. Fixed (`pg_trigger_depth() = 1` refuses only direct deletes) and covered by test 4a.
- The published example passes the real importer and Gate A (test 5a).

## 5. Remaining risks (not changed)

- The import preview (`readiness.ts`) mirrors the database rules for display. The database remains
  authoritative and re-checks at import, publication and outreach.
- Jurisdiction matching is by name with a few common short forms (US/USA, UK/GB, CA, IN). Other
  spellings must be entered consistently.
- The research example uses fixed dates. Under the 30-day default its verification is stale after
  7 January 2027, and it then imports as held back for reverification. That is correct behaviour.
