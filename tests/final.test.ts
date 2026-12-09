/**
 * Final production-readiness review (after 170fdcd): reproduction and regression tests.
 *
 * Every test asserts the required behaviour. Each was run first against 170fdcd; a failure there is
 * what makes an item a confirmed defect (see docs/REVIEW-FINDINGS.md, "Final review").
 *
 * Development data only: illustrative verification and eligibility records on sample prospects in
 * throwaway workspaces, removed at the end. Nothing contacts a provider or sends email.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toLocalInput } from "@/lib/format";
import { parseResearchJson, checkProspect, type TemplateInfo } from "@/lib/research/format";
import { previewReadiness } from "@/lib/research/readiness";
import { POLICY_DEFAULTS } from "@/lib/research/policy";
import type { Readiness } from "@/lib/research/verification";
import { session, sql, createTestUser, actAs, run, form, cleanup, trackOrg, asUser, RUN, uuid, type TestUser } from "./support/harness";

process.env.ALLOW_ILLUSTRATIVE_DATA = "1";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth")>();
  const need = () => {
    if (!session.user) throw new Error("No test user");
    return session.user;
  };
  return {
    ...real,
    getCurrentUser: async () => session.user,
    requireUser: async () => need(),
    requireStaff: async () => {
      const u = need();
      if (!u.isStaff) throw new Error("NEXT_REDIRECT;replace;/;307;");
      return u;
    },
    requireSuperAdmin: async () => {
      const u = need();
      if (!u.isSuperAdmin) throw new Error("NEXT_REDIRECT;replace;/admin?denied=1;307;");
      return u;
    },
  };
});

const { createClientWorkspace, saveMembership } = await import("@/server/actions/admin");
const { saveCampaign, saveScorecard } = await import("@/server/actions/campaigns");
const { publishBatch } = await import("@/server/actions/batches");
const { checkResearch, importResearch } = await import("@/server/actions/research-import");
const { recordDecision, decideMessage } = await import("@/server/actions/review");
const { recordOutreachEvent, saveEmailDraft, submitEmailDrafts } = await import("@/server/actions/outreach");
const { publishRevision } = await import("@/server/actions/prospects");
const { applyPolicyPatch } = await import("@/lib/research/policy-patch");

const TZ = "Europe/London";
const ILLUSTRATIVE = "ExampleVerify (illustrative)";
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const dayOnly = (d: number) => daysAgo(d).slice(0, 10);

let boss: TestUser;
let ops: TestUser;
let client: TestUser;
let WS = "";

// ---------------------------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------------------------
interface C {
  email: string;
  role?: string | null;
  v?: Partial<{ evidence: string | null; provider_reference: string | null; status: string; provider_result: string; verified_at: string; catch_all: boolean | null; risk_indicators: string[]; mailbox_status: string | null }>;
  e?: Partial<{ status: string; recipient_jurisdiction: string | null; sender_jurisdiction: string | null; conditions: string | null; assessed_on: string }> | null;
  primary?: boolean;
  /** null = a confirmed role with no source or date recorded. */
  roleSource?: string | null;
  /** null = no record of how the address was found. */
  discovery?: null;
}
function contact(c: C) {
  const domain = c.email.split("@")[1];
  return {
    name: null, job_title: "Club Director", department: "Management", email: c.email, primary: c.primary ?? true, email_type: "role_based",
    role_verification: c.role === null ? null : c.roleSource === null ? { status: c.role ?? "confirmed", source: null, checked_on: null } : { status: c.role ?? "confirmed", source: `https://${domain}/staff`, checked_on: today() },
    email_discovery: c.discovery === null ? null : { method: "published_source", source_url: `https://${domain}/contact`, source_type: "company website", discovered_on: today(), publication: "published", excerpt: null, notes: null },
    verifications: [{
      provider: ILLUSTRATIVE, provider_result: "deliverable", status: "valid", verified_at: new Date().toISOString(),
      provider_reference: "ILLUSTRATIVE", evidence: "Illustrative record. Not a real verification.", ...c.v,
    }],
    eligibility: c.e === null ? null : {
      recipient_jurisdiction: "United Kingdom", sender_jurisdiction: "India", framework: "UK PECR and UK GDPR (corporate subscriber)",
      status: "eligible", basis: "Legitimate interests; corporate address published for business enquiries",
      explanation: "Illustrative assessment.", source_urls: [`https://${domain}/contact`], evidence: "Illustrative.",
      assessed_on: today(), assessed_by: "Illustrative review test", conditions: null, review_by: null, unresolved_concerns: null,
      human_review_required: false, client_visible: true, ...c.e,
    },
  };
}
const orgName = (key: string) => `${createHash("sha256").update(key + RUN).digest("hex").slice(0, 14)} ${key}`;
const mail = (key: string, local = "office") => `${local}@${key.toLowerCase()}-${RUN}.example`;
function prospect(key: string, contacts: C[], extra: { country?: string; score?: number } = {}) {
  return {
    ref: key,
    organisation: { name: orgName(key), website: `https://${key.toLowerCase()}-${RUN}.example`, country: extra.country ?? "United Kingdom", city: "London" },
    opportunity: { project_name: `Programme ${key}`, details: `Youth programme (${key}).`, why_selected: `Competitive youth programme with touring history (${key}).` },
    qualification: { matches_target_profile: true, reasoning: `Competitive youth club (${key}).` },
    contacts: contacts.map(contact),
    sources: [{ title: `Club page ${key}`, url: `https://news.example/${RUN}/${key}`, published_on: "2026-11-20", accessed_on: today(), finding: "Programme confirmed.", reliability: "primary_source", visibility: "client" }],
    score: { total: extra.score ?? 8, max: 10, breakdown: [] },
    priority: "high", confidence: "medium",
  };
}
function file(prospects: unknown[]) {
  return JSON.stringify({
    schema_version: "2.0",
    research_run: { external_run_id: `review-${RUN}-${uuid().slice(0, 8)}`, research_date: today(), prepared_by: "Illustrative review test", illustrative: true },
    accepted_prospects: prospects,
  });
}
/** Imports and returns prospect ids by key, plus the batch and any rows held back or skipped. */
async function load(campaignId: string, prospects: ReturnType<typeof prospect>[]) {
  actAs(ops);
  const parsed = parseResearchJson(file(prospects));
  expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
  const check = await checkResearch({ workspaceId: WS, campaignId, prospects: parsed.prospects });
  expect(check.ok, check.error).toBe(true);
  const r = await importResearch({
    workspaceId: WS, campaignId, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: "review.json" },
    rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: true })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates,
  });
  expect(r.ok, r.error).toBe(true);
  const ids: Record<string, string> = {};
  for (const p of prospects) {
    const id = r.data!.imported.find((x) => x.name === orgName(p.ref))?.id;
    if (id) ids[p.ref] = id;
  }
  return { ids, batchId: r.data!.batchId, heldBack: r.data!.heldBack, skipped: r.data!.skipped, check: check.data! };
}
async function readiness(pid: string): Promise<Readiness> {
  return asUser(ops.id, async (tx) => (await tx<{ r: Readiness }[]>`select app.prospect_readiness(${pid}::uuid) as r`)[0]!.r);
}
async function setPolicy(campaignId: string, patch: Record<string, unknown>) {
  await sql`update campaigns set settings = jsonb_set(settings, '{qualification_policy}', (settings->'qualification_policy') || ${sql.json(patch as never)}::jsonb) where id = ${campaignId}`;
}
async function newCampaign(name: string, opts: { messageApproval?: boolean; threshold?: number } = {}) {
  actAs(ops);
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: WS, name, status: "active", approvalRequired: "true",
    messageApprovalRequired: opts.messageApproval ? "true" : "false", "s.client_timezone": TZ })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  const sc = await saveScorecard({ ok: false }, form({ campaignId: id, name: "Fit", threshold: String(opts.threshold ?? 6), criteria: JSON.stringify([{ label: "Fit", points: 5 }, { label: "Timing", points: 5 }]) }));
  expect(sc.ok, sc.error).toBe(true);
  return id;
}
/** Insert an eligibility assessment row directly (as the importer or manual form would). */
async function addAssessment(pid: string, email: string, a: { status: string; assessed_on: string; recorded_at?: string }) {
  await sql`insert into eligibility_assessments (workspace_id, prospect_id, email, recipient_jurisdiction, sender_jurisdiction, framework, status, basis,
      explanation, source_urls, assessed_on, assessed_by, origin, is_illustrative, recorded_at, dedupe_key)
    select p.workspace_id, p.id, ${email}, 'United Kingdom', 'India', 'UK PECR', ${a.status}, 'Legitimate interests', 'Illustrative.',
      array['https://example.com/contact'], ${a.assessed_on}::date, 'Illustrative', 'manual', true, ${a.recorded_at ?? new Date().toISOString()}::timestamptz, ${'test:' + uuid()}
    from prospects p where p.id = ${pid}`;
}

