/**
 * Independent technical review (after a561aa3): reproduction and regression tests.
 *
 * Every test asserts the required behaviour. Each was run first against a561aa3 to reproduce the
 * reported issue (see docs/REVIEW-FINDINGS.md for which failed there), then kept as a regression test.
 *
 * Development data only: illustrative verification and eligibility records on sample prospects in
 * throwaway workspaces, removed at the end. Nothing contacts a provider or sends email.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toLocalInput } from "@/lib/format";
import { parseResearchJson } from "@/lib/research/format";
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
const { recordOutreachEvent, saveEmailDraft } = await import("@/server/actions/outreach");
const { publishRevision } = await import("@/server/actions/prospects");
const { applyPolicyPatch } = await import("@/lib/research/policy-patch");

const TZ = "Europe/London";
const ILLUSTRATIVE = "ExampleVerify (illustrative)";
/**
 * A verification time later than the one the import stamped (host clock), so "the newest record" does not
 * depend on the database clock agreeing with the host's (a local Docker VM clock can drift).
 */
const newer = () => new Date(Date.now() + 5_000).toISOString();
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
  v?: Partial<{ status: string; provider_result: string; verified_at: string; catch_all: boolean | null; risk_indicators: string[]; mailbox_status: string | null }>;
  e?: Partial<{ status: string; recipient_jurisdiction: string | null; sender_jurisdiction: string | null; conditions: string | null; assessed_on: string }> | null;
  primary?: boolean;
}
function contact(c: C) {
  const domain = c.email.split("@")[1];
  return {
    name: null, job_title: "Club Director", department: "Management", email: c.email, primary: c.primary ?? true, email_type: "role_based",
    role_verification: c.role === null ? null : { status: c.role ?? "confirmed", source: `https://${domain}/staff`, checked_on: today() },
    email_discovery: { method: "published_source", source_url: `https://${domain}/contact`, source_type: "company website", discovered_on: today(), publication: "published", excerpt: null, notes: null },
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
beforeAll(async () => {
  boss = await createTestUser("super_admin", "Review Boss");
  ops = await createTestUser("operations", "Review Ops");
  client = await createTestUser("client", "Review Client");
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `Review ${RUN}`, slug: `review-${RUN}`, timezone: TZ })));
  WS = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${WS}`;
  trackOrg(w!.client_org_id);
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: ops.id, role: "operations", canPublish: "on", canDelete: "on" }))).error).toBeUndefined();
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: client.id, role: "client_reviewer" }))).error).toBeUndefined();
  C1.campaign = await newCampaign(`Review policy ${RUN}`);
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

// =============================================================================================
// 1. Qualification enforcement
// =============================================================================================
describe("1. Qualification enforcement", () => {
  it("1a: a contact without a confirmed current role does not qualify (unconfirmed, probable or not recorded)", async () => {
    const { ids } = await load(C1.campaign, [
      prospect("ROLEOK", [{ email: mail("ROLEOK") }]),
      prospect("ROLEUNC", [{ email: mail("ROLEUNC"), role: "unconfirmed" }]),
      prospect("ROLEPRB", [{ email: mail("ROLEPRB"), role: "probable" }]),
      prospect("ROLENUL", [{ email: mail("ROLENUL"), role: null }]),
    ]);
    expect((await readiness(ids.ROLEOK!)).publish_ok).toBe(true);
    for (const k of ["ROLEUNC", "ROLEPRB", "ROLENUL"]) {
      const r = await readiness(ids[k]!);
      expect(r.publish_ok, k).toBe(false);
      expect(r.state, k).toBe("contact_unavailable");
      expect(r.reason, k).toMatch(/current role/i);
    }
  });

  it("1b: the recipient jurisdiction must be one the campaign permits", async () => {
    const camp = await newCampaign(`Review juris ${RUN}`);
    await setPolicy(camp, { recipient_jurisdictions: ["United States"] });
    const { ids } = await load(camp, [
      prospect("JUROK", [{ email: mail("JUROK"), e: { recipient_jurisdiction: "United States" } }], { country: "United States" }),
      prospect("JURBAD", [{ email: mail("JURBAD"), e: { recipient_jurisdiction: "Canada" } }], { country: "Canada" }),
    ]);
    expect((await readiness(ids.JUROK!)).publish_ok).toBe(true);
    const bad = await readiness(ids.JURBAD!);
    expect(bad.publish_ok).toBe(false);
    expect(bad.reason).toMatch(/jurisdiction/i);
  });

  it("1c: the sender jurisdiction of the assessment must match the campaign's sender jurisdiction", async () => {
    const camp = await newCampaign(`Review sender ${RUN}`);
    await setPolicy(camp, { sender_jurisdiction: "United Kingdom" });
    const { ids } = await load(camp, [
      prospect("SNDOK", [{ email: mail("SNDOK"), e: { sender_jurisdiction: "United Kingdom" } }]),
      prospect("SNDBAD", [{ email: mail("SNDBAD"), e: { sender_jurisdiction: "India" } }]),
      prospect("SNDNUL", [{ email: mail("SNDNUL"), e: { sender_jurisdiction: null } }]),
    ]);
    expect((await readiness(ids.SNDOK!)).publish_ok).toBe(true);
    for (const k of ["SNDBAD", "SNDNUL"]) {
      const r = await readiness(ids[k]!);
      expect(r.publish_ok, k).toBe(false);
      expect(r.reason, k).toMatch(/sender jurisdiction/i);
    }
  });

  it("1d: conditional assessments block; conditions on an eligible assessment are reported with readiness", async () => {
    const { ids } = await load(C1.campaign, [
      prospect("CONDX", [{ email: mail("CONDX"), e: { status: "conditional", conditions: "Confirm the club has not opted out." } }]),
      prospect("CONDE", [{ email: mail("CONDE"), e: { conditions: "Include an opt-out in every message." } }]),
    ]);
    const x = await readiness(ids.CONDX!);
    expect(x.publish_ok).toBe(false);
    expect(x.state).toBe("eligibility_review_required");
    const e = await readiness(ids.CONDE!);
    expect(e.publish_ok).toBe(true);
    expect((e as Readiness & { conditions?: string | null }).conditions).toBe("Include an opt-out in every message.");
  });

  it("1e: an older assessment recorded later does not override a newer adverse assessment", async () => {
    const { ids } = await load(C1.campaign, [prospect("ORDER", [{ email: mail("ORDER") }])]);
    expect((await readiness(ids.ORDER!)).publish_ok).toBe(true);
    // A newer adverse assessment, then an older favourable one imported afterwards.
    await addAssessment(ids.ORDER!, mail("ORDER"), { status: "ineligible", assessed_on: today() });
    await addAssessment(ids.ORDER!, mail("ORDER"), { status: "eligible", assessed_on: dayOnly(10) });
    const r = await readiness(ids.ORDER!);
    expect(r.publish_ok).toBe(false);
    expect(r.state).toBe("outreach_blocked");
  });

  it("1f: a 'valid' result contradicted by catch-all, a non-deliverable mailbox or risk indicators does not qualify", async () => {
    const { ids } = await load(C1.campaign, [
      prospect("CTRCA", [{ email: mail("CTRCA"), v: { catch_all: true } }]),
      prospect("CTRMB", [{ email: mail("CTRMB"), v: { mailbox_status: "mailbox_not_found" } }]),
      prospect("CTRRI", [{ email: mail("CTRRI"), v: { risk_indicators: ["disposable"] } }]),
      prospect("CTROK", [{ email: mail("CTROK"), v: { risk_indicators: ["role_account"], mailbox_status: "deliverable" } }]),
    ]);
    expect((await readiness(ids.CTROK!)).publish_ok).toBe(true);
    for (const k of ["CTRCA", "CTRMB", "CTRRI"]) {
      const r = await readiness(ids[k]!);
      expect(r.publish_ok, k).toBe(false);
      expect(r.state, k).toBe("verification_failed");
    }
    // A 'valid' status stored with a provider result that means catch-all (bypassing the importer).
    const pid = ids.CTROK!;
    await sql`insert into email_verifications (workspace_id, prospect_id, email, provider, provider_result, status, verified_at, evidence, origin, is_illustrative, dedupe_key)
      select workspace_id, id, ${mail("CTROK")}, ${ILLUSTRATIVE}, 'accept_all', 'valid', ${newer()}::timestamptz, 'Illustrative.', 'manual', true, ${'test:' + uuid()} from prospects where id = ${pid}`;
    const r = await readiness(pid);
    expect(r.publish_ok).toBe(false);
    expect(r.state).toBe("verification_failed");
  });

  it("1g: new campaigns default to a 30-day verification freshness period", async () => {
    expect(POLICY_DEFAULTS.verification_max_age_days).toBe(30);
    const [c] = await sql<{ d: number | null }[]>`select (settings->'qualification_policy'->>'verification_max_age_days')::int as d from campaigns where id = ${C1.campaign}`;
    expect(c!.d).toBe(30);
    const { ids } = await load(C1.campaign, [prospect("STALE31", [{ email: mail("STALE31"), v: { verified_at: daysAgo(31) } }])]);
    const r = await readiness(ids.STALE31!);
    expect(r.state).toBe("reverification_required");
  });

  it("1h: readiness uses the campaign's current threshold without rewriting historical score assessments", async () => {
    const camp = await newCampaign(`Review threshold ${RUN}`, { threshold: 6 });
    const { ids } = await load(camp, [prospect("THR", [{ email: mail("THR") }], { score: 6 })]);
    expect((await readiness(ids.THR!)).publish_ok).toBe(true);
    actAs(ops);
    const sc = await saveScorecard({ ok: false }, form({ campaignId: camp, name: "Fit", threshold: "7", criteria: JSON.stringify([{ label: "Fit", points: 5 }, { label: "Timing", points: 5 }]) }));
    expect(sc.ok, sc.error).toBe(true);
    const r = await readiness(ids.THR!);
    expect(r.publish_ok).toBe(false);
    expect(r.state).toBe("qualification_failed");
    expect(Number(r.threshold)).toBe(7);
    const hist = await sql<{ threshold: string }[]>`select threshold from score_assessments where prospect_id = ${ids.THR!}`;
    expect(hist.length).toBeGreaterThan(0);
    expect(hist.every((h) => Number(h.threshold) === 6)).toBe(true);
  });
});

// =============================================================================================
// 2. Actual recipient and email draft approval
// =============================================================================================
describe("2. Actual recipient and email draft approval", () => {
  const D = { campaign: "", pid: "", draftA: "", revPid: "" };
  const A = () => mail("DRAFT", "director");
  const B = () => mail("DRAFT", "coach");
  const at = () => toLocalInput(new Date(Date.now() - 60_000), TZ);

  beforeAll(async () => {
    D.campaign = await newCampaign(`Review drafts ${RUN}`, { messageApproval: true });
    const { ids, batchId } = await load(D.campaign, [
      prospect("DRAFT", [{ email: A() }, { email: B(), primary: false }]),
      prospect("REVISE", [{ email: mail("REVISE") }]),
    ]);
    D.pid = ids.DRAFT!;
    D.revPid = ids.REVISE!;
    actAs(ops);
    const pub = await publishBatch({ ok: false }, form({ id: batchId, confirm: "yes" }));
    expect(pub.ok, pub.error).toBe(true);
    actAs(client);
    const d = await recordDecision({ prospectIds: [D.pid, D.revPid], decision: "approved", confirmBulk: true });
    expect(d.ok, d.error).toBe(true);
    // Draft A: to contact A, submitted and approved by the client.
    actAs(ops);
    const [ca] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${D.pid} and email_normalized = ${A()}`;
    const s = await saveEmailDraft({ ok: false }, form({ prospectId: D.pid, contactId: ca!.id, recipientEmail: A(), subject: "Tour 2027", body: "Approved text.", intent: "submit" }));
    expect(s.ok, s.error).toBe(true);
    const [draft] = await sql<{ id: string }[]>`select id from outreach_drafts where prospect_id = ${D.pid} and status = 'submitted'`;
    D.draftA = draft!.id;
    actAs(client);
    const ok = await decideMessage({ ok: false }, form({ draftId: D.draftA, decision: "approved", feedback: "" }));
    expect(ok.ok, ok.error).toBe(true);
  });

  it("2a: an approved draft A does not authorise recording a different, unapproved draft B as sent", async () => {
    actAs(ops);
    const s = await saveEmailDraft({ ok: false }, form({ prospectId: D.pid, recipientEmail: A(), subject: "Tour 2027", body: "Different, unapproved text.", intent: "save" }));
    expect(s.ok, s.error).toBe(true);
    const [b] = await sql<{ id: string }[]>`select id from outreach_drafts where prospect_id = ${D.pid} and status = 'draft' order by version desc limit 1`;
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "initial", occurredAt: at(), draftId: b!.id, recipientEmail: A(), subject: "Tour 2027", body: "Different, unapproved text." }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/approved/i);
  });

  it("2b: an email approved for contact A cannot be recorded as sent to contact B", async () => {
    actAs(ops);
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "initial", occurredAt: at(), draftId: D.draftA, recipientEmail: B(), subject: "Tour 2027", body: "Approved text." }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/recipient/i);
  });

  it("2c: an approved draft's subject or body cannot be modified, and a send with different content is refused", async () => {
    await expect(asUser(ops.id, (tx) => tx`update outreach_drafts set body = 'Edited after approval.' where id = ${D.draftA}`)).rejects.toThrow(/IMMUTABLE/);
    await expect(asUser(ops.id, (tx) => tx`update outreach_drafts set subject = 'New subject' where id = ${D.draftA}`)).rejects.toThrow(/IMMUTABLE/);
    actAs(ops);
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "initial", occurredAt: at(), draftId: D.draftA, recipientEmail: A(), subject: "Tour 2027", body: "Approved text, plus a new paragraph." }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/approved/i);
  });

  it("2d: ordinary outreach cannot be recorded without a recipient email, even bypassing the form", async () => {
    await expect(asUser(ops.id, (tx) => tx`insert into outreach_events (prospect_id, workspace_id, campaign_id, kind, occurred_at, subject, body, draft_id)
      select id, workspace_id, campaign_id, 'initial', now(), 'Tour 2027', 'Approved text.', ${D.draftA} from prospects where id = ${D.pid}`)).rejects.toThrow(/OUTREACH_BLOCKED.*recipient/i);
  });

  it("2e: the approved draft, sent as approved, is accepted (control)", async () => {
    actAs(ops);
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "initial", occurredAt: at(), draftId: D.draftA, recipientEmail: A(), subject: "Tour 2027", body: "Approved text." }));
    expect(r.ok, r.error).toBe(true);
    const [d] = await sql<{ status: string }[]>`select status from outreach_drafts where id = ${D.draftA}`;
    expect(d!.status).toBe("used");
  });

  it("2f: a previously approved (used) draft does not authorise a materially different follow-up, or any further send", async () => {
    actAs(ops);
    const diff = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), draftId: D.draftA, recipientEmail: A(), subject: "Re: Tour 2027", body: "A new follow-up message." }));
    expect(diff.ok).toBe(false);
    const same = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), draftId: D.draftA, recipientEmail: A(), subject: "Tour 2027", body: "Approved text." }));
    expect(same.ok).toBe(false);
    const none = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), recipientEmail: A(), subject: "Re: Tour 2027", body: "A new follow-up message." }));
    expect(none.ok).toBe(false);
    expect(none.error).toMatch(/approv/i);
  });

  it("2g: what actually happened outside the CRM can still be recorded as an audited exception", async () => {
    actAs(ops);
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: D.pid, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), recipientEmail: B(), subject: "Re: Tour 2027", body: "Sent to the coach by mistake.",
      isException: "on", exceptionReason: "Follow-up was sent to the wrong contact from the shared mailbox; recorded as it happened." }));
    expect(r.ok, r.error).toBe(true);
    const [e] = await sql<{ n: number }[]>`select count(*)::int as n from audit_events where entity_id = ${D.pid} and action = 'outreach.exception_recorded'`;
    expect(e!.n).toBeGreaterThan(0);
  });

  it("2i: an approved or used draft cannot be deleted directly", async () => {
    await expect(asUser(ops.id, (tx) => tx`delete from outreach_drafts where id = ${D.draftA}`)).rejects.toThrow(/IMMUTABLE/);
  });

  it("2h: a revised prospect that no longer satisfies mandatory verification cannot be published", async () => {
    await sql`insert into email_verifications (workspace_id, prospect_id, email, provider, provider_result, status, verified_at, origin, is_illustrative, dedupe_key)
      select workspace_id, id, ${mail("REVISE")}, ${ILLUSTRATIVE}, 'undeliverable', 'invalid', ${newer()}::timestamptz, 'manual', true, ${'test:' + uuid()} from prospects where id = ${D.revPid}`;
    await sql`update prospects set relevance = relevance || ' Updated.', has_unpublished_changes = true where id = ${D.revPid}`;
    actAs(ops);
    const r = await publishRevision({ ok: false }, form({ id: D.revPid, kind: "minor_correction", summary: "Updated the selection reason." }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/verif|qualif/i);
  });
});

