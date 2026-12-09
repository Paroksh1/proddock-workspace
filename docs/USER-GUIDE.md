# ProdDock Workspace — User Guide

How the app works, what to enter where, and what the client sees. For installing, running and
deploying the app, see the [README](../README.md).

---

## 1. What this app is

ProdDock Workspace is a private portal shared between **ProdDock** and **each client**.

- **ProdDock (admin side, `/admin`)** enters everything by hand: client workspaces, campaigns,
  researched prospects, outreach that was sent, replies that came back, meetings and reports.
- **The client (client portal, `/c/<workspace>`)** reviews that work: approves, rejects, holds or
  asks for changes on each prospect, comments, and follows progress.

What it deliberately does **not** do: it never sends email, never reads a mailbox, never scrapes
or looks up contacts, never scores automatically, and never syncs with a calendar or CRM. ProdDock
sends emails from its own mailbox and then *records* what happened here.

### The four roles

| Role | Where they work | What they can do |
|---|---|---|
| **Super Admin** (ProdDock) | `/admin` | Everything: create workspaces, create accounts, give access, publish, archive, lift opt-outs. |
| **Operations** (ProdDock) | `/admin` | Research, prospects, batches, outreach, replies, meetings, reports, only in workspaces they are a member of. Publishing and archiving need the extra **Publish** / **Archive** permission per workspace. |
| **Client Reviewer** | `/c/<workspace>` | Sees published work, and can **approve / reject / request changes / hold**, comment and approve email drafts. |
| **Client Viewer** | `/c/<workspace>` | Read-only, plus comments. Cannot make decisions. |

A client user only ever sees their own workspace. Internal notes, QA status and researcher
assignments are never shown to clients, in pages, exports or the API. This is enforced in the
database, not just hidden on screen.

---

## 2. Signing in

| | Link (local) |
|---|---|
| Admin | http://localhost:3151/login?next=/admin |
| Client | http://localhost:3151/login?next=/c/example-tours |

- There is **no public sign-up**. Every account is created by a Super Admin.
- New accounts get a **temporary password** and must choose a new one at first sign-in
  (at least 12 characters, with an upper-case letter, a lower-case letter and a number).
- If the sign-in page says *"You are already signed in"*, use **Sign out and use another account**.
  All tabs on `localhost` share one sign-in, so test the admin and the client in two different
  browser windows (one normal, one private/incognito).
- **Forgot password:** a Super Admin opens **Settings → Users**, finds the person and clicks
  **Reset password**. A new temporary password is shown once.

**Local test logins** (your computer only): `admin@proddock.test` (Super Admin) and
`client@example-tours.test` (Client Reviewer on an empty *Example Tours* workspace). The password is
`SEED_PASSWORD` in `scripts/seed-accounts.ts`. If they go missing, run `npm run test-logins`.
Never create these on a real deployment.

---

## 3. One-time client setup

Do this once per client. About 5 minutes. The **Today** page shows a *Getting started* checklist
(8 steps) until the first client has had a progress update published; hide it with **×** once you
know the way.

### Step 1: Create the client and their logins
**Clients → New client**. One form creates the client, their private portal and the logins.

**1. Client**

| Field | What to enter |
|---|---|
| Client organisation name **\*** | The client company, e.g. *Example Tours* |
| Portal address | Short lowercase name used in the link, e.g. `example-tours` → `/c/example-tours`. Blank = made from the name. |
| Client time zone | The client's time zone. "Today", the daily batch and daily metrics follow it. |
| Website, Country | Optional |

**2. Who at the client can sign in** (one block per person; **Add another person** for more)

| Field | What to enter |
|---|---|
| Name **\*** | The person, e.g. *Jordan Lee* |
| Email (their login) **\*** | Their work email. They sign in with it. |
| Password | Type one (12+ characters with a lower-case letter, a capital and a number), press **Generate**, or leave blank to have one generated |
| Access | **Reviewer** approves or rejects prospects. **Viewer** can only read. |

**Ask each person to choose their own password the first time they sign in** is ticked by default.
Untick it if they should keep the password you set.

