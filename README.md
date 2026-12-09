# ProdDock Workspace — Client Outreach Portal

A private, multi-client web app where **ProdDock** records its prospect research and outreach work
by hand, and **each client** reviews, approves and follows it.

- **How to use it** (what to enter where, the daily workflow, what clients see):
  **[docs/USER-GUIDE.md](docs/USER-GUIDE.md)**
- This README covers how it is built, how to run it, deploy it, and onboard people.

---

## What was built

| Area | Admin side (`/admin`) | Client portal (`/c/<workspace>`) |
|---|---|---|
| Workspaces & people | Clients, workspaces, accounts with temporary passwords, roles, per-workspace Publish/Archive rights, exclusion list | Workspace switcher if a person belongs to several |
| Campaigns | Campaign settings (targeting, exclusions, approach, rhythm, success), versioned; scorecards, versioned | Campaign Settings page with history and comments |
| Research | **Import Research**: paste Claude's JSON (copyable prompt and schema), or upload JSON / CSV / XLSX / PDF / DOCX / TXT / MD; validate, edit in a preview, import as drafts into today's batch, idempotent, with import history. **Quick add** (only the name required) and the full prospect form; duplicate and exclusion checks; duplicate/print/archive | All Prospects with full dossier and version history |
| Batches | Today's draft batch created automatically; pre-publish checks per prospect with in-place edit; one-step publish with one grouped client notification; supplements; revisions | Batch pages with summary, questions and feedback |
| Qualification | Per-campaign **Qualification & Outreach Policy** (versioned); external verification records and documented eligibility assessments per address (append-only history); server-derived readiness; Gate A at publication, Gate B before outreach; **Qualification Review** (needs information, legacy records, private rejected-candidate log, bulk verification CSV); research context export (JSON / Markdown / prompt); QC reports stored per import; batch assurance summary; protected suppressions; hard-bounce handling | Verification and eligibility summary on each prospect; research assurance summary on each batch |
| Review | Client Approvals overview and discussions | Review Centre: approve / reject / request changes / hold, bulk actions, keyboard shortcuts, email-draft approval |
| Outreach | Outreach Desk: bulk record initial / follow-up / next follow-up date / scheduled / delivery failed / pause with shared fields and a per-prospect message; message import (JSON/CSV) with matching; quick response per row; drafts and client draft approval; blocking rules | Outreach Activity log and planned follow-ups |
| Replies | Responses with category, interpretation and next action; unsubscribe → do-not-contact | Conversations (recorded history) |
| Pipeline | Opportunities and meetings | Opportunities and Meetings with discussion |
| Reporting | Today's daily update drafted from recorded activity plus three optional narrative fields; weekly reports; metrics frozen at publish, revisions, PDF; analytics | Progress Reports, PDF download, Analytics |
| Control | **Today** page (daily figures, queues, one-click actions, getting-started checklist), contextual help on key pages, Task overview, notifications, audit log (append-only), CSV exports, settings | Notifications, CSV exports (if enabled) |

**Deliberately not built** (per the brief): automated lead generation, AI research inside the app (research is done in Claude separately and pasted in; the app calls no AI service), scraping, contact
enrichment, automated scoring, Gmail/Outlook/SMTP/IMAP, any email sending, warm-up, tracking
pixels, sequences, calendar or CRM integrations, chatbots, billing. The app never sends an email
and has no "Send" button. Outreach is sent from ProdDock's own mailbox and recorded here.

### How it is built