// =============================================================================================
// 3. Campaign configuration: versioned policy changes and research geography
// =============================================================================================
describe("3. Campaign configuration", () => {
  it("3a: adopting the policy on a legacy campaign is a new, attributed settings version; scorecard and approval settings are unchanged", async () => {
    const camp = await newCampaign(`Review legacy ${RUN}`);
    await sql`update campaigns set settings = settings - 'qualification_policy' where id = ${camp}`;
    const [before] = await sql<{ settings_version: number; scorecard_template_id: string; approval_required: boolean }[]>`
      select settings_version, scorecard_template_id, approval_required from campaigns where id = ${camp}`;
    const dry = await asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: camp, patch: { verification_max_age_days: 30 }, note: "Dry run", dryRun: true }));
    expect(dry.adopted).toBe(true);
    expect(dry.version).toBeNull();
    const r = await asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: camp, note: "Adopt the standard policy (review).",
      patch: { require_relevant_contact: true, require_verification: true, require_eligibility: true, require_eligibility_evidence: true, verification_max_age_days: 30 },
      expectedVersion: before!.settings_version }));
    expect(r.changed).toEqual(["Qualification & Outreach Policy adopted"]);
    expect(r.version).toBe(before!.settings_version + 1);
    const [after] = await sql<{ settings_version: number; scorecard_template_id: string; approval_required: boolean; p: Record<string, unknown> }[]>`
      select settings_version, scorecard_template_id, approval_required, settings->'qualification_policy' as p from campaigns where id = ${camp}`;
    expect(after!.scorecard_template_id).toBe(before!.scorecard_template_id);
    expect(after!.approval_required).toBe(before!.approval_required);
    expect(after!.p).toMatchObject({ verification_max_age_days: 30, require_relevant_contact: true });
    const [rev] = await sql<{ changed_by: string; summary: string }[]>`select changed_by, summary from campaign_revisions where campaign_id = ${camp} and version = ${r.version}`;
    expect(rev!.changed_by).toBe(ops.id);
    expect(rev!.summary).toMatch(/standard policy/);
    await expect(asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: camp, patch: {}, note: "x", expectedVersion: before!.settings_version }))).rejects.toThrow(/CONFLICT/);
  });

  it("3b: US-only research with Canada paused: enforced at import and publication, earlier Canadian records preserved", async () => {
    const camp = await newCampaign(`Review geography ${RUN}`);
    // A Canadian record researched and published before the pause.
    const first = await load(camp, [prospect("CAOLD", [{ email: mail("CAOLD"), e: { recipient_jurisdiction: "Canada" } }], { country: "Canada" })]);
    actAs(ops);
    expect((await publishBatch({ ok: false }, form({ id: first.batchId, confirm: "yes" }))).ok).toBe(true);
    const [v0] = await sql<{ current_version_id: string }[]>`select current_version_id from prospects where id = ${first.ids.CAOLD!}`;
    await asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: camp, note: "United States only; Canada paused.",
      patch: { permitted_countries: ["United States"], paused_countries: ["Canada"] } }));
    const { ids, heldBack } = await load(camp, [
      prospect("GEOUS", [{ email: mail("GEOUS"), e: { recipient_jurisdiction: "United States" } }], { country: "United States" }),
      prospect("GEOUSA", [{ email: mail("GEOUSA"), e: { recipient_jurisdiction: "United States" } }], { country: "USA" }),
      prospect("GEOCA", [{ email: mail("GEOCA"), e: { recipient_jurisdiction: "Canada" } }], { country: "Canada" }),
      prospect("GEOMX", [{ email: mail("GEOMX"), e: { recipient_jurisdiction: "Mexico" } }], { country: "Mexico" }),
      prospect("GEONONE", [{ email: mail("GEONONE") }], { country: "" }),
    ]);
    const held = new Map(heldBack.map((h) => [h.id, h.reason]));
    expect(held.has(ids.GEOUS!)).toBe(false);
    expect(held.has(ids.GEOUSA!)).toBe(false);
    expect(held.get(ids.GEOCA!)).toMatch(/paused/i);
    expect(held.get(ids.GEOMX!)).toMatch(/outside/i);
    expect(held.get(ids.GEONONE!)).toMatch(/country is not recorded/i);
    // The earlier Canadian record keeps its published version and stays publishable.
    const [v1] = await sql<{ current_version_id: string }[]>`select current_version_id from prospects where id = ${first.ids.CAOLD!}`;
    expect(v1!.current_version_id).toBe(v0!.current_version_id);
    expect((await readiness(first.ids.CAOLD!)).publish_ok).toBe(true);
    // Publication re-checks: a paused-country record moved into the batch by hand is refused.
    const [b] = await sql<{ batch_id: string }[]>`select batch_id from prospects where id = ${ids.GEOUS!}`;
    await sql`update prospects set batch_id = ${b!.batch_id} where id = ${ids.GEOCA!}`;
    actAs(ops);
    const pub = await publishBatch({ ok: false }, form({ id: b!.batch_id, confirm: "yes" }));
    expect(pub.ok).toBe(false);
  });
});