const C1 = { campaign: "" };
let WS2 = "";
let client2: TestUser;
beforeAll(async () => {
  boss = await createTestUser("super_admin", "Final Boss");
  ops = await createTestUser("operations", "Final Ops");
  client = await createTestUser("client", "Final Client");
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `Final ${RUN}`, slug: `final-${RUN}`, timezone: TZ })));
  WS = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${WS}`;
  trackOrg(w!.client_org_id);
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: ops.id, role: "operations", canPublish: "on", canDelete: "on" }))).error).toBeUndefined();
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: client.id, role: "client_reviewer" }))).error).toBeUndefined();
  C1.campaign = await newCampaign(`Final policy ${RUN}`);
  // A second, unrelated client workspace for the cross-workspace checks.
  client2 = await createTestUser("client", "Final Client Two");
  actAs(boss);
  const r2 = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `Final two ${RUN}`, slug: `final-two-${RUN}`, timezone: TZ })));
  WS2 = (r2 as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w2] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${WS2}`;
  trackOrg(w2!.client_org_id);
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS2, userId: client2.id, role: "client_reviewer" }))).error).toBeUndefined();
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

// =============================================================================================
// A. Approved email drafts
// =============================================================================================
describe("A. Approved email drafts", () => {
  const D = { campaign: "", pid: "", swap: "", space: "", bypass: "", bulk: "" };
  const A = () => mail("RACE", "director");
  const at = () => toLocalInput(new Date(Date.now() - 60_000), TZ);
  /** Submit a draft as staff and have the client approve it; returns its id. */
  async function approvedDraft(pid: string, body: string, opts: { contactId?: string; recipient?: string | null } = {}) {
    const [p] = await sql<{ workspace_id: string }[]>`select workspace_id from prospects where id = ${pid}`;
    const [row] = await asUser(ops.id, (tx) => tx<{ id: string }[]>`insert into outreach_drafts (prospect_id, workspace_id, contact_id, recipient_email, subject, body, status, version, created_by)
      values (${pid}, ${p!.workspace_id}, ${opts.contactId ?? null}, ${opts.recipient === undefined ? A() : opts.recipient}, 'Tour 2027', ${body}, 'draft',
              (select coalesce(max(version), 0) + 1 from outreach_drafts where prospect_id = ${pid}), ${ops.id}) returning id`);
    await asUser(ops.id, (tx) => tx`update outreach_drafts set status = 'submitted' where id = ${row!.id}`);
    actAs(client);
    const ok = await decideMessage({ ok: false }, form({ draftId: row!.id, decision: "approved", feedback: "" }));
    expect(ok.ok, ok.error).toBe(true);
    return row!.id;
  }
  const send = (pid: string, draftId: string, to: string, body: string) => {
    actAs(ops);
    return recordOutreachEvent({ ok: false }, form({ prospectId: pid, kind: "initial", occurredAt: at(), draftId, recipientEmail: to, subject: "Tour 2027", body }));
  };

  beforeAll(async () => {
    D.campaign = await newCampaign(`Final drafts ${RUN}`, { messageApproval: true });
    const { ids, batchId } = await load(D.campaign, [
      prospect("RACE", [{ email: A() }]),
      prospect("SWAP", [{ email: mail("SWAP", "director") }]),
      prospect("SPACE", [{ email: mail("SPACE", "director") }]),
      prospect("BYPASS", [{ email: mail("BYPASS", "director") }]),
      prospect("BULK", [{ email: mail("BULK", "director") }]),
    ]);
    Object.assign(D, { pid: ids.RACE!, swap: ids.SWAP!, space: ids.SPACE!, bypass: ids.BYPASS!, bulk: ids.BULK! });
    actAs(ops);
    expect((await publishBatch({ ok: false }, form({ id: batchId, confirm: "yes" }))).ok).toBe(true);
    actAs(client);
    expect((await recordDecision({ prospectIds: Object.values(ids), decision: "approved", confirmBulk: true })).ok).toBe(true);
  });

  it("A1: two simultaneous recordings cannot both use the same approved draft", async () => {
    const draft = await approvedDraft(D.pid, "Approved text.");
    const [r1, r2] = await Promise.all([send(D.pid, draft, A(), "Approved text."), send(D.pid, draft, A(), "Approved text.")]);
    expect([r1.ok, r2.ok].filter(Boolean).length, JSON.stringify([r1, r2])).toBe(1);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from outreach_events where draft_id = ${draft} and kind = 'initial'`;
    expect(n).toBe(1);
    const [d] = await sql<{ status: string }[]>`select status from outreach_drafts where id = ${draft}`;
    expect(d!.status).toBe("used");
  });

  it("A2: changing the contact's email after approval does not move the approval to the new address (recipient taken from the contact)", async () => {
    const old = mail("SWAP", "director");
    const [ct] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${D.swap} and email_normalized = ${old}`;
    const draft = await approvedDraft(D.swap!, "Approved text.", { contactId: ct!.id, recipient: null });
    const changed = mail("SWAP", "someone.else");
    await asUser(ops.id, (tx) => tx`update prospect_contacts set email = ${changed} where id = ${ct!.id}`);
    // The new address is verified and assessed, so only the approval itself is in question.
    await sql`insert into email_verifications (workspace_id, prospect_id, contact_id, email, provider, provider_result, status, verified_at, provider_reference, evidence, origin, is_illustrative, dedupe_key)
      select workspace_id, prospect_id, id, ${changed}, ${ILLUSTRATIVE}, 'deliverable', 'valid', now(), 'ILLUSTRATIVE', 'Illustrative.', 'manual', true, ${'test:' + uuid()} from prospect_contacts where id = ${ct!.id}`;
    await addAssessment(D.swap!, changed, { status: "eligible", assessed_on: today() });
    const r = await send(D.swap!, draft, changed, "Approved text.");
    expect(r.ok, "an approval for the old address must not cover the new one").toBe(false);
    expect(r.error).toMatch(/recipient/i);
  });

  it("A3: whitespace normalisation does not let the layout of an approved message change", async () => {
    const pid = D.space!;
    const to = mail("SPACE", "director");
    const draft = await approvedDraft(pid, "Dear team,\n\nPrices:\n- Option A\n- Option B\n\nRegards", { recipient: to });
    const merged = await send(pid, draft, to, "Dear team, Prices: - Option A - Option B Regards");
    expect(merged.ok, "line structure removed").toBe(false);
    // Line endings and trailing spaces from a mail client are not a change of content.
    const same = await send(pid, draft, to, "Dear team,  \r\n\r\nPrices:\r\n- Option A\r\n- Option B\r\n\r\nRegards\n");
    expect(same.ok, same.error).toBe(true);
  });

  it("A4: staff cannot set a draft's approval status directly in the database", async () => {
    const pid = D.bypass!;
    const to = mail("BYPASS", "director");
    const [p] = await sql<{ workspace_id: string }[]>`select workspace_id from prospects where id = ${pid}`;
    // Inserting a draft as already approved.
    await expect(asUser(ops.id, (tx) => tx`insert into outreach_drafts (prospect_id, workspace_id, recipient_email, subject, body, status, version)
      values (${pid}, ${p!.workspace_id}, ${to}, 'Tour 2027', 'Self-approved.', 'approved', 90)`)).rejects.toThrow();
    // Approving a submitted draft without the client.
    const [row] = await asUser(ops.id, (tx) => tx<{ id: string }[]>`insert into outreach_drafts (prospect_id, workspace_id, recipient_email, subject, body, status, version)
      values (${pid}, ${p!.workspace_id}, ${to}, 'Tour 2027', 'Self-approved.', 'draft', 91) returning id`);
    await asUser(ops.id, (tx) => tx`update outreach_drafts set status = 'submitted' where id = ${row!.id}`);
    await expect(asUser(ops.id, (tx) => tx`update outreach_drafts set status = 'approved' where id = ${row!.id}`)).rejects.toThrow();
    // Re-arming a used draft.
    const used = await approvedDraft(pid, "Approved once.", { recipient: to });
    expect((await send(pid, used, to, "Approved once.")).ok).toBe(true);
    await expect(asUser(ops.id, (tx) => tx`update outreach_drafts set status = 'approved' where id = ${used}`)).rejects.toThrow();
    const [d] = await sql<{ status: string }[]>`select status from outreach_drafts where id = ${used}`;
    expect(d!.status).toBe("used");
  });

  it("A5: submitting imported messages in bulk addresses each to the qualifying contact and refuses an address that is not a contact", async () => {
    const to = mail("BULK", "director");
    actAs(ops);
    const r = await submitEmailDrafts({ items: [
      { prospectId: D.bulk, recipientEmail: "", subject: "Tour 2027", body: "Bulk text." },
      { prospectId: D.bulk, recipientEmail: "someone@elsewhere.example", subject: "Tour 2027", body: "Wrong address." },
    ] });
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.submitted).toBe(1);
    expect(r.data!.failed.map((f) => f.reason)).toEqual(["That address is not a contact of this prospect."]);
    const drafts = await sql<{ id: string; status: string; recipient_email: string; contact_id: string | null; body: string }[]>`
      select id, status, recipient_email, contact_id, body from outreach_drafts where prospect_id = ${D.bulk} order by version`;
    expect(drafts.map((d) => [d.status, d.recipient_email, d.body])).toEqual([["submitted", to, "Bulk text."]]);
    expect(drafts[0]!.contact_id).not.toBeNull();
    // The client still decides; the approved draft is then usable once.
    actAs(client);
    expect((await decideMessage({ ok: false }, form({ draftId: drafts[0]!.id, decision: "approved", feedback: "" }))).ok).toBe(true);
    expect((await send(D.bulk, drafts[0]!.id, to, "Bulk text.")).ok).toBe(true);
    // A client cannot use the bulk submission.
    actAs(client);
    await expect(submitEmailDrafts({ items: [{ prospectId: D.bulk, recipientEmail: "", subject: "x", body: "y" }] })).rejects.toThrow();
  });
});

