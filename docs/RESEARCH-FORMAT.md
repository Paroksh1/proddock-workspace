# Research format: schema 2.0 (current)

ProdDock researches externally and imports once. The external research environment (a Claude
project) does the discovery, external email verification and outreach eligibility assessment, and
returns one JSON file. **Import Research** validates it, re-checks everything against the
campaign's Qualification & Outreach Policy, and saves the accepted records as drafts in today's batch.

The CRM never calls a verification provider, never stores provider keys, never runs an AI model and
never sends email. It checks that what was recorded elsewhere is complete, consistent, fresh and
attached to the right address.

> **No verified appropriate business email, no final accepted prospect.
> No documented outreach eligibility, no ordinary outreach readiness.
> No required client approval, no authorised outreach.**

Version 1 files (`"format": "proddock.research.v1"`) are still accepted unchanged; see the second half
of this document. Spreadsheets and documents are still accepted too, but they carry less (see
*Spreadsheets and documents* below).

Downloads (signed-in staff): `/api/research-kit/schema` (2.0 schema), `/api/research-kit/schema-v1`,
`/api/research-kit/example`, `/api/research-kit/instructions`. Per campaign:
**Campaigns → campaign → Export research context** (JSON, Markdown, or a ready prompt).

## The file

```text
{
  "schema_version": "2.0",
  "research_run":            { external_run_id, research_date, prepared_by, illustrative },
  "accepted_prospects":      [ prospect, … ],          // only records that passed the acceptance check
  "internal_quality_control": {
    "summary":               { counts reported by the run, shortfall_reason, technical_limitations },
    "excluded_candidates":   [ { organisation, category, explanation, … }, … ]
  }
}
```

Each accepted prospect has everything version 1 had (organisation, opportunity, outreach rationale,
contacts, sources, findings, score, priority, confidence, internal notes) plus:

| Field | What it holds |
|---|---|
| `qualification.matches_target_profile`, `qualification.reasoning` | Commercial fit, separate from the score. The reasoning is shown to the client. |
| `contacts[].email_type` | `named` or `role_based` |
| `contacts[].email_discovery` | How the address was found: method, source URL and type, date, `publication` (`published`, `inferred`, `other_approved`), excerpt, optional `privacy_footer_type` (a cross-check only; see below) |
| `contacts[].role_verification` | Whether the role is current: status, source, date |
| `contacts[].verifications[]` | External verification records for **this exact address**: provider, the provider's own result word for word, normalised status, when the provider checked it, reference, domain/mailbox status, catch-all, risk indicators, evidence |
| `contacts[].eligibility` | Documented outreach eligibility assessment for the same address: recipient and sender jurisdiction, framework, status, basis, explanation, source URLs, evidence, date, assessor, conditions, review date, unresolved concerns, human review flag, `client_visible` |
| `sources[].visibility` | `client` (default) or `internal` (e.g. legal uncertainty, failed discovery) |
| `sources[].related_to` | Links a source to the prospect, a contact (`contact`: 1 = first), a verification, an eligibility assessment or a scorecard criterion |
| `screening` | The run's own duplicate and exclusion checks (internal) |

### Verification statuses