Press **Create client and logins**. The next screen shows the **portal link** and each person's
**email and password once**, with copy buttons. Send the link and email by one channel and the
password by another (for example email, then WhatsApp). The client signs in at that link and sees
only their own portal, which stays empty until you publish a batch.

Lost a password? Open the client → **People & access** → **Reset password**. Add someone later from
the same tab.

The workspace page has **Overview · People & access · Exclusion list · Workspace settings**.
*Workspace settings* has **Client exports** (CSV/PDF for the client, never with internal data) and
**Archived** (removes client access, keeps all data).

### Step 2: Set up the campaign
**Campaigns → New** (or **New campaign** on the client)

Only the first block is asked for. Fields marked **\*** are required; everything else can be added
later.

| Field | What to enter |
|---|---|
| **Client \*** | The workspace from step 1 |
| **Campaign name \*** | e.g. *NCR racket-sport facilities, Q1* |
| Objective | One or two sentences, e.g. *Introduce sports-flooring services to developers building clubhouses in Delhi NCR.* |
| Target organisation types | One per line, e.g. *Residential developers* |
| Target market | Countries, regions or cities, one per line |
| Target daily research volume | e.g. *30*. The Today page counts against it. |
| Client time zone | e.g. *Asia/Kolkata* |
| Client approval before outreach | **Required (recommended)**: nothing can be contacted until the client approves it |

**Advanced settings** (collapsed) holds everything else: status (new campaigns start **Active**;
choose *Draft* to hide one from the client), owner, dates, email-draft approval, services,
industries, decision-maker roles, exclusions, outreach tone and sender, sending window, follow-up
intervals, working days, definitions of success. Every save is kept as a **settings version** the
client can see.

**Qualification & Outreach Policy** (on the campaign form). New campaigns start with the ProdDock
standard: a relevant contact whose current role is confirmed, successful external verification
(only *valid / deliverable* counts, and nothing else the provider reported may contradict it) no older
than **30 days**, role-based business addresses permitted, inferred addresses permitted, and a
documented eligibility assessment with evidence for the same address. Set, if they apply:

- **Verification freshness (days)**: 30 by default; change it only deliberately. **Eligibility review
  period (days)** has no default.
- **Approved providers** (blank means any).
- **Publicly published business email required** / untick **Provider-inferred business email
  permitted**.
- **Sender jurisdiction**, **Target recipient jurisdictions**, **Campaign-specific restrictions**. When
  set, they are enforced: an assessment for an unlisted recipient jurisdiction, or with a different
  sender jurisdiction, does not qualify. Enter them only once confirmed; never guess them.
- **Research geography**: **Countries for new research** and **Paused countries**, one per line. New
  research from anywhere else (or with no country) is kept out of the batch at import and refused at
  publication. Records already published stay as they are.

The minimum qualification score under Advanced settings is used only when the campaign has no
scorecard threshold. Every policy change is a new settings version. Campaigns created before this
policy existed keep their earlier rules until you tick **Adopt the ProdDock standard policy for this campaign**; adopting it
never changes published versions or approvals.

**Email approval** (Advanced settings → email-draft approval): each draft the client approves covers
one message to the recipient named in it, with that exact subject and body. Record the send against
that draft, once: recording the send marks the draft used, and two simultaneous recordings cannot
both use it. A follow-up needs its own approved draft. The approval is tied to the address in the
draft; changing the contact's email later does not carry the approval to the new address. Subject and
body must match as approved (spaces within a line may differ; line breaks may not). Submitted and
approved drafts cannot be edited, and only the client can approve them: save a new version and
submit it again. If something different was actually sent, record what was
sent as an **exception** with the reason.

**Starting from a previous campaign:** on *New campaign*, choose it under **Start from a previous
campaign** (or **Duplicate settings** on a campaign page). Its settings and current scorecard are
copied. Prospects, batches, approvals, outreach and reports are not.

### Step 3: Scorecard (recommended)
After creating a campaign you land on its **Scorecard** tab. Add each criterion and its points,
and the **qualification threshold**, then save.