// =============================================================================================
// 5. Research kit: the published example passes the real importer
// =============================================================================================
describe("5. Research kit example", () => {
  it("5a: the example served by /api/research-kit/example imports through the real importer and passes Gate A", async () => {
    const { EXAMPLE_RESEARCH } = await import("@/lib/research/claude-kit");
    const camp = await newCampaign(`Review example ${RUN}`, { threshold: 6 });
    // The example carries fixed dates; freshness is widened so the check does not depend on today's date.
    await setPolicy(camp, { verification_max_age_days: 3650 });
    actAs(ops);
    const parsed = parseResearchJson(JSON.stringify(EXAMPLE_RESEARCH));
    expect(parsed.schemaVersion).toBe("2.0");
    expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
    expect(parsed.run?.illustrative).toBe(true);
    const check = await checkResearch({ workspaceId: WS, campaignId: camp, prospects: parsed.prospects });
    expect(check.ok, check.error).toBe(true);
    const r = await importResearch({ workspaceId: WS, campaignId: camp, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: "example.json" },
      rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: false })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates });
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.imported.length).toBe(EXAMPLE_RESEARCH.accepted_prospects.length);
    expect(r.data!.heldBack).toEqual([]);
    expect(r.data!.candidatesRecorded).toBe(EXAMPLE_RESEARCH.internal_quality_control.excluded_candidates.length);
    for (const x of r.data!.imported) expect((await readiness(x.id)).publish_ok).toBe(true);
  });
});

// Runs last: removing a whole client workspace still works with approved drafts in it (cascade).
describe("4. Workspace removal", () => {
  it("4a: deleting a workspace removes its approved and used drafts with it", async () => {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from outreach_drafts where workspace_id = ${WS} and status in ('approved', 'used')`;
    expect(n).toBeGreaterThan(0);
    await sql`delete from workspaces where id = ${WS}`;
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from workspaces where id = ${WS}`;
    expect(left).toBe(0);
  });
});