Only **valid** counts, and only when the provider result is a recognised deliverable result
(`valid`, `deliverable`, `ok`, `safe`, or Apollo.io's `validated`). A record that says `valid` with a missing or unrecognised
provider result is stored as **unknown** with a warning. A record without a provider, provider result
or check date is incomplete and never counts. Nothing is inherited from another address at the same
company.

| Status | Meaning |
|---|---|
| `valid` | Valid / deliverable |
| `invalid` | Invalid / undeliverable |
| `catch_all` | Catch-all / accept-all (does not qualify) |
| `unknown`, `risky`, `disposable`, `spam_trap`, `abuse` | Do not qualify |
| `unverified` | Recorded, not verified |
| `verification_unavailable` | The provider could not check it |
| `requires_reverification` | Needs a new check |

#### Apollo.io

Apollo.io counts only for campaigns that list `Apollo.io` in **Approved verification providers**, and only
through an Apollo **Email Validation** check:

| Apollo result (`provider_result`) | Record `status` as | Counts? |
|---|---|---|
| `validated` | `valid` | Yes, when nothing else contradicts it and it is within the freshness limit |
| `not_validated` | `unknown`; `catch_all` (with `catch_all: true`) or `invalid` only when Apollo says so | No |
| Stored contact status `verified` | Not a verification: do not record it in `verifications` | No (never accepted as valid) |
| Stored `unverified`, `likely to engage`, `extrapolated`, `guessed` | `unverified` | No |
| Stored `unavailable` | `verification_unavailable` | No |
| `update required` | `requires_reverification` | No |

Record `provider` as `Apollo.io`, `verified_at` as the time the validation ran, Apollo's request id and the
address's record id (`request_id:record_id`) as `provider_reference`, and the validator Apollo names in `provider_details.validator`. An
address found through Apollo search or enrichment is `email_discovery.method` `provider_lookup`; it does not
meet an official-website or published-address requirement on its own.

### Eligibility statuses

| Status | Meaning |
|---|---|
| `eligible` | Eligible under a documented assessment (the only status that allows ordinary outreach) |
| `conditional` | Conditional: requirements outstanding |
| `requires_review` | A person must review it |
| `ineligible` | Not eligible |
| `suppressed` | Suppressed / do not contact |
| `not_assessed` | Not assessed |

An eligible assessment still blocks outreach if it has unresolved concerns, needs human review, is
missing jurisdiction, basis, explanation or date, has no evidence (when the policy requires it), or is
past its review date or the policy's maximum age. This records ProdDock's documented reasoning; it is
not a legal determination.

### Rejected-candidate categories

`below_threshold`, `no_evidence`, `no_decision_maker`, `no_usable_email`, `invalid_email`,
`catch_all_email`, `verification_unavailable`, `eligibility_unresolved`, `ineligible`,
`existing_client`, `duplicate`, `restricted_competitor`, `suppressed_contact`, `other`.
`existing_client`, `restricted_competitor` and `suppressed_contact` are permanent: a later import of
the same organisation is skipped, and `suppressed_contact` can never be re-imported. Candidates are
stored in a private log per campaign and are never shown to the client.

## What the importer does

1. **Validates** every row (the version 1 checks, plus: unsupported verification or eligibility
   status, invalid or future dates, verification or eligibility on a contact without an email,
   incomplete records, bad URLs, formula text). Errors must be fixed in the preview.
2. **Checks the workspace**: duplicates, exclusions, suppressions (contact or organisation level),
   earlier imports and the private rejected-candidate history. Suppressed rows cannot be ticked.
3. **Shows readiness** for each row against the campaign policy, with counts: records supplied,
   commercially qualified, documented deliverable contact, eligibility complete, duplicate
   candidates, excluded or suppressed, need correction, eligible for client review.
4. **Imports**: rows that pass go into today's draft batch. Under an adopted policy, rows that fail
   the acceptance check are still saved, but **kept privately for correction**, outside the batch.
   Verification and eligibility records are stored as history (append-only; re-importing the same
   file adds nothing).
5. **Stores the QC report**: the run's reported numbers next to ProdDock's own calculation, with
   inconsistencies flagged (for example "final accepted" not matching the records supplied, or the
   same run imported before). Excluded candidates go to the private log.

**Illustrative data.** A file with `research_run.illustrative: true` is refused unless the server has
`ALLOW_ILLUSTRATIVE_DATA=1` (development only). Illustrative records are labelled everywhere and count
towards readiness only on sample prospects.

## The acceptance check (Gate A) and outreach readiness (Gate B)

Readiness is derived on the server (`app.prospect_readiness`) from stored records; it is never typed in.

A prospect can be published to the client only when all of these hold for the campaign's policy:
it is not a draft and not marked "needs work"; it has an evidence-backed reason for selection; it
matches the target profile; it is scored at or above the threshold (scorecard threshold, or the
campaign's minimum qualification score); it is not excluded, suppressed or do-not-contact; and **one
relevant contact's address** has a complete, current, valid external verification **and** an eligible
documented assessment. Verification on one address and eligibility on another never combine.

In detail, for that address:

- **Contact.** The contact's current role is confirmed (`role_verification.status: "confirmed"`).
  Probable, unconfirmed, outdated or unrecorded roles do not qualify when the campaign requires a
  relevant contact (the standard policy does). A confirmed role also needs its source
  (`role_verification.source`) and the date it was checked (`checked_on`).
- **Discovery.** How the address was found is recorded (`email_discovery.method`) together with at
  least one of `source_url`, `source_type` or `excerpt`.
- **Verification.** The latest record (by the provider's check time) is complete and `valid`, its
  `provider_result` is a recognised deliverable result, and nothing else the provider reported
  contradicts it: `catch_all: true`, a `mailbox_status` or `domain_status` that means undeliverable,
  catch-all, unknown or risky, or a risk indicator such as `disposable` or `spam_trap` (role-account
  flags are allowed where role-based addresses are). It carries supporting evidence: a
  `provider_reference`, `evidence` or `evidence_url`. It is no older than the campaign's freshness
  period: **30 days** in the standard policy.
- **Eligibility.** The newest assessment **by assessment date** decides (an older assessment imported
  later never overrides a newer one). An assessment dated in the future is refused at import and, if
  present, blocks readiness; it never overrides the current one. It is `eligible`, complete, has evidence, has no unresolved
  concerns, is for a recipient jurisdiction the campaign lists (when it lists any) and records the
  campaign's sender jurisdiction (when one is set). `conditional` and `requires_review` block;
  `conditions` on an eligible assessment are sending conditions and are shown with readiness and on
  the Outreach Desk.
- **Threshold.** The campaign's **current** scorecard threshold applies (same scoring scale);
  earlier score assessments are kept as they were.
- **Geography.** When the campaign lists countries for new research, or pauses countries, an
  unpublished prospect from elsewhere (or with no country) is kept out of the batch at import and
  refused at publication. Records already published are unaffected.

Gate A also applies when a revised or corrected version of a published prospect is published.

Ordinary outreach additionally needs the client's approval (where required), the email draft
approval (where required), and that every condition is **still** true at the time: a stale
verification, a later hard bounce, a new suppression or a lapsed assessment blocks it again. An
outreach event that breaks a restriction can still be recorded, but only as an audited exception
with a reason.

Where the campaign requires email approval, each client-approved draft covers **one message to one
recipient**: the recorded send must link that approved draft, go to the recipient named in it, and
carry the approved subject and body (whitespace aside). A draft becomes `used` once sent; a
follow-up needs its own approved draft. A submitted or approved draft cannot be edited or deleted:
save a new version instead. Every initial email and follow-up must record the recipient address.
What actually happened outside the CRM is still recorded, as an audited exception.

## Official-website sources and the privacy footer type

Campaigns with **Official-website-published addresses only** (policy key `official_website_source_only`)
accept an address only when the research JSON shows it was published on the organisation's own website.
Everything the rule needs comes from the file, so nothing is entered by hand after an import:

| CRM field (prospect contact) | From the research JSON |
|---|---|
| Discovery method / source category | `email_discovery.method` (`published_source`) with `publication` (`published`) |
| Exact source page | `email_discovery.source_url`: must be on the domain of `organisation.website` or a subdomain |
| Source type | `email_discovery.source_type` (e.g. `official website`) |
| Original collection date | `email_discovery.discovered_on` (not in the future) |
| Source evidence | `email_discovery.excerpt` and `notes`; `sources[]` with `related_to: {"kind": "contact", "contact": n}` are linked to that contact |
| Verification provider, result, status, date | `verifications[]`: `provider`, `provider_result`, `status`, `verified_at` (and evidence) |
| Privacy footer type | **Derived, never copied from the file.** Type A is recorded when the method is `published_source`, the address is `published`, the source page is on the organisation's own website and the source is not a job posting |

`email_discovery.privacy_footer_type` is optional. When given, the import check compares it with the
derived value and warns if the evidence does not support `A`. Historical types `B` and `C` are never set
by an import: ProdDock records them on the Compliance page with the client's written approval. A
re-import re-derives type A from the new evidence and keeps a recorded `B` or `C`. An address that does
not qualify gets no footer type and stays blocked; nothing is approved automatically.

## Spreadsheets and documents

A spreadsheet row carries one verification and one eligibility assessment for its first contact at
most; documents are read best-effort. Verification history, several contacts' assessments, internal
sources, related-to links and the QC report need the JSON. When a research PDF comes with a JSON file,
import the JSON and attach the PDF to the batch (**Assurance & QC → Research documents**).

## The reusable research output instructions

On the Import page, **Copy instructions for Claude** (or the campaign's **Copy research prompt**) fills
in the client, campaign, scorecard, threshold and policy. The version below shows placeholders and a
sample policy; the schema and example at the end of it are the exact ones the importer uses.

````text
You are preparing researched B2B prospects for import into ProdDock Workspace for <client name> (campaign: <campaign name>).

Return ONLY one JSON object (no commentary, no Markdown fences) with "schema_version": "2.0", following the schema below.

Rules:
1. "accepted_prospects" holds only organisations that pass every acceptance condition below. Put every other organisation you evaluated in "internal_quality_control.excluded_candidates" with a category and a short explanation.
2. Only include facts found in your sources. Never invent, guess or construct names, email addresses, phone numbers, dates, figures, URLs, provider results or eligibility conclusions. Unknown means null.
3. Use only business contact details. Never collect personal email addresses or private contact information.
4. Contacts: name a person only if a source names them; otherwise set "name" to null and give "job_title" or the department. Record how each email was obtained in "email_discovery" and whether it is publicly published or provider-inferred. These are different things: do not call an inferred address published.
5. Verification: record each external verification you actually performed in "verifications" for that exact address, with the provider, the provider's own result word for word, the normalised status, the time the provider checked it, and its evidence (a provider reference, an evidence note or a link; a record without any of these does not count). Catch-all, unknown, risky and unavailable are NOT successful. A "valid" status is refused when anything else the provider reported contradicts it (catch-all domain, a mailbox or domain status that is not deliverable, or a risk indicator such as disposable or spam trap): record those fields exactly as reported. Never copy a verification from one address to another.
   - Apollo.io: only an Apollo Email Validation check is a verification. Record "provider": "Apollo.io" and the validation_status word for word as "provider_result" ("validated" or "not_validated"). Only "validated" may be recorded as "valid". Record "not_validated" as "unknown", or as "catch_all" (with "catch_all": true) or "invalid" only when Apollo says so; it never counts. "verified_at" is when the validation ran, as an ISO 8601 date-time where Apollo gives one; "provider_reference" is Apollo's request id and that address's record id, as "request_id:record_id"; put the validator Apollo names in "provider_details" as {"validator": "…"}. A bulk validation is still recorded once per address, each with its own record id.
   - Apollo.io search and enrichment results, including Apollo's stored email status ("verified", "unverified", "likely to engage", "unavailable"), are discovery data, not verification: never record them in "verifications" as valid. An address found through Apollo is "email_discovery" method "provider_lookup"; where the campaign requires official-website sources or published addresses, the address must still be found on the organisation's own website and recorded as "published_source" with that page.
6. Eligibility: record a documented outreach eligibility assessment for the same address: recipient and sender jurisdiction, framework, basis, explanation, sources and date. Use "conditional" or "requires_review" whenever anything is outstanding, and say what in "unresolved_concerns". Use "conditions" only for conditions that apply when sending (e.g. include an opt-out). A published business email or a valid verification does not by itself make outreach eligible.
7. Acceptance conditions for this campaign. A prospect is accepted only when: it matches the target profile ("qualification.matches_target_profile": true); its score meets the threshold (6); it has a specific, evidence-backed reason for selection; and at least one relevant contact's address has both a successful verification and an eligible assessment. Policy:
   - Successful external verification required: yes (only a valid / deliverable provider result counts).
   - Role-based business addresses: permitted when relevant and verified.
   - Publicly published address required: no. Provider-inferred addresses: permitted.
   - Verification freshness: at most 30 days old.
   - Any verification provider is accepted.
   - Documented outreach eligibility assessment required: yes, for the same address that was verified, with supporting evidence.
   - Relevant contact required: yes; the contact's current role must be confirmed (role_verification.status "confirmed" with a source and date).
   - Sender jurisdiction: India (the assessment must record the same sender jurisdiction). Target recipient jurisdictions: United Kingdom only.
8. Score each prospect against these criteria only:
   - "<criterion 1>" (+3)
   - "<criterion 2>" (+3)
   - "<criterion 3>" (+4)
   Put assessed criteria in "score.breakdown" using these exact names and the total in "score.total" with "score.max": 10. Each criterion is met in full or not at all. Do not invent criteria or change weights.
9. Sources: list every source with publication, URL and dates. Mark legal uncertainty, provider troubleshooting and failed discovery attempts "visibility": "internal".
10. Avoid every organisation, domain and address in the research context's exclusions, suppressions, existing research and rejected history unless it is a genuinely different opportunity (say so).
11. "internal_quality_control.summary": report the run's own counts; use null for anything you did not count. Do not estimate.
12. "internal_notes", "screening" and internal sources are private to ProdDock. Everything else may be shown to the client, so keep it professional and factual.
13. The client's services: <the client's services>

Schema:
{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"proddock.research.v2","title":"ProdDock research import (schema version 2.0)","type":"object","required":["schema_version","research_run","accepted_prospects"],"additionalProperties":false,"properties":{"schema_version":{"const":"2.0"},"research_run":{"type":"object","required":["external_run_id","research_date"],"additionalProperties":false,"properties":{"external_run_id":{"type":"string","minLength":1,"maxLength":200,"description":"Stable identifier of this research run. Re-importing the same run is recognised."},"research_date":{"type":"string","format":"date"},"prepared_by":{"type":["string","null"],"maxLength":200,"description":"e.g. ProdDock external research environment."},"illustrative":{"type":"boolean","description":"True only for development/example data. Illustrative files are refused outside development."}}},"accepted_prospects":{"type":"array","maxItems":500,"items":{"type":"object","required":["organisation"],"additionalProperties":false,"properties":{"ref":{"type":["string","null"],"maxLength":120,"description":"Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional."},"organisation":{"type":"object","required":["name"],"additionalProperties":false,"properties":{"name":{"type":"string","minLength":1,"maxLength":300,"description":"Legal or trading name of the organisation."},"website":{"type":["string","null"],"maxLength":500,"description":"Official website, e.g. https://example.com. Null if not found."},"industry":{"type":["string","null"],"maxLength":200,"description":"e.g. Real estate development."},"category":{"type":["string","null"],"maxLength":200,"description":"Organisation category, e.g. Private members' club."},"country":{"type":["string","null"],"maxLength":120,"description":"Country."},"region":{"type":["string","null"],"maxLength":120,"description":"State or region."},"city":{"type":["string","null"],"maxLength":120,"description":"City."},"address":{"type":["string","null"],"maxLength":500,"description":"Address or more precise location, e.g. Sector 88A, Gurugram."},"description":{"type":["string","null"],"maxLength":8000,"description":"One or two sentences about the organisation."},"parent_company":{"type":["string","null"],"maxLength":300,"description":"Parent or group company, if any."}}},"opportunity":{"type":"object","additionalProperties":false,"properties":{"project_name":{"type":["string","null"],"maxLength":300,"description":"Specific project, development or facility, e.g. Club Elixir."},"details":{"type":["string","null"],"maxLength":8000,"description":"What the project or opportunity is, from the sources."},"why_selected":{"type":["string","null"],"maxLength":8000,"description":"Why this organisation fits the client's services."},"why_now":{"type":["string","null"],"maxLength":8000,"description":"Why the timing is relevant now."},"relevant_service":{"type":["string","null"],"maxLength":1000,"description":"Which of the client's services is relevant."},"business_requirement":{"type":["string","null"],"maxLength":8000,"description":"The likely requirement or need."},"project_stage":{"type":["string","null"],"maxLength":500,"description":"e.g. Proposed, under construction, operating."},"timeframe":{"type":["string","null"],"maxLength":500,"description":"e.g. Completion planned for 2032."},"commercial_opportunity":{"type":["string","null"],"maxLength":8000,"description":"Size or nature of the commercial opportunity, if known."},"risks":{"type":["string","null"],"maxLength":8000,"description":"Risks and uncertainties."},"competitor_relationship":{"type":["string","null"],"maxLength":8000,"description":"Any known competitor or existing supplier relationship."},"needs_verification":{"type":["string","null"],"maxLength":8000,"description":"What must be confirmed before outreach."}}},"outreach":{"type":"object","additionalProperties":false,"properties":{"suggested_approach":{"type":["string","null"],"maxLength":8000,"description":"Recommended opening approach for the first email."},"positioning":{"type":["string","null"],"maxLength":8000,"description":"How to position the client."},"personalisation_angle":{"type":["string","null"],"maxLength":8000,"description":"Specific detail to personalise the message."},"value_proposition":{"type":["string","null"],"maxLength":8000,"description":"The value to this prospect."},"suggested_next_action":{"type":["string","null"],"maxLength":1000,"description":"The next step to propose."},"objections":{"type":["string","null"],"maxLength":8000,"description":"Likely objections."}}},"contacts":{"type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"properties":{"name":{"type":["string","null"],"maxLength":200,"description":"Person's full name. Null if only a role is known."},"job_title":{"type":["string","null"],"maxLength":200,"description":"Job title or role. Required when name is null."},"department":{"type":["string","null"],"maxLength":200,"description":"Department or team."},"email":{"type":["string","null"],"format":"email","maxLength":254,"description":"Business email only. Never a personal address. Never constructed without recording how it was obtained."},"verification":{"type":["string","null"],"enum":["verified_externally","unverified","role_based","email_unavailable","requires_verification",null],"description":"Version 1 field. Ignored for verification in 2.0: use verifications instead."},"profile_url":{"type":["string","null"],"maxLength":500,"description":"Public profile link, if found."},"phone":{"type":["string","null"],"maxLength":60,"description":"Business phone, if published."},"source":{"type":["string","null"],"maxLength":500,"description":"Where the contact was found."},"notes":{"type":["string","null"],"maxLength":2000,"description":"Why this contact is relevant, or who else to approach."},"primary":{"type":"boolean","description":"True for the main contact (at most one)."},"role_type":{"type":["string","null"],"enum":["primary","alternative",null],"description":"Primary or alternative contact. Same as primary: true."},"decision_relevance":{"type":["string","null"],"maxLength":2000,"description":"Why this contact is the right person (decision-making relevance)."},"role_verification":{"type":["object","null"],"additionalProperties":false,"properties":{"status":{"type":["string","null"],"enum":["confirmed","probable","unconfirmed","outdated",null]},"source":{"type":["string","null"],"maxLength":500,"description":"Where the current role was checked. Required with status \"confirmed\"."},"checked_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD the role was checked. Required with status \"confirmed\"."}}},"email_type":{"type":["string","null"],"enum":["named","role_based",null],"description":"named = an individual's business address; role_based = e.g. projects@."},"email_discovery":{"type":["object","null"],"additionalProperties":false,"properties":{"method":{"type":["string","null"],"enum":["published_source","provider_lookup","provider_pattern","client_supplied","direct_correspondence","other",null],"description":"Required for the contact to qualify, together with at least one of source_url, source_type or excerpt."},"source_url":{"type":["string","null"],"maxLength":1000,"description":"Where the address was found: the exact page. For official-website sourcing, a page on the organisation's own website (same domain as organisation.website, or a subdomain)."},"source_type":{"type":["string","null"],"maxLength":120,"description":"e.g. company website, press release, provider database."},"discovered_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD the address was first collected (the original collection date). Never in the future."},"publication":{"type":["string","null"],"enum":["published","inferred","other_approved",null],"description":"published = publicly listed in the source; inferred = produced by a provider pattern; other_approved = another approved method."},"excerpt":{"type":["string","null"],"maxLength":1000,"description":"The relevant source excerpt or evidence reference."},"notes":{"type":["string","null"],"maxLength":1000,"description":"Source restrictions or other notes."},"privacy_footer_type":{"type":["string","null"],"enum":["A","B","C",null],"description":"Optional cross-check. The CRM derives the privacy footer type from this record and never stores the value given here: A is recorded when method is published_source, publication is published and source_url is on the organisation's own website (not a job posting). B and C are historical types recorded only by ProdDock with the client's written approval; new research uses A."}}},"verifications":{"type":"array","maxItems":10,"items":{"type":"object","required":["provider","provider_result","status","verified_at"],"additionalProperties":false,"properties":{"provider":{"type":["string","null"],"maxLength":120,"description":"The external verification provider, e.g. ZeroBounce, Hunter or Apollo.io, written the same way as in the campaign's approved providers. Required for the record to count."},"provider_result":{"type":["string","null"],"maxLength":200,"description":"The provider's result exactly as it reported it, e.g. \"valid\", \"deliverable\", \"catch-all\", or Apollo.io Email Validation's \"validated\" / \"not_validated\". Required."},"status":{"type":"string","enum":["valid","invalid","catch_all","unknown","risky","disposable","spam_trap","abuse","unverified","verification_unavailable","requires_reverification"],"description":"Normalised status. Only \"valid\" counts as a successful verification, and only when provider_result is a recognised deliverable result."},"verified_at":{"type":["string","null"],"description":"When the provider performed the check: ISO 8601 date-time (preferred) or YYYY-MM-DD. Never the import date."},"provider_reference":{"type":["string","null"],"maxLength":200,"description":"Provider request or evidence identifier. At least one of provider_reference, evidence or evidence_url is required for the record to count."},"domain_status":{"type":["string","null"],"maxLength":120,"description":"Domain status reported by the provider, if any."},"mailbox_status":{"type":["string","null"],"maxLength":120,"description":"Mailbox status reported by the provider, if any."},"catch_all":{"type":["boolean","null"],"description":"True if the provider reported the domain as catch-all / accept-all."},"risk_indicators":{"type":"array","maxItems":10,"items":{"type":"string","maxLength":120},"description":"e.g. role_account, recent_domain."},"evidence":{"type":["string","null"],"maxLength":2000,"description":"Short note of the verification evidence (no API keys, no full payloads)."},"evidence_url":{"type":["string","null"],"maxLength":1000,"description":"Link to a stored verification report, if any."},"provider_details":{"type":["object","null"],"description":"Optional small key/value detail from the provider (e.g. sub_status). Keys that look like credentials are dropped."}}},"description":"External verification records for this exact address, oldest to newest. Do not copy a verification from another address."},"eligibility":{"anyOf":[{"type":"object","required":["status"],"additionalProperties":false,"properties":{"recipient_jurisdiction":{"type":["string","null"],"maxLength":120,"description":"Recipient country or jurisdiction, e.g. United Kingdom."},"sender_jurisdiction":{"type":["string","null"],"maxLength":120,"description":"Sender's jurisdiction, e.g. India."},"framework":{"type":["string","null"],"maxLength":300,"description":"Regulatory framework identified, e.g. UK PECR and UK GDPR, CASL, CAN-SPAM."},"status":{"type":"string","enum":["not_assessed","eligible","conditional","requires_review","ineligible","suppressed"],"description":"eligible = eligible under a documented assessment. Use conditional or requires_review when anything is outstanding."},"basis":{"type":["string","null"],"maxLength":500,"description":"The consent or other basis relied on, in the framework's own terms."},"explanation":{"type":["string","null"],"maxLength":8000,"description":"Why the outreach was assessed as eligible or ineligible."},"source_urls":{"type":"array","maxItems":10,"items":{"type":"string","maxLength":1000},"description":"Supporting sources, e.g. the page where the business email is published."},"evidence":{"type":["string","null"],"maxLength":8000,"description":"Relevant excerpts or references."},"assessed_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD the assessment was made. Never a future date."},"assessed_by":{"type":["string","null"],"maxLength":200,"description":"Who or what made the assessment, e.g. \"External research run\"."},"conditions":{"type":["string","null"],"maxLength":2000,"description":"Conditions or restrictions that apply."},"review_by":{"type":["string","null"],"format":"date","description":"Review or expiry date, if any."},"unresolved_concerns":{"type":["string","null"],"maxLength":2000,"description":"Anything not resolved. Any value here blocks outreach readiness."},"human_review_required":{"type":"boolean","description":"True if a person must review this before outreach."},"client_visible":{"type":"boolean","description":"True if the explanation may be shown to the client. The status and date are always summarised."}}},{"type":"null"}],"description":"Documented outreach eligibility assessment for this exact address."}}}},"sources":{"type":"array","maxItems":40,"items":{"type":"object","additionalProperties":false,"properties":{"title":{"type":["string","null"],"maxLength":400,"description":"Article or page title."},"publication":{"type":["string","null"],"maxLength":300,"description":"Publisher, e.g. The Realty Today."},"url":{"type":["string","null"],"maxLength":1000,"description":"Link to the source."},"published_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"accessed_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"finding":{"type":["string","null"],"maxLength":8000,"description":"What this source establishes."},"reliability":{"type":["string","null"],"enum":["primary_source","reputable_media","secondary","unverified","not_assessed",null]},"visibility":{"type":["string","null"],"enum":["client","internal",null],"description":"internal = ProdDock only (e.g. legal uncertainty, failed discovery). Default client."},"related_to":{"type":["object","null"],"additionalProperties":false,"properties":{"kind":{"enum":["prospect","contact","verification","eligibility","criterion"]},"contact":{"type":["integer","null"],"minimum":1,"description":"Contact number in this record (1 = first)."},"criterion":{"type":["string","null"],"maxLength":300,"description":"Scorecard criterion name."}}}}}},"findings":{"type":"array","maxItems":40,"items":{"type":"object","required":["statement","basis"],"additionalProperties":false,"properties":{"statement":{"type":"string","maxLength":2000},"basis":{"enum":["confirmed","reported","hypothesis"],"description":"confirmed = stated by the organisation; reported = from media; hypothesis = your inference."},"source":{"type":["string","null"],"maxLength":300,"description":"Source title for this finding."}}}},"score":{"type":["object","null"],"additionalProperties":false,"properties":{"total":{"type":["number","null"],"description":"Overall fit score."},"max":{"type":["number","null"],"description":"Maximum possible score."},"breakdown":{"type":"array","description":"Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.","items":{"type":"object","required":["criterion","status"],"additionalProperties":false,"properties":{"criterion":{"type":"string","maxLength":300},"points":{"type":["number","null"]},"status":{"enum":["awarded","not_awarded","unverified"]},"justification":{"type":["string","null"],"maxLength":1000,"description":"Why."}}}},"note":{"type":["string","null"],"maxLength":1000,"description":"Anything about how the score was reached."}}},"priority":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Outreach priority."},"confidence":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Research confidence: how sure you are of the facts."},"internal_notes":{"type":["string","null"],"maxLength":8000,"description":"Notes for ProdDock only. Never shown to the client."},"qualification":{"type":["object","null"],"additionalProperties":false,"properties":{"matches_target_profile":{"type":["boolean","null"],"description":"Whether the organisation matches the campaign's target customer profile."},"reasoning":{"type":["string","null"],"maxLength":8000,"description":"Brief qualification reasoning (shown to the client)."}}},"screening":{"type":["object","null"],"additionalProperties":{"type":["string","null"]},"description":"The research run's own duplicate and exclusion screening, e.g. {\"duplicate_check\": \"No match\", \"exclusion_check\": \"Not an existing client\"}. Internal."}}},"description":"Only prospects that passed the external acceptance check."},"internal_quality_control":{"type":"object","additionalProperties":false,"description":"Private to ProdDock. Never shown to the client.","properties":{"summary":{"type":"object","additionalProperties":false,"description":"As reported by the research run. Use null for anything not counted; do not estimate.","properties":{"organisations_researched":{"type":["integer","null"],"minimum":0,"description":"Organisations researched"},"relevant_organisations":{"type":["integer","null"],"minimum":0,"description":"Relevant organisations identified"},"emails_discovered":{"type":["integer","null"],"minimum":0,"description":"Emails discovered"},"emails_verified":{"type":["integer","null"],"minimum":0,"description":"Emails successfully verified"},"invalid_emails":{"type":["integer","null"],"minimum":0,"description":"Invalid emails"},"catch_all_emails":{"type":["integer","null"],"minimum":0,"description":"Catch-all emails"},"unknown_or_risky_emails":{"type":["integer","null"],"minimum":0,"description":"Unknown or risky emails"},"organisations_excluded":{"type":["integer","null"],"minimum":0,"description":"Organisations excluded"},"duplicates_removed":{"type":["integer","null"],"minimum":0,"description":"Duplicates removed"},"replacements_researched":{"type":["integer","null"],"minimum":0,"description":"Replacement prospects researched"},"final_accepted":{"type":["integer","null"],"minimum":0,"description":"Final accepted prospects"},"verification_credits_used":{"type":["integer","null"],"minimum":0,"description":"Verification credits consumed"},"unresolved_eligibility_issues":{"type":["integer","null"],"minimum":0,"description":"Unresolved eligibility issues"},"technical_limitations":{"type":["string","null"],"maxLength":3000,"description":"Technical limitations encountered."},"shortfall_reason":{"type":["string","null"],"maxLength":3000,"description":"Reason for any research shortfall."},"notes":{"type":["string","null"],"maxLength":3000,"description":"Other notes."}}},"excluded_candidates":{"type":"array","maxItems":1000,"items":{"type":"object","required":["organisation","category"],"additionalProperties":false,"properties":{"organisation":{"type":"string","minLength":1,"maxLength":300},"website":{"type":["string","null"],"maxLength":500,"description":"Website or domain."},"project_name":{"type":["string","null"],"maxLength":300,"description":"Relevant project or opportunity."},"category":{"type":"string","enum":["below_threshold","no_evidence","no_decision_maker","no_usable_email","invalid_email","catch_all_email","verification_unavailable","eligibility_unresolved","ineligible","existing_client","duplicate","restricted_competitor","suppressed_contact","other"]},"explanation":{"type":["string","null"],"maxLength":2000,"description":"Why it was rejected."},"score":{"type":["number","null"]},"score_max":{"type":["number","null"]},"verification_outcome":{"type":["string","null"],"maxLength":200,"description":"e.g. catch-all, invalid."},"eligibility_outcome":{"type":["string","null"],"maxLength":200,"description":"e.g. unresolved."},"source":{"type":["string","null"],"maxLength":1000,"description":"Source or evidence reference."},"future_research_appropriate":{"type":["boolean","null"],"description":"False for permanent reasons (existing client, competitor, suppression)."},"revisit_on":{"type":["string","null"],"format":"date","description":"Optional revisit date. Never makes a suppression eligible."},"research_date":{"type":["string","null"],"format":"date","description":"Defaults to the run's research date."}}}}}}}}