- **Fit score** is the points a prospect earns against this scorecard, e.g. *7/9*.
- **Qualification threshold** is the score the campaign treats as qualified, e.g. *6*. Under the
  qualification policy a prospect below it cannot be published; on older campaigns it is flagged.
- Each criterion is **met in full or not at all**. If you only know an overall score, enter just
  that. The app never invents a breakdown.
- **Research confidence** (on each prospect) is how sure the research is: *high* when a primary
  source confirms it, *low* when it is inferred.

### Step 4: Exclusion list
**Clients → (workspace) → Exclusion list → Add**: organisation, domain or email, reason, and
whether it applies to one campaign or all, and the **level**: *organisation* (the whole company,
by name or domain) or *contact* (one exact email address). Matching prospects are flagged on import
and on the batch, and outreach to them is blocked.

Opt-outs, hard bounces and complaints are **suppressions**: an import can never reintroduce them, they
cannot be deleted, and only a Super Admin can lift one, with a written basis.

### Step 5: Client login
**Clients → (workspace) → People & access → Invite a new person**: full name, email, account
type **Client user**, role **Client reviewer (can decide)** or **Client viewer (read only)**.
A **temporary password is shown once**: send it privately, not in the same message as the email.
ProdDock colleagues are added here too, with **Publish** and **Archive** permissions as needed.

> Before sharing the link, use **Preview client portal** on the workspace page.

---

## 4. Everyday admin workflow

> **Research externally. Import once. Review once. Publish once.**

### Definitions

| Term | Meaning |
|---|---|
| **Commercially qualified** | Matches the target customer profile, has an evidence-backed reason for selection, and scores at or above the threshold. |
| **External verification recorded** | A verification provider's result for one exact email address, with the provider, its own result word for word, and the date it checked. Only *valid / deliverable* counts. The CRM does not verify anything itself. |
| **Documented outreach eligibility assessment** | ProdDock's recorded reasoning (jurisdiction, framework, basis, explanation, evidence, date) that ordinary outreach to that address is appropriate. It is not a legal determination. |
| **Final accepted prospect** | Commercially qualified **and** one relevant contact's address has both a valid external verification and an eligible assessment. Only these can be published to the client (Gate A). |
| **Ready for outreach** | A final accepted prospect that the client approved (where required), with an approved draft (where required), and every check still current today (Gate B). |
| **Kept privately for correction** | Imported, but outside the client batch because it fails the acceptance check. Listed on Qualification Review. |
| **Rejected candidate** | An organisation the research run evaluated and did not accept. Kept in a private log, never shown to the client. |
| **Suppression** | A contact or organisation that must not be contacted (opt-out, hard bounce, complaint). Protected from imports and deletion. |
| **Legacy research record** | Researched before verification records were kept. Visible as before; not treated as verified. |

### The everyday workflow in ten steps

1. **Today**: pick the campaign. Check the *Qualification and verification* figures.
2. **Export research context** (campaign page) and give it, with the copied prompt, to the external
   research project.
3. The project researches, verifies and assesses externally, and returns one 2.0 JSON file (and,
   optionally, a client-facing PDF).
4. **Import Research**: paste or upload the JSON. Check the summary counts and the rows needing
   attention; fix errors in place.
5. **Import**. Accepted records go into today's batch; the rest are kept privately for correction;
   rejected candidates go to the private log; the QC report is stored. Attach the PDF to the batch.
6. **Review the batch**: the *Readiness* column, the *Assurance & QC* tab, and the client preview.
   Use **Set aside blocked prospects** if anything slipped in.
7. **Publish**. The client sees each prospect with its verification and eligibility summary and the
   batch's assurance summary.
8. **Client decisions** as before.
9. **Outreach Desk**: *Ready* lists only prospects that pass every check today; *Approved but
   blocked* says what is missing. Record what was sent, bounces (hard or soft) and replies.