// =============================================================================================
// B. Evidence behind a qualifying contact, and assessment dates
// =============================================================================================
describe("B. Qualification evidence and dates", () => {
  const futureDay = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);

  it("B1: a confirmed role without a source and date, an address with no discovery record, or a 'valid' result with no evidence does not qualify", async () => {
    const rows = [
      prospect("EVOK", [{ email: mail("EVOK") }]),
      prospect("NOROLESRC", [{ email: mail("NOROLESRC"), roleSource: null }]),
      prospect("NODISC", [{ email: mail("NODISC"), discovery: null }]),
      prospect("NOEVID", [{ email: mail("NOEVID"), v: { evidence: null, provider_reference: null } }]),
    ];
    const { ids } = await load(C1.campaign, rows);
    expect((await readiness(ids.EVOK!)).publish_ok).toBe(true);
    for (const k of ["NOROLESRC", "NODISC", "NOEVID"]) expect((await readiness(ids[k]!)).publish_ok, k).toBe(false);
  });

  it("B2: a future-dated eligibility assessment cannot override the current one", async () => {
    const { ids } = await load(C1.campaign, [prospect("FUTURE", [{ email: mail("FUTURE") }])]);
    const pid = ids.FUTURE!;
    expect((await readiness(pid)).publish_ok).toBe(true);
    await addAssessment(pid, mail("FUTURE"), { status: "ineligible", assessed_on: today() });
    expect((await readiness(pid)).publish_ok).toBe(false);
    await addAssessment(pid, mail("FUTURE"), { status: "eligible", assessed_on: futureDay(400) });
    const r = await readiness(pid);
    expect(r.publish_ok, "a 2027+ 'eligible' must not hide today's 'ineligible'").toBe(false);
  });

  it("B3: the importer refuses a future-dated eligibility assessment", () => {
    const parsed = parseResearchJson(file([prospect("FUTIMP", [{ email: mail("FUTIMP"), e: { assessed_on: futureDay(30) } }])]));
    const issues = checkProspect(parsed.prospects[0]!, null);
    expect(issues.some((i) => i.level === "error" && /future/i.test(i.message))).toBe(true);
  });

  it("B4: the import preview agrees with the database check on every case above", async () => {
    const pol = POLICY_DEFAULTS;
    const cases = [
      prospect("PVOK", [{ email: mail("PVOK") }]),
      prospect("PVROLE", [{ email: mail("PVROLE"), role: "probable" }]),
      prospect("PVSRC", [{ email: mail("PVSRC"), roleSource: null }]),
      prospect("PVDISC", [{ email: mail("PVDISC"), discovery: null }]),
      prospect("PVEVID", [{ email: mail("PVEVID"), v: { evidence: null, provider_reference: null } }]),
      prospect("PVCATCH", [{ email: mail("PVCATCH"), v: { catch_all: true } }]),
      prospect("PVLOW", [{ email: mail("PVLOW") }], { score: 3 }),
      prospect("PVINEL", [{ email: mail("PVINEL"), e: { status: "ineligible" } }]),
    ];
    const parsed = parseResearchJson(file(cases));
    const tpl: TemplateInfo = { id: "x", max_score: 10, threshold: 6, criteria: [] };
    const preview = parsed.prospects.map((p) => previewReadiness(p, pol, tpl, null).accepted);
    const { ids } = await load(C1.campaign, cases);
    const db: boolean[] = [];
    for (const c of cases) db.push((await readiness(ids[c.ref]!)).publish_ok);
    expect(preview).toEqual(db);
    expect(db).toEqual([true, false, false, false, false, false, false, false]);
  });
});