Example of the expected shape (illustrative values only; the example is marked "illustrative": true and must not be reused):
{
  "schema_version": "2.0",
  "research_run": {
    "external_run_id": "example-run-2026-12-08",
    "research_date": "2026-12-08",
    "prepared_by": "External research environment (example)",
    "illustrative": true
  },
  "accepted_prospects": [
    {
      "ref": "EX-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "United Kingdom",
        "region": "Greater London",
        "city": "London",
        "address": null,
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "Pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already sit with a main contractor.",
        "competitor_relationship": null,
        "needs_verification": null
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "qualification": {
        "matches_target_profile": true,
        "reasoning": "Residential developer with a named racket-sports amenity in the client's target region."
      },
      "contacts": [
        {
          "name": null,
          "job_title": "Projects team",
          "department": "Projects",
          "email": "projects@example.com",
          "verification": null,
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": true,
          "role_type": "primary",
          "decision_relevance": "Published contact for development projects.",
          "role_verification": {
            "status": "confirmed",
            "source": "https://example.com/contact",
            "checked_on": "2026-12-08"
          },
          "email_type": "role_based",
          "email_discovery": {
            "method": "published_source",
            "source_url": "https://example.com/contact",
            "source_type": "official website",
            "discovered_on": "2026-12-08",
            "publication": "published",
            "excerpt": "Projects enquiries: projects@example.com (mailto link on the contact page)",
            "notes": null,
            "privacy_footer_type": "A"
          },
          "verifications": [
            {
              "provider": "ExampleVerify (illustrative)",
              "provider_result": "deliverable",
              "status": "valid",
              "verified_at": "2026-12-08T09:30:00Z",
              "provider_reference": "ILLUSTRATIVE-0001",
              "domain_status": "valid",
              "mailbox_status": "exists",
              "catch_all": false,
              "risk_indicators": [],
              "evidence": "Illustrative record for projects@example.com. Not a real verification.",
              "evidence_url": null,
              "provider_details": null
            }
          ],
          "eligibility": {
            "recipient_jurisdiction": "United Kingdom",
            "sender_jurisdiction": "India",
            "framework": "UK PECR and UK GDPR (corporate subscriber)",
            "status": "eligible",
            "basis": "Legitimate interests; corporate subscriber address published for business enquiries",
            "explanation": "Role-based corporate address published for project enquiries; the message relates to the team's function.",
            "source_urls": [
              "https://example.com/contact"
            ],
            "evidence": "Contact page lists the address for project enquiries.",
            "assessed_on": "2026-12-08",
            "assessed_by": "External research run",
            "conditions": "Include an opt-out in every message.",
            "review_by": null,
            "unresolved_concerns": null,
            "human_review_required": false,
            "client_visible": true
          }
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts planned.",
          "reliability": "reputable_media",
          "visibility": "client",
          "related_to": null
        },
        {
          "title": "Example Developers contact page",
          "publication": "Example Developers",
          "url": "https://example.com/contact",
          "published_on": null,
          "accessed_on": "2026-12-08",
          "finding": "Publishes projects@ for project enquiries.",
          "reliability": "primary_source",
          "visibility": "client",
          "related_to": {
            "kind": "contact",
            "contact": 1,
            "criterion": null
          }
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 8,
        "max": 10,
        "breakdown": [],
        "note": "Overall score on the campaign scorecard."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null,
      "screening": {
        "duplicate_check": "No match in the supplied research context.",
        "exclusion_check": "Not an existing client or competitor."
      }
    }
  ],
  "internal_quality_control": {
    "summary": {
      "organisations_researched": 3,
      "relevant_organisations": 2,
      "emails_discovered": 2,
      "emails_verified": 1,
      "invalid_emails": 0,
      "catch_all_emails": 1,
      "unknown_or_risky_emails": 0,
      "organisations_excluded": 2,
      "duplicates_removed": 0,
      "replacements_researched": 1,
      "final_accepted": 1,
      "verification_credits_used": 2,
      "unresolved_eligibility_issues": 0,
      "technical_limitations": null,
      "shortfall_reason": "Illustrative run.",
      "notes": null
    },
    "excluded_candidates": [
      {
        "organisation": "Example Catch-All Homes",
        "website": "https://example.org",
        "project_name": null,
        "category": "catch_all_email",
        "explanation": "Only address found is on a catch-all domain.",
        "score": 7,
        "score_max": 10,
        "verification_outcome": "catch-all",
        "eligibility_outcome": null,
        "source": null,
        "future_research_appropriate": true,
        "revisit_on": null,
        "research_date": null
      },
      {
        "organisation": "Example Small Builders",
        "website": "https://example.net",
        "project_name": null,
        "category": "below_threshold",
        "explanation": "No racket-sports amenity identified.",
        "score": 3,
        "score_max": 10,
        "verification_outcome": null,
        "eligibility_outcome": null,
        "source": null,
        "future_research_appropriate": false,
        "revisit_on": null,
        "research_date": null
      }
    ]
  }
}
````

## Complete example (illustrative)

````json
{
  "schema_version": "2.0",
  "research_run": {
    "external_run_id": "example-run-2026-12-08",
    "research_date": "2026-12-08",
    "prepared_by": "External research environment (example)",
    "illustrative": true
  },
  "accepted_prospects": [
    {
      "ref": "EX-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "United Kingdom",
        "region": "Greater London",
        "city": "London",
        "address": null,
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "Pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already sit with a main contractor.",
        "competitor_relationship": null,
        "needs_verification": null
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "qualification": {
        "matches_target_profile": true,
        "reasoning": "Residential developer with a named racket-sports amenity in the client's target region."
      },
      "contacts": [
        {
          "name": null,
          "job_title": "Projects team",
          "department": "Projects",
          "email": "projects@example.com",
          "verification": null,
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": true,
          "role_type": "primary",
          "decision_relevance": "Published contact for development projects.",
          "role_verification": {
            "status": "confirmed",
            "source": "https://example.com/contact",
            "checked_on": "2026-12-08"
          },
          "email_type": "role_based",
          "email_discovery": {
            "method": "published_source",
            "source_url": "https://example.com/contact",
            "source_type": "official website",
            "discovered_on": "2026-12-08",
            "publication": "published",
            "excerpt": "Projects enquiries: projects@example.com (mailto link on the contact page)",
            "notes": null,
            "privacy_footer_type": "A"
          },
          "verifications": [
            {
              "provider": "ExampleVerify (illustrative)",
              "provider_result": "deliverable",
              "status": "valid",
              "verified_at": "2026-12-08T09:30:00Z",
              "provider_reference": "ILLUSTRATIVE-0001",
              "domain_status": "valid",
              "mailbox_status": "exists",
              "catch_all": false,
              "risk_indicators": [],
              "evidence": "Illustrative record for projects@example.com. Not a real verification.",
              "evidence_url": null,
              "provider_details": null
            }
          ],
          "eligibility": {
            "recipient_jurisdiction": "United Kingdom",
            "sender_jurisdiction": "India",
            "framework": "UK PECR and UK GDPR (corporate subscriber)",
            "status": "eligible",
            "basis": "Legitimate interests; corporate subscriber address published for business enquiries",
            "explanation": "Role-based corporate address published for project enquiries; the message relates to the team's function.",
            "source_urls": [
              "https://example.com/contact"
            ],
            "evidence": "Contact page lists the address for project enquiries.",
            "assessed_on": "2026-12-08",
            "assessed_by": "External research run",
            "conditions": "Include an opt-out in every message.",
            "review_by": null,
            "unresolved_concerns": null,
            "human_review_required": false,
            "client_visible": true
          }
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts planned.",
          "reliability": "reputable_media",
          "visibility": "client",
          "related_to": null
        },
        {
          "title": "Example Developers contact page",
          "publication": "Example Developers",
          "url": "https://example.com/contact",
          "published_on": null,
          "accessed_on": "2026-12-08",
          "finding": "Publishes projects@ for project enquiries.",
          "reliability": "primary_source",
          "visibility": "client",
          "related_to": {
            "kind": "contact",
            "contact": 1,
            "criterion": null
          }
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 8,
        "max": 10,
        "breakdown": [],
        "note": "Overall score on the campaign scorecard."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null,
      "screening": {
        "duplicate_check": "No match in the supplied research context.",
        "exclusion_check": "Not an existing client or competitor."
      }
    }
  ],
  "internal_quality_control": {
    "summary": {
      "organisations_researched": 3,
      "relevant_organisations": 2,
      "emails_discovered": 2,
      "emails_verified": 1,
      "invalid_emails": 0,
      "catch_all_emails": 1,
      "unknown_or_risky_emails": 0,
      "organisations_excluded": 2,
      "duplicates_removed": 0,
      "replacements_researched": 1,
      "final_accepted": 1,
      "verification_credits_used": 2,
      "unresolved_eligibility_issues": 0,
      "technical_limitations": null,
      "shortfall_reason": "Illustrative run.",
      "notes": null
    },
    "excluded_candidates": [
      {
        "organisation": "Example Catch-All Homes",
        "website": "https://example.org",
        "project_name": null,
        "category": "catch_all_email",
        "explanation": "Only address found is on a catch-all domain.",
        "score": 7,
        "score_max": 10,
        "verification_outcome": "catch-all",
        "eligibility_outcome": null,
        "source": null,
        "future_research_appropriate": true,
        "revisit_on": null,
        "research_date": null
      },
      {
        "organisation": "Example Small Builders",
        "website": "https://example.net",
        "project_name": null,
        "category": "below_threshold",
        "explanation": "No racket-sports amenity identified.",
        "score": 3,
        "score_max": 10,
        "verification_outcome": null,
        "eligibility_outcome": null,
        "source": null,
        "future_research_appropriate": false,
        "revisit_on": null,
        "research_date": null
      }
    ]
  }
}
````

## Campaign research context export

**Campaigns → campaign → Export research context** gives the external project everything the research
task needs and nothing else: no credentials, no internal notes, no contact details except suppressed
addresses that must not be contacted. Tick *Include research history* to add organisations already
researched and earlier rejections (so they are not researched again). The export is logged.

- `?format=json` — the structure below
- `?format=md` — the same content as Markdown
- `?format=prompt` — the Markdown followed by the output instructions, ready to paste

````json
{
  "context_version": "1.0",
  "generated_at": "2026-12-08T09:00:00.000Z",
  "import_schema_version": "2.0",
  "client": "Example Client Ltd",
  "campaign": {
    "name": "UK padel courts — residential developers",
    "objective": "Meetings with developers planning racket-sports amenities.",
    "status": "active",
    "settings_version": 4
  },
  "offering": "Design and construction of padel and tennis courts.",
  "targeting": {
    "industries": [
      "Residential development"
    ],
    "organisation_types": [
      "Developer"
    ],
    "geography": [
      "United Kingdom"
    ],
    "priority_cities": [
      "London",
      "Manchester"
    ],
    "decision_maker_roles": [
      "Head of Projects",
      "Development Director"
    ],
    "ideal_characteristics": "Schemes with a clubhouse or sports amenity at pre-construction stage.",
    "exclusion_criteria": "Local authorities."
  },
  "scoring": {
    "scorecard": "Fit",
    "version": 2,
    "max_score": 10,
    "threshold": 6,
    "criteria": [
      {
        "criterion": "Racket-sports amenity named",
        "points": 4,
        "description": null
      },
      {
        "criterion": "Pre-construction stage",
        "points": 3,
        "description": null
      },
      {
        "criterion": "Target region",
        "points": 3,
        "description": null
      }
    ]
  },
  "qualification_policy": {
    "require_selection_evidence": true,
    "require_relevant_contact": true,
    "require_verification": true,
    "accepted_statuses": [
      "valid"
    ],
    "allow_role_based": true,
    "require_published_email": false,
    "allow_inferred_email": true,
    "verification_max_age_days": 30,
    "approved_providers": [],
    "sender_jurisdiction": "India",
    "recipient_jurisdictions": [
      "United Kingdom"
    ],
    "campaign_restrictions": null,
    "require_eligibility": true,
    "require_eligibility_evidence": true,
    "eligibility_max_age_days": null,
    "permitted_countries": [],
    "paused_countries": [],
    "adopted": true
  },
  "verification_recording_notes": [
    "Apollo.io: only an Apollo Email Validation check is a verification. Record \"provider\": \"Apollo.io\" and the validation_status word for word as \"provider_result\" (\"validated\" or \"not_validated\"). Only \"validated\" may be recorded as \"valid\". Record \"not_validated\" as \"unknown\", or as \"catch_all\" (with \"catch_all\": true) or \"invalid\" only when Apollo says so; it never counts. \"verified_at\" is when the validation ran, as an ISO 8601 date-time where Apollo gives one; \"provider_reference\" is Apollo's request id and that address's record id, as \"request_id:record_id\"; put the validator Apollo names in \"provider_details\" as {\"validator\": \"…\"}. A bulk validation is still recorded once per address, each with its own record id.",
    "Apollo.io search and enrichment results, including Apollo's stored email status (\"verified\", \"unverified\", \"likely to engage\", \"unavailable\"), are discovery data, not verification: never record them in \"verifications\" as valid. An address found through Apollo is \"email_discovery\" method \"provider_lookup\"; where the campaign requires official-website sources or published addresses, the address must still be found on the organisation's own website and recorded as \"published_source\" with that page."
  ],
  "approvals": {
    "prospect_approval_required": true,
    "email_draft_approval_required": false
  },
  "outreach": {
    "tone": "Brief and specific",
    "sender_identity": "ProdDock on behalf of Example Client Ltd"
  },
  "exclusions": [
    {
      "organisation": "Existing Customer Homes",
      "domain": "existing-customer.example",
      "reason": "existing_client",
      "scope": "workspace"
    }
  ],
  "suppressions": [
    {
      "organisation": null,
      "domain": null,
      "email": "projects@optedout.example",
      "level": "contact",
      "reason": "opt_out",
      "since": "2026-11-30"
    }
  ],
  "known_customer_exclusions": [
    "Existing Customer Homes"
  ],
  "active_opportunity_exclusions": [],
  "competitor_exclusions": [
    "Rival Courts Ltd"
  ],
  "existing_research": [
    {
      "organisation": "Example Developers Ltd",
      "domain": "example.com",
      "project": "Example Residences",
      "status": "published",
      "submitted_to_client": true
    }
  ],
  "rejected_history": [
    {
      "organisation": "Example Small Builders",
      "domain": "example.net",
      "project": null,
      "category": "below_threshold",
      "research_date": "2026-12-01",
      "revisit_on": null,
      "future_research_appropriate": false
    }
  ]
}
````

The Markdown form of the same context:

````markdown
# Research context: UK padel courts — residential developers

Client: Example Client Ltd · Settings version 4 · Generated 2026-12-08 09:00 UTC · Import schema 2.0

## Objective
Meetings with developers planning racket-sports amenities.

## Client offering
Design and construction of padel and tennis courts.

## Targeting
Industries:
- Residential development

Organisation types:
- Developer

Geography:
- United Kingdom

Priority cities:
- London
- Manchester

Decision-maker roles:
- Head of Projects
- Development Director

Ideal characteristics: Schemes with a clubhouse or sports amenity at pre-construction stage.

Exclusion criteria: Local authorities.

## Scoring
Fit v2, maximum 10, threshold 6
- Racket-sports amenity named (+4)
- Pre-construction stage (+3)
- Target region (+3)

## Qualification & outreach policy
- Successful external verification required: yes (valid / deliverable only)
- Role-based addresses permitted: yes
- Publicly published address required: no; inferred addresses permitted: yes
- Verification freshness: 30 days
- Approved providers: any
- Apollo.io: only an Apollo Email Validation check is a verification. Record "provider": "Apollo.io" and the validation_status word for word as "provider_result" ("validated" or "not_validated"). Only "validated" may be recorded as "valid". Record "not_validated" as "unknown", or as "catch_all" (with "catch_all": true) or "invalid" only when Apollo says so; it never counts. "verified_at" is when the validation ran, as an ISO 8601 date-time where Apollo gives one; "provider_reference" is Apollo's request id and that address's record id, as "request_id:record_id"; put the validator Apollo names in "provider_details" as {"validator": "…"}. A bulk validation is still recorded once per address, each with its own record id.
- Apollo.io search and enrichment results, including Apollo's stored email status ("verified", "unverified", "likely to engage", "unavailable"), are discovery data, not verification: never record them in "verifications" as valid. An address found through Apollo is "email_discovery" method "provider_lookup"; where the campaign requires official-website sources or published addresses, the address must still be found on the organisation's own website and recorded as "published_source" with that page.
- Documented eligibility assessment required: yes (with evidence)
- Sender jurisdiction: India; recipient jurisdictions: United Kingdom
- Confirmed current contact role required: yes
- Research geography: any country

## Approvals
- Prospect approval required: yes
- Email draft approval required: no

## Do not research or contact
Exclusions:
- Existing Customer Homes (existing client, workspace)

Suppressions:
- projects@optedout.example (contact, opt out, since 2026-11-30)

Known customers:
- Existing Customer Homes

Active opportunities:
- None recorded

Competitors:
- Rival Courts Ltd

## Already researched (1)
- Example Developers Ltd (example.com) — Example Residences · submitted to client

## Rejected earlier (1)
- Example Small Builders (example.net) — Below commercial threshold, 2026-12-01, do not revisit
````

## Backward compatibility

- Version 1 files import exactly as before. Their `email_status` is kept as the contact's earlier
  label but does **not** count as a documented verification.
- Campaigns created before this upgrade have no policy and keep their earlier rules (readiness is
  shown for information only). Adopting the policy is a versioned campaign change and never changes
  published versions, approvals, conversations, reports or meetings.
- Records created before the upgrade are marked **Legacy research record**. See the User Guide,
  *Legacy records*, for how to bring them up to date.

---

# Version 1 format: proddock.research.v1 (still accepted)

The one format every import path understands. Claude (or a researcher) produces it; the
**Import Research** page validates it, shows a preview you can edit, and saves the records as
unpublished drafts in today's batch. Nothing is sent to an AI service by the app.

- **Paste JSON** (recommended): the full format below, including several contacts, sources,
  findings and a per-criterion score.
- **Upload a file**: JSON in this format; CSV/XLSX through column mapping; PDF, DOCX, TXT or
  Markdown through the local document reader (see Limitations in the README).
- **Spreadsheet template**: `/api/import-template`, or *Download CSV template* on the Import page.

## The version 1 Claude prompt

On the Import page, **Copy instructions for Claude** copies this prompt with the campaign's real
client name, services and scorecard filled in. The version below has placeholders. Paste it into
Claude together with your research request (for example: "Research 30 Delhi NCR developers with a
clubhouse or sports facility under construction").

````text
You are preparing researched B2B prospects for import into ProdDock Workspace for <CLIENT NAME> (campaign: <CAMPAIGN NAME>).

Return ONLY one JSON object (no commentary, no Markdown fences) that follows the schema "proddock.research.v1" below.

Rules:
1. One entry in "prospects" per organisation researched. Include every prospect from this research.
2. Only include facts found in your sources. Never invent, guess or construct email addresses, names, phone numbers, dates, figures or URLs.
3. If something is unknown, use null (or leave the list empty). Do not write placeholder text such as "N/A", "TBC" or "unknown".
4. Contacts: give a person's name only if a source names them. If only a role is known, set "name" to null and give "job_title". Include a business email only if it is published; set "verification" accordingly ("email_unavailable" when none was found).
5. Sources: list every source used, with publication, URL and publication date (YYYY-MM-DD) where available.
6. Findings: mark each as "confirmed" (stated by the organisation), "reported" (media) or "hypothesis" (your inference).
7. Score each prospect against these criteria and only those you could actually assess:
   - "<Criterion 1>" (+3)
   - "<Criterion 2>" (+3)
   - "<Criterion 3>" (+3)
   Put assessed criteria in "score.breakdown" using these exact names, and the total in "score.total" with "score.max": 9. Each criterion is met in full or not at all: give its full points with "status": "awarded", or 0 with "not_awarded". If you did not assess a criterion, leave it out rather than guessing.
8. Put anything still uncertain in "opportunity.needs_verification" and "opportunity.risks".
9. "internal_notes" is private to ProdDock. Everything else may be shown to the client, so keep it professional and factual.
10. The client's services: <what the client sells, from the campaign's Services setting>

Schema:
{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"proddock.research.v1","title":"ProdDock researched prospects","type":"object","required":["schema","prospects"],"additionalProperties":false,"properties":{"schema":{"const":"proddock.research.v1"},"research_date":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD, the day the research was done."},"prospects":{"type":"array","minItems":1,"maxItems":500,"items":{"type":"object","required":["organisation"],"additionalProperties":false,"properties":{"ref":{"type":["string","null"],"maxLength":120,"description":"Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional."},"organisation":{"type":"object","required":["name"],"additionalProperties":false,"properties":{"name":{"type":"string","minLength":1,"maxLength":300,"description":"Legal or trading name of the organisation."},"website":{"type":["string","null"],"maxLength":500,"description":"Official website, e.g. https://example.com. Null if not found."},"industry":{"type":["string","null"],"maxLength":200,"description":"e.g. Real estate development."},"category":{"type":["string","null"],"maxLength":200,"description":"Organisation category, e.g. Private members' club."},"country":{"type":["string","null"],"maxLength":120,"description":"Country."},"region":{"type":["string","null"],"maxLength":120,"description":"State or region."},"city":{"type":["string","null"],"maxLength":120,"description":"City."},"address":{"type":["string","null"],"maxLength":500,"description":"Address or more precise location, e.g. Sector 88A, Gurugram."},"description":{"type":["string","null"],"maxLength":8000,"description":"One or two sentences about the organisation."},"parent_company":{"type":["string","null"],"maxLength":300,"description":"Parent or group company, if any."}}},"opportunity":{"type":"object","additionalProperties":false,"properties":{"project_name":{"type":["string","null"],"maxLength":300,"description":"Specific project, development or facility, e.g. Club Elixir."},"details":{"type":["string","null"],"maxLength":8000,"description":"What the project or opportunity is, from the sources."},"why_selected":{"type":["string","null"],"maxLength":8000,"description":"Why this organisation fits the client's services."},"why_now":{"type":["string","null"],"maxLength":8000,"description":"Why the timing is relevant now."},"relevant_service":{"type":["string","null"],"maxLength":1000,"description":"Which of the client's services is relevant."},"business_requirement":{"type":["string","null"],"maxLength":8000,"description":"The likely requirement or need."},"project_stage":{"type":["string","null"],"maxLength":500,"description":"e.g. Proposed, under construction, operating."},"timeframe":{"type":["string","null"],"maxLength":500,"description":"e.g. Completion planned for 2032."},"commercial_opportunity":{"type":["string","null"],"maxLength":8000,"description":"Size or nature of the commercial opportunity, if known."},"risks":{"type":["string","null"],"maxLength":8000,"description":"Risks and uncertainties."},"competitor_relationship":{"type":["string","null"],"maxLength":8000,"description":"Any known competitor or existing supplier relationship."},"needs_verification":{"type":["string","null"],"maxLength":8000,"description":"What must be confirmed before outreach."}}},"outreach":{"type":"object","additionalProperties":false,"properties":{"suggested_approach":{"type":["string","null"],"maxLength":8000,"description":"Recommended opening approach for the first email."},"positioning":{"type":["string","null"],"maxLength":8000,"description":"How to position the client."},"personalisation_angle":{"type":["string","null"],"maxLength":8000,"description":"Specific detail to personalise the message."},"value_proposition":{"type":["string","null"],"maxLength":8000,"description":"The value to this prospect."},"suggested_next_action":{"type":["string","null"],"maxLength":1000,"description":"The next step to propose."},"objections":{"type":["string","null"],"maxLength":8000,"description":"Likely objections."}}},"contacts":{"type":"array","maxItems":20,"items":{"type":"object","additionalProperties":false,"properties":{"name":{"type":["string","null"],"maxLength":200,"description":"Person's full name. Null if only a role is known."},"job_title":{"type":["string","null"],"maxLength":200,"description":"Job title or role. Required when name is null."},"department":{"type":["string","null"],"maxLength":200,"description":"Department or team."},"email":{"type":["string","null"],"format":"email","maxLength":254,"description":"Business email ONLY if published in a source. Never guessed or constructed."},"verification":{"type":["string","null"],"enum":["verified_externally","unverified","role_based","email_unavailable","requires_verification",null],"description":"Email status. email_unavailable when no email was found."},"profile_url":{"type":["string","null"],"maxLength":500,"description":"Public profile link, if found."},"phone":{"type":["string","null"],"maxLength":60,"description":"Business phone, if published."},"source":{"type":["string","null"],"maxLength":500,"description":"Where the contact was found."},"notes":{"type":["string","null"],"maxLength":2000,"description":"Why this contact is relevant, or who else to approach."},"primary":{"type":"boolean","description":"True for the main contact (at most one)."}}}},"sources":{"type":"array","maxItems":40,"items":{"type":"object","additionalProperties":false,"properties":{"title":{"type":["string","null"],"maxLength":400,"description":"Article or page title."},"publication":{"type":["string","null"],"maxLength":300,"description":"Publisher, e.g. The Realty Today."},"url":{"type":["string","null"],"maxLength":1000,"description":"Link to the source."},"published_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"accessed_on":{"type":["string","null"],"format":"date","description":"YYYY-MM-DD."},"finding":{"type":["string","null"],"maxLength":8000,"description":"What this source establishes."},"reliability":{"type":["string","null"],"enum":["primary_source","reputable_media","secondary","unverified","not_assessed",null]}}}},"findings":{"type":"array","maxItems":40,"items":{"type":"object","required":["statement","basis"],"additionalProperties":false,"properties":{"statement":{"type":"string","maxLength":2000},"basis":{"enum":["confirmed","reported","hypothesis"],"description":"confirmed = stated by the organisation; reported = from media; hypothesis = your inference."},"source":{"type":["string","null"],"maxLength":300,"description":"Source title for this finding."}}}},"score":{"type":["object","null"],"additionalProperties":false,"properties":{"total":{"type":["number","null"],"description":"Overall fit score."},"max":{"type":["number","null"],"description":"Maximum possible score."},"breakdown":{"type":"array","description":"Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.","items":{"type":"object","required":["criterion","status"],"additionalProperties":false,"properties":{"criterion":{"type":"string","maxLength":300},"points":{"type":["number","null"]},"status":{"enum":["awarded","not_awarded","unverified"]},"justification":{"type":["string","null"],"maxLength":1000,"description":"Why."}}}},"note":{"type":["string","null"],"maxLength":1000,"description":"Anything about how the score was reached."}}},"priority":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Outreach priority."},"confidence":{"type":["string","null"],"enum":["high","medium","low",null],"description":"Research confidence: how sure you are of the facts."},"internal_notes":{"type":["string","null"],"maxLength":8000,"description":"Notes for ProdDock only. Never shown to the client."}}}}}}

Example of the expected shape (illustrative values only, do not reuse them):
{
  "schema": "proddock.research.v1",
  "research_date": "2026-12-08",
  "prospects": [
    {
      "ref": "GS-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "India",
        "region": "Haryana",
        "city": "Gurugram",
        "address": "Sector 00, Gurugram",
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts and a tennis court; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "The project is pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel and tennis court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already be assigned to a main contractor.",
        "competitor_relationship": null,
        "needs_verification": "Whether the court package has been tendered."
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout and surfaces.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "contacts": [
        {
          "name": "Jane Example",
          "job_title": "Head of Projects",
          "department": null,
          "email": null,
          "verification": "email_unavailable",
          "profile_url": null,
          "phone": null,
          "source": "Company website, leadership page",
          "notes": null,
          "primary": true
        },
        {
          "name": null,
          "job_title": "Procurement team",
          "department": "Procurement",
          "email": "procurement@example.com",
          "verification": "role_based",
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": false
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts and a tennis court planned.",
          "reliability": "reputable_media"
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 7,
        "max": 9,
        "breakdown": [],
        "note": "Overall score; breakdown not assessed."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null
    }
  ]
}
````

## JSON schema

**Copy JSON schema** on the Import page copies exactly this (JSON Schema 2020-12).

````json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "proddock.research.v1",
  "title": "ProdDock researched prospects",
  "type": "object",
  "required": [
    "schema",
    "prospects"
  ],
  "additionalProperties": false,
  "properties": {
    "schema": {
      "const": "proddock.research.v1"
    },
    "research_date": {
      "type": [
        "string",
        "null"
      ],
      "format": "date",
      "description": "YYYY-MM-DD, the day the research was done."
    },
    "prospects": {
      "type": "array",
      "minItems": 1,
      "maxItems": 500,
      "items": {
        "type": "object",
        "required": [
          "organisation"
        ],
        "additionalProperties": false,
        "properties": {
          "ref": {
            "type": [
              "string",
              "null"
            ],
            "maxLength": 120,
            "description": "Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional."
          },
          "organisation": {
            "type": "object",
            "required": [
              "name"
            ],
            "additionalProperties": false,
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 300,
                "description": "Legal or trading name of the organisation."
              },
              "website": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "Official website, e.g. https://example.com. Null if not found."
              },
              "industry": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 200,
                "description": "e.g. Real estate development."
              },
              "category": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 200,
                "description": "Organisation category, e.g. Private members' club."
              },
              "country": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "Country."
              },
              "region": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "State or region."
              },
              "city": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 120,
                "description": "City."
              },
              "address": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "Address or more precise location, e.g. Sector 88A, Gurugram."
              },
              "description": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "One or two sentences about the organisation."
              },
              "parent_company": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 300,
                "description": "Parent or group company, if any."
              }
            }
          },
          "opportunity": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "project_name": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 300,
                "description": "Specific project, development or facility, e.g. Club Elixir."
              },
              "details": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "What the project or opportunity is, from the sources."
              },
              "why_selected": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Why this organisation fits the client's services."
              },
              "why_now": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Why the timing is relevant now."
              },
              "relevant_service": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "Which of the client's services is relevant."
              },
              "business_requirement": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "The likely requirement or need."
              },
              "project_stage": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "e.g. Proposed, under construction, operating."
              },
              "timeframe": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 500,
                "description": "e.g. Completion planned for 2032."
              },
              "commercial_opportunity": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Size or nature of the commercial opportunity, if known."
              },
              "risks": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Risks and uncertainties."
              },
              "competitor_relationship": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Any known competitor or existing supplier relationship."
              },
              "needs_verification": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "What must be confirmed before outreach."
              }
            }
          },
          "outreach": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "suggested_approach": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Recommended opening approach for the first email."
              },
              "positioning": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "How to position the client."
              },
              "personalisation_angle": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Specific detail to personalise the message."
              },
              "value_proposition": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "The value to this prospect."
              },
              "suggested_next_action": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "The next step to propose."
              },
              "objections": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 8000,
                "description": "Likely objections."
              }
            }
          },
          "contacts": {
            "type": "array",
            "maxItems": 20,
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "name": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Person's full name. Null if only a role is known."
                },
                "job_title": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Job title or role. Required when name is null."
                },
                "department": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 200,
                  "description": "Department or team."
                },
                "email": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "email",
                  "maxLength": 254,
                  "description": "Business email ONLY if published in a source. Never guessed or constructed."
                },
                "verification": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "verified_externally",
                    "unverified",
                    "role_based",
                    "email_unavailable",
                    "requires_verification",
                    null
                  ],
                  "description": "Email status. email_unavailable when no email was found."
                },
                "profile_url": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 500,
                  "description": "Public profile link, if found."
                },
                "phone": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 60,
                  "description": "Business phone, if published."
                },
                "source": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 500,
                  "description": "Where the contact was found."
                },
                "notes": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 2000,
                  "description": "Why this contact is relevant, or who else to approach."
                },
                "primary": {
                  "type": "boolean",
                  "description": "True for the main contact (at most one)."
                }
              }
            }
          },
          "sources": {
            "type": "array",
            "maxItems": 40,
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "title": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 400,
                  "description": "Article or page title."
                },
                "publication": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 300,
                  "description": "Publisher, e.g. The Realty Today."
                },
                "url": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 1000,
                  "description": "Link to the source."
                },
                "published_on": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "date",
                  "description": "YYYY-MM-DD."
                },
                "accessed_on": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "format": "date",
                  "description": "YYYY-MM-DD."
                },
                "finding": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 8000,
                  "description": "What this source establishes."
                },
                "reliability": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "enum": [
                    "primary_source",
                    "reputable_media",
                    "secondary",
                    "unverified",
                    "not_assessed",
                    null
                  ]
                }
              }
            }
          },
          "findings": {
            "type": "array",
            "maxItems": 40,
            "items": {
              "type": "object",
              "required": [
                "statement",
                "basis"
              ],
              "additionalProperties": false,
              "properties": {
                "statement": {
                  "type": "string",
                  "maxLength": 2000
                },
                "basis": {
                  "enum": [
                    "confirmed",
                    "reported",
                    "hypothesis"
                  ],
                  "description": "confirmed = stated by the organisation; reported = from media; hypothesis = your inference."
                },
                "source": {
                  "type": [
                    "string",
                    "null"
                  ],
                  "maxLength": 300,
                  "description": "Source title for this finding."
                }
              }
            }
          },
          "score": {
            "type": [
              "object",
              "null"
            ],
            "additionalProperties": false,
            "properties": {
              "total": {
                "type": [
                  "number",
                  "null"
                ],
                "description": "Overall fit score."
              },
              "max": {
                "type": [
                  "number",
                  "null"
                ],
                "description": "Maximum possible score."
              },
              "breakdown": {
                "type": "array",
                "description": "Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.",
                "items": {
                  "type": "object",
                  "required": [
                    "criterion",
                    "status"
                  ],
                  "additionalProperties": false,
                  "properties": {
                    "criterion": {
                      "type": "string",
                      "maxLength": 300
                    },
                    "points": {
                      "type": [
                        "number",
                        "null"
                      ]
                    },
                    "status": {
                      "enum": [
                        "awarded",
                        "not_awarded",
                        "unverified"
                      ]
                    },
                    "justification": {
                      "type": [
                        "string",
                        "null"
                      ],
                      "maxLength": 1000,
                      "description": "Why."
                    }
                  }
                }
              },
              "note": {
                "type": [
                  "string",
                  "null"
                ],
                "maxLength": 1000,
                "description": "Anything about how the score was reached."
              }
            }
          },
          "priority": {
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "high",
              "medium",
              "low",
              null
            ],
            "description": "Outreach priority."
          },
          "confidence": {
            "type": [
              "string",
              "null"
            ],
            "enum": [
              "high",
              "medium",
              "low",
              null
            ],
            "description": "Research confidence: how sure you are of the facts."
          },
          "internal_notes": {
            "type": [
              "string",
              "null"
            ],
            "maxLength": 8000,
            "description": "Notes for ProdDock only. Never shown to the client."
          }
        }
      }
    }
  }
}
````