10. **Qualification Review**: work through *Needs information* (record a verification or an
    assessment on the prospect's *Qualification* tab, or import a CSV of updates), then publish the
    daily update.

Start each day on **Today** (the first item in the menu). Pick the campaign at the top, and the
figures and buttons follow it:

| Figure | Meaning |
|---|---|
| Today's research target | Prospects added today / the campaign's daily target |
| Unpublished research | Drafts not yet published (click to open today's batch) |
| Pending client approval · Client changes requested | Where the client is |
| Approved, ready for outreach | Can be contacted now |
| Initial emails recorded today · Follow-ups due · Replies recorded today | Outreach |
| Upcoming meetings (14 days) · Daily update | Meetings, and whether today's update is published |

Buttons: **Import research · Quick add prospect · Review & publish today's batch · Client decisions
· Record outreach · Record response · Publish daily update.** Quick add and Record response open in a
dialog without leaving the page.

Every important page has an **About this page** line: open it for what the page is for, what to
do, what the client sees, and whether its content is private, draft or published.

### 4.1 Import research (the main way)
**Import Research** (or **Import research** on Today)

1. **Client and campaign** are preselected from Today. **Draft batch** defaults to *Today's draft
   batch*, created automatically and named *Research 7 Dec 2026*. If today's batch is already
   published, an *additional research* batch is opened instead. **Research date** defaults to today
   in the client's time zone, and you are recorded as the researcher.
2. **Add the research**, one of:
   - **Paste JSON from Claude (recommended).** Click **Copy instructions for Claude**: it copies a
     prompt with this campaign's client, services and exact scorecard. Give Claude that prompt plus
     your research request, and paste back the JSON it returns. *Copy JSON schema* and *Download
     example JSON* are there too. The exact prompt and schema are in
     [RESEARCH-FORMAT.md](RESEARCH-FORMAT.md).
   - **Upload a file**: JSON; CSV or XLSX (map the columns, *Download CSV template*); or PDF, DOCX,
     TXT, Markdown (read on this server, never sent anywhere). For documents you see the extracted
     text and can correct it and **Read the text again**.
   - **Batch defaults** fill a field for every row that left it empty (e.g. country, service).
3. **Check the preview.** The summary shows records supplied, commercially qualified, documented
   deliverable contact, eligibility complete, duplicate candidates, excluded or suppressed, need
   correction, and eligible for client review. One row per prospect: organisation, opportunity,
   commercial score, primary contact, verification, eligibility, duplicate/exclusion, and import
   readiness. Tick **Show only rows needing attention** to hide the clean ones. Click a row to expand
   and edit any field. For a 2.0 file, **Internal quality control** shows the run's reported numbers
   next to ProdDock's own count, any inconsistencies, and the excluded candidates.
   - **Errors** (red) must be fixed before the row can be imported, e.g. no organisation name, an
     invalid email or link, a score above its maximum.
   - **Warnings** (amber) are imported but shown again on the batch, e.g. unverified email, below
     threshold, no source.
   - **Possible duplicates**, **exclusion-list matches** and organisations **rejected earlier** start
     unticked. Tick a row to import it anyway. **Suppressed** rows cannot be imported at all.
   - Untick any row you don't want.
4. **Import N prospects as drafts.** Nothing is published. Under the qualification policy, records
   that fail the acceptance check are **kept privately for correction** outside the batch. The result
   lists them, the rejected candidates recorded, and any QC inconsistencies, and lets you **attach the
   research documents to the batch** (client-facing PDF, internal document, the imported file, or a
   QC file). Pressing Import twice, or importing the same records again, adds nothing new.

**Import history** (bottom of the page) shows every import: when, source or filename, who,
imported, skipped, and warnings.

### 4.2 Quick add (one prospect)
**Quick add prospect** on Today or Import, or **Prospects → Add prospect**.
Only **organisation name** (and the campaign) are required. Optional fields: website, location,
opportunity, reason for selection, primary contact, job title, business email, suggested approach,
fit score, one source and link, project details, a private note. Workspace, batch (today's),
research date, researcher and scorecard are filled in for you.
**Save and add another** keeps the campaign and batch and clears the form. Tick **Still researching**
to keep a record as a draft. **Advanced edit** opens the full form: several contacts and sources,
findings, per-criterion scores and internal fields.

Empty sections are simply left out of what the client sees. Nothing shows "Not recorded".

### 4.3 Review and publish the batch
**Review & publish today's batch** on Today, or open the batch under **Research Batches**.

- The **Readiness** column shows each prospect's state against the campaign policy (for example
  *Qualified for client review*, *Verification incomplete*, *Eligibility review required*) and what
  is missing. Prospects that fail it block publishing: fix them, or **Set aside N blocked prospects**
  (they become private drafts; nothing is deleted).
- The **Assurance & QC** tab shows the assurance summary the client will see, the stored QC report
  (reported versus calculated), and the batch's research documents with **Share with client** for a
  client-facing document.
- The **Check** column flags each prospect: *Still a draft* (blocks publishing), *On the exclusion
  list*, *Possible duplicate*, *No contact*, *No opportunity or reason*, *No sources*, *Unverified
  email*, *Below threshold*, *Open research concern*. A summary is shown above the list.
- Fix things in place: **Edit** opens the quick editor in a dialog; **Mark ready** (or **Mark N
  drafts ready**); **Remove** moves a prospect out of the batch (nothing is deleted).
- **Preview client view** shows exactly what the client will see.
- **Publish to client → Publish to client.** All prospects in the batch become visible together and
  the client gets **one** in-app notification for the batch. Needs publish rights; colleagues without
  them can **Mark ready for a publisher**.

After publishing, each prospect is frozen as version 1. Editing a published prospect shows
**Unpublished changes**; use **Publish update to the client** on the prospect to send a revision.

### 4.4 Client decisions
**Client Approvals**: *Pending, Changes requested, On hold, Rejected, Approved*, and *Client
comments*. Start with **Changes requested**: fix the prospect, publish a revision, and the client
decides again. Replies in a prospect's or batch's **Discussion** are visible to the client unless
marked internal.

### 4.5 Record outreach (Outreach Desk)
The platform **never sends email**. Send from ProdDock's mailbox, then record it here.

1. Tick the prospects (or **Select all**) in a view such as *Ready* or *Follow-ups due*.
2. Choose what happened: **Record initial outreach · Record follow-up · Set next follow-up ·
   Scheduled externally · Delivery failed · Pause · Mark ready**.
3. Fill the shared fields once: **actual date and time** sent (client time zone), **sender email**,
   **follow-up number** (blank = counted from history), **next follow-up date**.
4. Check the **message for each prospect**: subject and body are pre-filled from that prospect's
   saved draft and can be edited per row. To record messages written elsewhere, use **Import
   messages (JSON/CSV)**. They are matched by prospect ID, then contact email, then organisation name;
   anything ambiguous waits for you to pick the prospect. Where the campaign requires email approval,
   **Submit matched as drafts for client approval** sends every matched message to the client as a
   draft in one step, addressed to the prospect's qualifying contact (or the email in the file, if it
   is one of that prospect's contacts); any that cannot be submitted are listed with the reason.
   **Same text for all…** applies one message
   to every selected row only after you tick that the exact same text was sent to all of them.
   A row left without a body is recorded without one; nothing is made up.
5. **Record for N.** Prospects that are not approved, excluded, suppressed or *do not contact* are
   skipped, with the reason. Under the qualification policy the primary address also needs a current
   valid verification and an eligible assessment; the **Approved but blocked** view lists these.
6. **Delivery failed**: give the failed address and whether it was a **hard** or soft bounce. A hard
   bounce is added to that address's verification history as *invalid*, which blocks further use of
   the address until a later valid verification is recorded.
7. **Exceptions.** If something was sent that the checks would have blocked, record it on the
   prospect's own Outreach page with **Record as a documented exception** (needs publishing rights)
   and the reason. It is kept in the audit history; it is never silent.

**Response** on a contacted row records a reply in a dialog (see 4.6). A single prospect's full
history and drafts are on its own Outreach page.

### 4.6 Record replies
**Record response** (Today, the Outreach Desk row, or **Responses**). Required: **prospect, date
and time received, reply category, reply content**. Optional under *More details*: subject,
**ProdDock interpretation** (shown to the client), recommended next action, follow-up required,
ask the client for input.

Reply categories: **Positive interest · Request for information · Referral · Not currently
relevant · Negative · Out of office · Unsubscribe · Other.** *Unsubscribe* asks whether it applies to
**the organisation** (marks it *do not contact*, pauses pending outreach) or **this contact only** (the
address is suppressed; other contacts are unaffected). Either way a protected suppression is added with
the request date. *Out of office* doesn't count towards response rates.

### 4.7 Opportunities and meetings
**Meetings & Opportunities**: add an opportunity (stage, contact, service, owner, optional value)
or a meeting (date and time, time zone, contact, link or location, objective, preparation notes,
outcome). Nothing is synced with a calendar; confirming a meeting notifies the client in the app.

### 4.8 Daily update
**Publish daily update** on Today, or **Reports → Today's update** → **Draft today's update**.

- The draft is written for you **from today's records only**: *What we worked on* (prospects
  researched, batches published), *Outreach activity* (who was emailed or followed up), *Responses
  and opportunities* (replies by category, meetings confirmed) and *Decisions needed* (prospects
  still waiting for the client, or being revised). The client's decisions made today are listed under
  *What we worked on*, so a report only shows decisions as requested when something is waiting. Nothing is invented; a section with nothing recorded stays
  empty.
- Three optional fields are for you: **Observations · Blockers or decisions needed · Plan for the
  next working day.**
- **Recorded activity and title** (collapsed) lets you edit the drafted text. **Re-draft recorded
  activity** rewrites it from the latest records and keeps your three fields (save your edits first).
- The figures panel shows the metrics that will be stored. **Publish to client** freezes them with
  the report; later republishing creates a revision with a "what changed" note. Weekly summaries
  are still created under **Reports → Start a report**.

### 4.9 Qualification Review
**Qualification Review** (main menu) has four tabs:

- **Needs information**: every active prospect that cannot be published or contacted, grouped by
  state, with what is missing. Open one to go straight to its **Qualification** tab.
- **Legacy records**: records researched before verification records were kept (see below).
- **Rejected candidates**: the private log, filterable by campaign and reason. Permanent reasons
  (existing client, restricted competitor, suppressed contact) are marked *Do not research again*.
- **Bulk verification update**: a CSV of results for contacts already in the CRM. Columns: `email`,
  then `provider`, `provider_result`, `verified_at` (optional `status`, `reference`) and/or
  `eligibility_status`, `recipient_jurisdiction`, `basis`, `explanation`, `assessed_on` (optional
  `framework`). Each row applies only to contacts with exactly that address in the chosen campaign.
  Records are added to the history; re-importing the same file adds nothing.

A prospect's **Qualification** tab shows its readiness, the target-profile match and qualification
reasoning (editable), and for each address the verification history and eligibility assessments,
with **Record external verification** and **Record eligibility assessment**. A verification needs the
provider, the provider's result as reported, and when it was checked.

### 4.10 Legacy records
Records created before this upgrade are marked **Legacy research record**. Nothing about them was
deleted or changed: published versions, approvals, conversations, reports and meetings stay as they
were, and their earlier verification label is still shown to ProdDock. They are **not** treated as
verified, and the client sees *External verification not documented* for them.

To bring an older campaign up to date:

1. Open the campaign, tick **Adopt the ProdDock standard policy for this campaign**, set the freshness and review ages you
   want, and save (a new settings version).
2. Open **Qualification Review → Needs information** (filtered to that campaign). Approved prospects
   that are still to be contacted now show what is missing for outreach.
3. For each, record a verification result and an eligibility assessment on its **Qualification** tab,
   or import them all with **Bulk verification update**.
4. For a published prospect, publish the update so the client sees the new summary.

Campaigns that are not adopted keep their earlier rules; their readiness is shown for information only.

### 4.11 Settings (Super Admin)
**Users** (create, reset password, deactivate), **Audit log** (append-only), **Data & exports**
(CSV). Nothing is hard-deleted from the app: prospects and batches are archived and keep their
history. **Task overview** (secondary menu) is the older cross-workspace task list.

---

## 5. What the client sees (client portal)

The left menu only shows sections that have something in them. A brand-new workspace shows
"No campaign has been shared with you yet" until a campaign is set to **Active** and a batch is
published.

| Menu | What it shows | What the client can do |
|---|---|---|
| **Overview** | What needs their action, review progress, key numbers, latest report, recent activity, upcoming meetings | Jump to anything pending |
| **Review Centre** | Prospects waiting for a decision, and email drafts to approve | **Approve / Reject (with reason) / Request changes / Hold**, one at a time or in bulk. Keyboard shortcuts: `j`/`k` move, `x` select, `a` approve, `r` reject, `c` changes, `h` hold, `?` help |
| **All Prospects** | Every published prospect with filters; full dossier: research, how it meets the target profile, contacts with *External verification recorded* (result, provider, date, published or inferred, where published) and the *Documented outreach eligibility assessment*, evidence, rationale, score, versions | Comment, revisit a decision, export CSV (if enabled) |
| **Research Batches** | Each published batch with its **research assurance** summary (threshold met, verified contacts, eligibility documented, screening) and any client-facing research document | Print or save as PDF |
| **Outreach Activity** | Log of emails recorded as sent, and planned follow-ups | Read only |
| **Conversations** | Each prospect's emails and replies with ProdDock's interpretation (a recorded history, not an inbox) | Read; discuss on the prospect's page |
| **Opportunities and Meetings** | Opportunities and upcoming/past meetings | Comment on meetings |
| **Progress Reports** | Daily and weekly reports, revisions, PDF download | Comment |
| **Campaign Settings** | Targeting, exclusions, approach, scorecard, and settings history | Comment |
| **Notifications** | In-app alerts: new batch published, prospect revised, email draft to approve, report published, meeting confirmed, interested reply, ProdDock comments | — |

Client Viewers see the same pages without the decision buttons.

---

## 6. Demo: from a new client to the first daily update (about 10 minutes)

1. **Onboard the client.** **Clients → New client** (name, portal address, time zone). On the
   workspace, **People & access → Invite a new person** as *Client reviewer*; keep the one-time
   password. **Campaigns → New**: client, name, target market, daily target 30, approval
   *Required* → **Create campaign**, then add the scorecard.
2. **Import from Claude.** **Today → Import research → Copy instructions for Claude.** Paste the
   prompt into Claude with your research request. Paste the returned JSON into **Paste JSON from
   Claude → Validate and preview**. Fix any red errors in place, then **Import N prospects as
   drafts**.
3. **Publish all for approval.** **Review & publish batch**: look at the Check column, **Edit** or
   **Remove** anything flagged, **Preview client view**, then **Publish to client**. In a private
   window, sign in as the client and approve some prospects in the **Review Centre**.
4. **Bulk outreach.** After sending the emails from ProdDock's mailbox: **Outreach Desk → Ready →
   Select all → Record initial outreach**. Set the actual send time, sender and next follow-up date,
   check each message (or **Import messages**), then **Record for N**. When a reply arrives, press
   **Response** on that row.
5. **Publish the daily report.** **Today → Publish daily update → Draft today's update.** Read the
   drafted activity, add observations or tomorrow's plan if useful, **Save draft**, then **Publish to
   client**. As the client, check **Overview, Outreach Activity, Conversations and Progress Reports**:
   everything recorded is there, and internal notes are not.

Measured on the production build (local, 7 Dec 2026, driven through the browser by Claude): creating
the campaign, pasting and importing 30 prospects, and publishing the batch took **about 2 minutes**
end to end. A person reading each preview row will take longer.
On the server, importing 34 records takes under 1 second, publishing 31 about 25 ms, and recording
bulk outreach for 10 about 0.1 s. Reading Claude's research is not included.