// =============================================================================================
// C. Workspace isolation and what the client can read
// =============================================================================================
describe("C. Workspace isolation and client-facing data", () => {
  it("C1: attachments, exports and research context of another workspace are refused", async () => {
    const { GET: download } = await import("@/app/api/attachments/[id]/route");
    const { GET: exportCsv } = await import("@/app/api/export/[kind]/route");
    const { GET: context } = await import("@/app/api/research-context/[campaignId]/route");
    const { NextRequest } = await import("next/server");
    await sql`update workspaces set client_exports_enabled = true where id in (${WS}, ${WS2})`;
    const [camp2] = await sql<{ id: string }[]>`insert into campaigns (workspace_id, name, status) values (${WS2}, ${`Other ${RUN}`}, 'active') returning id`;
    const [b2] = await sql<{ id: string }[]>`insert into batches (workspace_id, campaign_id, title, research_date, status, published_at)
      values (${WS2}, ${camp2!.id}, 'Other batch', current_date, 'published', now()) returning id`;
    const [att] = await sql<{ id: string }[]>`insert into attachments (workspace_id, batch_id, storage_path, filename, client_visible, document_type)
      values (${WS2}, ${b2!.id}, ${`${WS2}/private-${RUN}.pdf`}, 'private.pdf', true, 'client_research_document') returning id`;
    for (const u of [ops, client]) {
      actAs(u);
      const d = await download(new Request("http://t/"), { params: Promise.resolve({ id: att!.id }) });
      expect(d.status, `${u.role} download`).toBe(404);
      const e = await exportCsv(new NextRequest(`http://t/api/export/prospects?workspace=${WS2}`), { params: Promise.resolve({ kind: "prospects" }) });
      expect(e.status, `${u.role} export`).toBe(404);
      const c = await context(new NextRequest(`http://t/api/research-context/${camp2!.id}?format=json`), { params: Promise.resolve({ campaignId: camp2!.id }) });
      expect([403, 404], `${u.role} context`).toContain(c.status);
    }
    // Control: the same file is visible to its own client (a published, client-facing batch document).
    const own = await asUser(client2.id, (tx) => tx`select id from attachments where id = ${att!.id}`);
    expect(own.length).toBe(1);
  });

  it("C2: internal notes, private evidence, QC and rejected candidates never reach the client", async () => {
    const S = `SENTINEL${RUN}`;
    const p = prospect("LEAK", [{ email: mail("LEAK"), v: { evidence: `${S}-VERIFICATION`, provider_reference: `${S}-REF` }, e: { conditions: null } }]);
    const leak = {
      ...p, internal_notes: `${S}-NOTE`,
      sources: [...p.sources, { title: `${S}-SOURCE`, url: `https://private.example/${RUN}`, accessed_on: today(), finding: `${S}-FINDING`, reliability: "secondary_source", visibility: "internal" }],
      contacts: p.contacts.map((c) => ({ ...c, eligibility: { ...c.eligibility!, client_visible: false, explanation: `${S}-ELIGIBILITY`, evidence: `${S}-ELIG-EVIDENCE` } })),
    };
    const raw = JSON.stringify({
      schema_version: "2.0",
      research_run: { external_run_id: `final-${RUN}-leak`, research_date: today(), prepared_by: "Illustrative", illustrative: true },
      accepted_prospects: [leak],
      internal_quality_control: { summary: { notes: `${S}-QC` }, excluded_candidates: [{ organisation: `${S} Rejected Org`, category: "other", explanation: `${S}-CANDIDATE` }] },
    });
    const camp = await newCampaign(`Final leak ${RUN}`);
    actAs(ops);
    const parsed = parseResearchJson(raw);
    const r = await importResearch({ workspaceId: WS, campaignId: camp, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: "leak.json" },
      rows: parsed.prospects.map((x) => ({ prospect: x, allowFlagged: true })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates });
    expect(r.ok, r.error).toBe(true);
    const pid = r.data!.imported[0]!.id;
    const rd = await readiness(pid);
    expect(rd.publish_ok, rd.reason ?? "").toBe(true);
    // Internal data really is stored, so the absence below means it is filtered, not lost.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from research_candidates where organisation_name like ${S + "%"}`;
    expect(n).toBe(1);
    const pub = await publishBatch({ ok: false }, form({ id: r.data!.batchId, confirm: "yes" }));
    expect(pub.ok, pub.error).toBe(true);

    const seen = await asUser(client.id, async (tx) => JSON.stringify([
      await tx`select * from client_prospects where workspace_id = ${WS}`,
      await tx`select * from prospect_versions where workspace_id = ${WS}`,
      await tx`select * from batches where workspace_id = ${WS}`,
      await tx`select * from client_activity where workspace_id = ${WS}`,
    ]));
    expect(seen).toContain(orgName("LEAK"));
    expect(seen).not.toContain(S);
    // The tables holding internal material return nothing to a client.
    for (const t of ["prospects", "prospect_internal", "prospect_evidence", "prospect_contacts", "email_verifications", "eligibility_assessments", "import_runs", "research_candidates", "outreach_events", "audit_events", "exclusions", "score_assessments"]) {
      const rows = await asUser(client.id, (tx) => tx.unsafe(`select * from public.${t}`)).catch(() => []);
      expect(JSON.stringify(rows), t).not.toContain(S);
      expect((rows as unknown[]).length, t).toBe(0);
    }
    const { GET: exportCsv } = await import("@/app/api/export/[kind]/route");
    const { NextRequest } = await import("next/server");
    actAs(client);
    for (const kind of ["prospects", "outreach", "decisions"]) {
      const res = await exportCsv(new NextRequest(`http://t/api/export/${kind}?workspace=${WS}`), { params: Promise.resolve({ kind }) });
      expect(await res.text(), kind).not.toContain(S);
    }
  });
});