## Example

**Download example JSON** gives this file. The organisation is fictional and only shows the shape.

````json
{
  "schema": "proddock.research.v1",
  "research_date": "2026-12-08",
  "prospects": [
    {
      "ref": "GS-2026-12-08-01",
      "organisation": {
        "name": "Example Developers Ltd",
        "website": "https://example.com",
        "industry": "Real estate development",
        "category": "Residential development",
        "country": "India",
        "region": "Haryana",
        "city": "Gurugram",
        "address": "Sector 00, Gurugram",
        "description": null,
        "parent_company": null
      },
      "opportunity": {
        "project_name": "Example Residences",
        "details": "Launch coverage describes a clubhouse with two padel courts and a tennis court; completion planned for 2029.",
        "why_selected": "Named racket-sports amenities match the client's court installation services.",
        "why_now": "The project is pre-construction, so court specifications are not yet fixed.",
        "relevant_service": "Padel and tennis court construction",
        "business_requirement": null,
        "project_stage": "Launched, pre-construction",
        "timeframe": "Completion 2029",
        "commercial_opportunity": null,
        "risks": "Procurement may already be assigned to a main contractor.",
        "competitor_relationship": null,
        "needs_verification": "Whether the court package has been tendered."
      },
      "outreach": {
        "suggested_approach": "Offer early technical input on court layout and surfaces.",
        "positioning": null,
        "personalisation_angle": "Reference the two planned padel courts.",
        "value_proposition": null,
        "suggested_next_action": "Short call with the projects team.",
        "objections": null
      },
      "contacts": [
        {
          "name": "Jane Example",
          "job_title": "Head of Projects",
          "department": null,
          "email": null,
          "verification": "email_unavailable",
          "profile_url": null,
          "phone": null,
          "source": "Company website, leadership page",
          "notes": null,
          "primary": true
        },
        {
          "name": null,
          "job_title": "Procurement team",
          "department": "Procurement",
          "email": "procurement@example.com",
          "verification": "role_based",
          "profile_url": null,
          "phone": null,
          "source": "Company website, contact page",
          "notes": null,
          "primary": false
        }
      ],
      "sources": [
        {
          "title": "Example Residences launch",
          "publication": "Example Realty News",
          "url": "https://news.example.com/article",
          "published_on": "2026-11-20",
          "accessed_on": "2026-12-08",
          "finding": "Two padel courts and a tennis court planned.",
          "reliability": "reputable_media"
        }
      ],
      "findings": [
        {
          "statement": "Two padel courts are planned in the clubhouse.",
          "basis": "reported",
          "source": "Example Residences launch"
        }
      ],
      "score": {
        "total": 7,
        "max": 9,
        "breakdown": [],
        "note": "Overall score; breakdown not assessed."
      },
      "priority": "high",
      "confidence": "medium",
      "internal_notes": null
    }
  ]
}
````