- **Next.js 16** (App Router, server components, server actions) + **React 19** + **Tailwind CSS v4**
- **Supabase**: Postgres 17 for data, Supabase Auth for sign-in, Supabase Storage for attachments
- **postgres.js** for database access from the server. Every request runs as the signed-in user
  (`set local role authenticated` plus that user's JWT claims), so **row-level security applies to
  every query**. Workflow steps such as publish, decide and record run as checked database
  functions in the `app` schema.
- **zod** validation, **@react-pdf/renderer** for report PDFs, **vitest** for tests

### Security model (enforced in the database, not only hidden in the UI)

- Every table has row-level security. Client users can read only their own workspace, and only
  *published* snapshots. Internal tables and internal comments are unreadable to clients.
- Clients read prospects through client-safe views that exclude internal notes, QA status and
  researcher assignments. Exports and the PDF route use the same views.
- The audit log is append-only: the database refuses updates and deletes.
- Service credentials (`SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`) are server-only and never
  sent to the browser. No mailbox credentials are stored anywhere.
- Public sign-up is disabled. Accounts are created by a Super Admin with a temporary password
  that must be changed at first sign-in.
- Security headers (frame-deny, nosniff, HSTS, referrer policy) and rate limits on exports,
  downloads and PDFs.

### Project layout

```
src/app/admin/…        admin pages (Headquarters, Clients, Campaigns, Prospects, Batches, …)
src/app/c/[slug]/…     client portal pages
src/app/api/…          CSV export, report PDF, attachment download
src/server/actions/…   server actions (all writes)
src/server/…           queries, portal helpers, PDF rendering
src/lib/…              auth, db, schemas, labels, formatting, CSV
src/proxy.ts           session refresh and sign-in redirect
supabase/migrations/   schema, security (RLS), workflow functions, storage, hardening, analytics
scripts/               admin bootstrap, local test logins, development seed
tests/                 end-to-end scenario tests (A–L) and unit tests
docs/USER-GUIDE.md     how to use the app
docs/RESEARCH-FORMAT.md  schema 2.0 (and v1): research instructions, JSON schema, example, context export, import rules
```

---

## Run it locally

**Needs:** Node.js 20.9+ and Docker Desktop (running).

```bash
npm install
```

```bash
npx supabase start
```

`supabase start` prints the local URL and keys. Copy `.env.example` to `.env.local` and fill it:

| Variable | Local value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the *anon / publishable* key printed by `supabase start` |
| `SUPABASE_SERVICE_ROLE_KEY` | the *service_role / secret* key printed by `supabase start` (server-only) |
| `DATABASE_URL` | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| `APP_URL` | `http://localhost:3150` |
| `ALLOW_SAMPLE_SEED` | `false` (keep it false; see below) |
| `ALLOW_ILLUSTRATIVE_DATA` | unset. Set to `1` only in development to import research files marked `"illustrative": true` (the example file and the tests). Never in production. |

Apply the migrations (first time, or to start from an empty database):

```bash
npx supabase db reset
```

Create your first admin, then start the app:

```bash
npm run admin:create -- --email you@example.com --name "ProdDock Team"
```

```bash
npm run dev
```

Open http://localhost:3150. For a production build on your machine, use `npm run build` and then
`npm start` (port 3151).

**Optional test logins** (local only): `npm run test-logins` creates `admin@proddock.test` and
`client@example-tours.test` (Client Reviewer on an empty *Example Tours* workspace), using the
password in `scripts/seed-accounts.ts`. It creates no sample data.

**Sample data:** `npm run db:seed` loads two clearly labelled sample workspaces. It refuses to run
unless `ALLOW_SAMPLE_SEED=true` and the database is local. The current local database has had all
sample data removed.

### Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3150 |
| `npm run build` / `npm start` | Production build / serve on port 3151 |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Scenario and unit tests (see below) |
| `npm run admin:create -- --email … --name …` | Create a Super Admin (prints a one-time temporary password) |
| `npm run test-logins` | Local test logins, no sample data |
| `npx supabase db reset` | Rebuild the local database from migrations (**deletes all local data**) |

---

## Deploy (Supabase cloud + Vercel)

`vercel.json` pins the server functions to London (`lhr1`); put the Supabase project in the same region
(or change both) so every database round trip stays short.

1. **Supabase project**: create one at supabase.com, in a region near your clients.
   - Link and push the schema: `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
   - **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up". Keep
     email + password on. Set the minimum password length to 12.
   - **Authentication → URL Configuration**: set the Site URL to your app URL.
   - The `attachments` storage bucket is created by the migrations and is private.
2. **Vercel project**: import the repository and set the environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`: from Supabase → Project Settings → API
   - `SUPABASE_SERVICE_ROLE_KEY`: same page, secret key. Mark it **sensitive**.
   - `DATABASE_URL`: Supabase → Connect → **Transaction pooler** connection string (port 6543), with the
     database password filled in. Mark it **sensitive**. Push migrations through the same host on port
     5432 (session mode): `npx supabase db push --db-url <same URL with :5432>`.
   - `DATABASE_POOL_SIZE`: `2` (serverless functions each keep a small pool)
   - `APP_URL`: your production URL, e.g. `https://app.proddock.cloud`
   - `ALLOW_SAMPLE_SEED`: `false`
   - `ALLOW_ILLUSTRATIVE_DATA`: leave unset
3. Deploy, then **bootstrap the first admin** against production from your machine. Put the
   production values in your shell environment or a temporary `.env.local`, then run:
   ```bash
   npm run admin:create -- --email you@yourcompany.com --name "ProdDock Team"
   ```
   Sign in, choose a new password, and remove the production values from your machine.
4. Never run `npm run db:seed` or `npm run test-logins` against production. Both refuse a
   non-local database. Production starts empty.

---

## Bootstrapping admins and onboarding a client

1. **First Super Admin**: `npm run admin:create` (above). Further ProdDock staff: **Settings →
   Users → Create an account** (account type *ProdDock operations* or *super admin*).
2. **New client and their logins**: **Clients → New client**. One form creates the organisation,
   its private portal (`/c/<portal-address>`) and a login for each client person (name, email,
   password typed or generated, *Reviewer* or *Viewer*). The portal link and passwords are shown
   once after saving. Then **New campaign** (set it **Active** when ready), optionally a scorecard
   and exclusion list.
3. **More client people later**: on the workspace, **People & access → Invite a new person**.
4. Use **Preview client portal** to check what they will see before sharing the link
   `https://<your-domain>/c/<portal-address>`.

5. **Reviewed policy changes from the command line** (e.g. adopting the standard policy on an older
   campaign): `npx tsx scripts/campaign-policy.ts --campaign <id> --as <staff email> --patch <file.json>
   --note "Why" [--expect-version N]` prints the before/after policy; add `--apply` to record it as a new
   settings version with the change author and an audit event. It targets whichever database
   `DATABASE_URL` points to.

Full step-by-step instructions: [docs/USER-GUIDE.md](docs/USER-GUIDE.md). The research format,
the exact Claude prompt and the JSON schema: [docs/RESEARCH-FORMAT.md](docs/RESEARCH-FORMAT.md).

---

## Tests and checks

Results from the latest run, against the production build (`npm run build`, served on port 3151):

| Check | Result |
|---|---|
| `npm run typecheck` | Passes, no errors |
| `npm run lint` | Passes, no errors or warnings |
| `npm run build` | Succeeds |
| `npm test` | **99 of 99 passed, none skipped**: scenario tests (Scenarios A–L), import and admin-workflow tests, unit tests, 20 qualification tests covering the 24 required acceptance scenarios, 21 review regression tests (`tests/review.test.ts`) and 15 final-review regression tests (`tests/final.test.ts`); see `docs/REVIEW-FINDINGS.md` |

The scenario tests run the app's real server actions against the local database with row-level
security on, as generated test users, and delete everything they create. They cover:
- setting up workspaces and publishing a 15-prospect batch
- client approve, reject and request-changes decisions
- revisions and renewed approval
- recorded outreach, and a check that no email-sending code exists
- positive replies, meetings and metrics
- report publishing
- cross-workspace denial for pages, the REST API and exports
- internal-note isolation
- blocking outreach to rejected or excluded prospects
- concurrent edits
- mobile review markup
- data persisting across sessions

The import and admin-workflow tests (`tests/import.test.ts`) cover: a 34-record JSON import (30
complete records, several contacts and sources, missing information, an invalid score, a duplicate
inside the file, an exclusion-list match) into today's draft batch; partial-point scores kept as an
overall score; idempotent retries; formula and unsafe-link rejection; cross-workspace import denial;
editing before publishing; one grouped notification on publish; internal notes absent from published
versions; client approval; bulk outreach with per-prospect messages and message matching; a reply;
the auto-drafted daily report and its stored metrics; campaign duplication; Quick Add with only a
name; and two real prospect-pack PDFs read locally, when their paths are set in `TEST_PACK_PDF` and
`TEST_LINKED_PACK_PDF` (skipped otherwise; client documents are never stored in the repo).

The qualification tests (`tests/qualification.test.ts`) cover the 24 acceptance scenarios of the
qualification, verification and compliance upgrade with illustrative records only (marked
`illustrative`, on sample prospects, imported with `ALLOW_ILLUSTRATIVE_DATA=1` set inside the test):
invalid, unassessed, catch-all, inferred-where-forbidden and mixed-address prospects held back; a
verified role-based address accepted; publication blocked by Gate A and "set aside"; assurance stored
at publish; outreach readiness after approval; staleness and re-verification; opt-out suppression
(contact level, protected from deletion and re-import); idempotent re-import; rejected candidates and
QC data kept from the client (including the CSV export and client pages over HTTP); legacy records not
shown as verified and approvals kept when a policy is adopted; 30 complete records imported with no
manual entry; the research context export; cross-workspace denial; audited exceptions; unsupported
provider results; hard bounces; bulk verification CSV; and a check that no email-sending code exists.

HTTP-level checks run only when the app is up. To run them:

```bash
TEST_APP_URL=http://localhost:3151 npm test
```

They refuse to run against a non-local database.

Manual review was done on desktop for the main admin and client pages. **The mobile layout has
not been reviewed visually yet**: only its markup is checked by the tests.

---

## Known limitations

- **Rate limits are in memory**, per server instance. On several serverless instances they are
  approximate. Use a shared store such as Redis if strict limits are needed.
- **Due-date notifications** (follow-ups due, hold dates reached) are generated when someone opens
  a page, not by a background job. Nothing is emailed, and alerts are in-app only.
- **"Mark all as read"** in notifications applies across all of a person's workspaces.
- **Not deployed yet**: no production environment has been set up or tested.
- **Mobile**: not reviewed visually yet (see Tests above).
- **Password reset** is admin-issued (a temporary password). There is no self-service "forgot
  password" email, by design, because the app sends no email.
- **Attachments** are limited to 10 MB per file.
- **Document import (PDF, DOCX, TXT, Markdown) is template-based, not general extraction.** It reads
  text locally (no AI, nothing leaves the server) and recognises two layouts: the ProdDock prospect
  pack (numbered headers like `1 County Group 7/9` followed by labelled fields) and Markdown-style documents with a `## Organisation` heading per prospect followed by labelled
  lines (`Website:`, `Contact:`, `Why selected:`, `Sources:` …). Anything else is not guessed: the extracted text is shown so it can be corrected, or
  the research can be pasted as JSON. Specifically:
  - **Scanned or image-only PDFs** have no text to read; there is no OCR. Use JSON.
  - **Tables, columns and text boxes** in PDFs and DOCX may come out in reading order that does not
    match the layout.
  - **A field that continues onto the next page** is cut at the page break and flagged, because the
    reader does not join text across pages.
  - **Scores in documents** are read as overall scores (e.g. 7/9); per-criterion breakdowns are not
    reconstructed from prose.
  - Emails are taken only where printed; nothing is inferred from names or domains.
  - Limits: 10 MB per file, 200 PDF pages, 500 prospects or spreadsheet rows per import.
- **Spreadsheets** carry at most three contacts and three sources per row, one verification and one
  eligibility assessment (first contact only), and no findings, per-criterion justifications,
  verification history, internal sources or QC report. Use the 2.0 JSON for complete records.
- **Verification and eligibility are recorded, not performed.** The CRM never contacts a verification
  provider and stores no provider keys; it checks that what the external research recorded is
  complete, current and attached to the right address. Eligibility assessments are ProdDock's
  documented reasoning, not a legal determination.
- **Readiness is derived on request** (`app.prospect_readiness`) and the Today and Qualification
  Review pages compute it per prospect. Very large campaigns (thousands of active prospects) may make
  those pages slower; there is no background job.
- **Document import does not read verification or eligibility** from PDF or Word text. Import the
  structured JSON that accompanies a research PDF and attach the PDF to the batch.
- **Scorecard criteria are met or not met.** A breakdown with partial points (2 of 3) is kept as an
  overall score with the breakdown in the score note.
- **Outreach message import** only matches prospects shown in the current Outreach Desk view and
  filter.