// =============================================================================================
// D. Repeated and concurrent imports
// =============================================================================================
describe("D. Repeated and concurrent research imports", () => {
  const keys = ["CONA", "CONB", "CONC", "COND", "CONE", "CONF"];
  const input = (raw: string, submissionKey: string) => {
    const parsed = parseResearchJson(raw);
    return { workspaceId: WS, campaignId: C1.campaign, batchId: null, researchDate: null, submissionKey, source: { kind: "json" as const, filename: "con.json" },
      rows: parsed.prospects.map((x) => ({ prospect: x, allowFlagged: false })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates };
  };

  it("D1: the same file imported twice at once creates each record once, with no partial rows left behind", async () => {
    const raw = file(keys.map((k) => prospect(k, [{ email: mail(k) }])));
    actAs(ops);
    const [a, b] = await Promise.all([importResearch(input(raw, uuid())), importResearch(input(raw, uuid()))]);
    expect(a.ok, a.error).toBe(true);
    expect(b.ok, b.error).toBe(true);
    expect(a.data!.imported.length + b.data!.imported.length).toBe(keys.length);
    for (const k of keys) {
      const [x] = await sql<{ p: number; c: number; v: number; e: number }[]>`
        select (select count(*)::int from prospects where organisation_name = ${orgName(k)}) as p,
               (select count(*)::int from prospect_contacts where email_normalized = ${mail(k)}) as c,
               (select count(*)::int from email_verifications where email_normalized = ${mail(k)}) as v,
               (select count(*)::int from eligibility_assessments where email_normalized = ${mail(k)}) as e`;
      expect(x, k).toEqual({ p: 1, c: 1, v: 1, e: 1 });
    }
    // Importing it again later adds nothing.
    const again = await importResearch(input(raw, uuid()));
    expect(again.ok, again.error).toBe(true);
    expect(again.data!.imported.length).toBe(0);
    expect(again.data!.skipped.length).toBe(keys.length);
  });

  it("D2: a double-submitted import (same submission) is processed once", async () => {
    const raw = file([prospect("DUPSUB", [{ email: mail("DUPSUB") }])]);
    const key = uuid();
    actAs(ops);
    const [a, b] = await Promise.all([importResearch(input(raw, key)), importResearch(input(raw, key))]);
    expect(a.ok && b.ok, `${a.error} ${b.error}`).toBe(true);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from import_runs where submission_key = ${key}`;
    expect(n).toBe(1);
    const [{ p }] = await sql<{ p: number }[]>`select count(*)::int as p from prospects where organisation_name = ${orgName("DUPSUB")}`;
    expect(p).toBe(1);
  });
});

// =============================================================================================
// K. Research kit
// =============================================================================================
describe("K. Research kit", () => {
  type S = { type?: string | string[]; properties?: Record<string, S>; required?: string[]; additionalProperties?: boolean; items?: S; anyOf?: S[]; enum?: unknown[] };
  /** Every key in the value is defined by the schema, every required key is present and enum values are allowed. */
  function conforms(v: unknown, s: S, path: string, out: string[]) {
    if (s.anyOf) {
      const ok = s.anyOf.some((alt) => { const o: string[] = []; conforms(v, alt, path, o); return o.length === 0; });
      if (!ok) out.push(`${path}: matches no alternative`);
      return;
    }
    if (v === null) return;
    if (s.enum && !s.enum.includes(v)) out.push(`${path}: ${JSON.stringify(v)} not allowed`);
    if (Array.isArray(v) && s.items) v.forEach((x, i) => conforms(x, s.items!, `${path}[${i}]`, out));
    if (v && typeof v === "object" && !Array.isArray(v) && s.properties) {
      for (const k of s.required ?? []) if (!(k in (v as object))) out.push(`${path}.${k}: required`);
      for (const [k, x] of Object.entries(v as object)) {
        if (!s.properties[k]) { if (s.additionalProperties === false) out.push(`${path}.${k}: not in schema`); continue; }
        conforms(x, s.properties[k]!, `${path}.${k}`, out);
      }
    }
  }

  it("K1: the downloadable example conforms to the downloadable schema and every evidence field the checks need is in both", async () => {
    const { EXAMPLE_RESEARCH, RESEARCH_JSON_SCHEMA } = await import("@/lib/research/claude-kit");
    const out: string[] = [];
    conforms(EXAMPLE_RESEARCH, RESEARCH_JSON_SCHEMA as unknown as S, "$", out);
    expect(out).toEqual([]);
    const c = EXAMPLE_RESEARCH.accepted_prospects[0]!.contacts[0]!;
    expect(c.role_verification).toMatchObject({ status: "confirmed" });
    expect(c.role_verification!.source && c.role_verification!.checked_on).toBeTruthy();
    expect(c.email_discovery!.method).toBeTruthy();
    expect(c.verifications[0]!.provider_reference || c.verifications[0]!.evidence).toBeTruthy();
  });

  it("K2: the generic instructions defer to the campaign context; the campaign prompt carries the campaign's own policy", async () => {
    const { claudeInstructions } = await import("@/lib/research/claude-kit");
    const { buildResearchContext, contextPrompt } = await import("@/server/research-context");
    const generic = claudeInstructions();
    expect(generic).toMatch(/research context JSON supplied with them is authoritative/);
    expect(generic).not.toMatch(/has not adopted the qualification policy/);
    expect(generic).not.toMatch(/No scorecard is set for this campaign/);
    const camp = await newCampaign(`Final kit ${RUN}`);
    await setPolicy(camp, { permitted_countries: ["United Kingdom"], paused_countries: ["Ireland"], verification_max_age_days: 14 });
    const ctx = await asUser(ops.id, (tx) => buildResearchContext(tx as never, camp, { history: true }));
    expect(ctx!.qualification_policy).toMatchObject({ adopted: true, permitted_countries: ["United Kingdom"], paused_countries: ["Ireland"], verification_max_age_days: 14 });
    expect(ctx!.scoring.threshold).toBe(6);
    const prompt = contextPrompt(ctx!);
    expect(prompt).toMatch(/new prospects only from United Kingdom/);
    expect(prompt).toMatch(/Paused for new research: Ireland/);
    expect(prompt).toMatch(/14/);
    expect(prompt).not.toMatch(/research context JSON supplied with them is authoritative/);
  });
});