## Rules the importer applies

| Check | Result |
|---|---|
| Organisation name missing; website, URL or email invalid; contact with neither name nor title; more than one primary contact; source with neither title nor link; text that looks like a spreadsheet formula (`=`, `+` or `@` followed by a function, e.g. `=HYPERLINK(…)`); score not a number, above its maximum, or a maximum of 0 | **Error**: the row cannot be imported until fixed in the preview |
| Email not marked verified; score out of a different maximum than the scorecard; criteria not on the scorecard; partial points on a met/not-met criterion; breakdown not adding up to the total; below the qualification threshold; no reason for selection; no contact; no source | **Warning**: imported, and shown on the batch before publishing |
| No score, no email, no details, no location; unknown keys | **Info** |
| Same organisation, website domain or contact email as an existing prospect | Flagged as a possible duplicate. Unticked by default; tick to import anyway |
| Matches the client's exclusion list | Flagged. Unticked by default; tick to import anyway (outreach stays blocked) |
| Already imported into this campaign (same name, website and project) | Skipped. Re-sending the same import is safe |

Scorecard criteria are **met in full or not at all**. A breakdown is put on the scorecard only when
every criterion name matches, each criterion has its full points or 0, and the parts add up to the
total. Otherwise the overall score (e.g. 7/9) is kept and the supplied breakdown is saved in the
score note, so nothing is lost or invented.

