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

---

# Final production-readiness review

Reviewed revision: `170fdcd` (production at the time). Fix migration:
`supabase/migrations/20261211000100_final_review.sql` (functions and one trigger replaced; one
backfill of `recipient_email` on submitted or approved drafts that had none; no table altered).
Reproduction and regression tests: `tests/final.test.ts`. Same method as above: each test failed on
`170fdcd` unless marked *not a defect*.

## Confirmed defects and fixes

| Test | Defect on 170fdcd | Fix |
|---|---|---|
| A1 | Two simultaneous recordings could both use one approved draft. | The outreach trigger locks the draft (`for update`) and marks it `used` in the same transaction. |
| A2 | A draft with no recipient took the contact's *current* email, so changing the email after approval moved the approval to the new address. | The recipient is fixed when the draft is submitted; the mismatch check uses only the draft's own recipient. Existing submitted/approved drafts backfilled. |
| A3 | Whitespace normalisation collapsed line breaks, so an approved body could be re-laid out. | Body compared with `app.norm_message` (line structure kept, runs of spaces and trailing spaces ignored). |
| A4 | Staff could insert a draft as approved, approve a submitted draft, or re-arm a used draft directly in the database. | Draft trigger: a direct caller may create only `draft`/`submitted`, cannot set `approved`/`changes_requested`, may move `approved` only to `used`/`superseded`; `used` is final. Approval stays in `app.decide_message_draft`. |
| B1 | A confirmed role without source/date, an address with no discovery record, or a `valid` result with no evidence qualified. | `app.contact_readiness` requires role source and date, a discovery method plus a source, and verification evidence (reference, evidence or URL). Preview mirrors it. |
| B2 | A future-dated eligibility assessment became the "newest" and overrode the current one. | A future-dated assessment blocks readiness. |
| B3 | The importer accepted a future eligibility date. | Refused at validation. |
| B4 | Preview and database both accepted the cases above. | Both now refuse all seven; the eighth (complete) case passes in both. |
| K2 | The generic Claude instructions said the campaign had no policy or scorecard, contradicting the campaign context supplied with them. | Generic instructions defer to the context JSON; the campaign prompt carries the campaign's own policy. |
| — | Staff export ordered eligibility by import time, not assessment date. | Ordered by `assessed_on`, then import time, as readiness does. |

**Not defects** (tests kept as regression evidence): C1 attachments, downloads, exports and research
context of another workspace are refused (404); C2 internal notes, private evidence, QC and rejected
candidates never reach the client; D1/D2 concurrent and double-submitted imports create each record
once, with no partial rows.

## Found in the daily-workflow and browser test

Fictional campaign, 30 fully qualified JSON 2.0 records, local production build.

| Finding | Fix |
|---|---|
| With email approval on, every draft had to be written and submitted on its own prospect page (30 page visits, about 6 interactions each). | **Import messages → Submit matched as drafts for client approval** on the Outreach Desk (`submitEmailDrafts`, same checks as a single draft, each message in its own savepoint). Test A5. |
| Import preview warned "Email … is not verified" on 2.0 rows that carry valid verification records. | The legacy warning applies only when a row has no 2.0 verification records. |
| Client Overview listed the daily report under *Action required* as "Decisions requested" when it only recorded decisions already made. | Today's decisions are drafted under *What we worked on*; *Decisions needed* only lists what is waiting. `tests/import.test.ts` updated. |
| Reply form defaulted *From* to "Someone else" when the prospect has one contact. | Defaults to the only contact. |
| At 375 px, Today and the Outreach Desk scrolled sideways (campaign selector 117–182 px too wide); the client Outreach page overflowed by 161 px (activity log). | `select.field` capped at the container width; filter rows wrap; activity-log grid column can shrink. |

Measured workflow (administrator): export context 1, paste 1, validate 1, import 1, open batch 1,
publish 2; submit 30 drafts 4; record initial outreach for 30: 3; each reply 4–5; daily report 4.
About 27 interactions for 30 prospects plus two replies; no per-prospect form. Client: bulk approve
30 prospects in 5 interactions; email drafts are approved one at a time on each prospect page.

## Remaining limitations

- The client approves email drafts one by one (deliberate per-message consent; not changed).
- Wide tables (batch prospects, Review Centre, Outreach Desk) scroll horizontally inside their panel
  on tablet and mobile; nothing is cut off.