`internal_notes` is private to ProdDock and never appears in anything the client sees.

## Spreadsheet columns

CSV/XLSX columns are matched automatically by name (common variations are recognised), and you
can change the mapping before importing. Template columns:

```text
ref,organisation_name,website,industry,category,country,region,city,address,description,parent_company,project_name,details,why_selected,why_now,relevant_service,project_stage,timeframe,risks,needs_verification,suggested_approach,value_proposition,priority,confidence,contact_name,contact_title,contact_email,contact_verification,contact_profile_url,contact_phone,contact_email_type,contact_email_publication,contact_email_source_url,verification_provider,verification_result,verification_status,verified_at,eligibility_status,recipient_jurisdiction,eligibility_framework,eligibility_basis,eligibility_explanation,eligibility_source_url,eligibility_assessed_on,contact2_name,contact2_title,contact2_email,contact2_verification,contact2_profile_url,contact2_phone,source_title,source_url,source_publication,source_date,source2_title,source2_url,source2_publication,source2_date,score,score_max,score_breakdown,internal_notes
```

A flat sheet holds at most three contacts and three sources per row, and one verification record
and one eligibility assessment, both for the first contact (`verification_*`, `verified_at`,
`eligibility_*`, `recipient_jurisdiction`). It cannot carry findings with their basis, per-criterion
justifications, long outreach rationale fields, verification history, internal sources or the QC
report; use JSON for those. `score_breakdown` is written as `Criterion: points; Criterion: points`.

## Outreach messages (Outreach Desk → Import messages)

To record emails written elsewhere, give one message per prospect as JSON or CSV:

```json
[
  { "prospect_id": "…", "subject": "…", "body": "…" },
  { "email": "head.projects@example.com", "subject": "…", "body": "…" },
  { "organisation": "Example Developers Ltd", "subject": "…", "body": "…" }
]
```

Matching uses the prospect ID first, then a contact email recorded on the prospect, then the
organisation name. A message that matches no prospect, several prospects, or a prospect that
already has another message is not applied until you choose the prospect yourself.
