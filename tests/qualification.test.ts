/**
 * Qualification, verification, compliance and research import upgrade: the 24 required acceptance tests.
 *
 * Development data only. Every verification and eligibility record here is marked illustrative
 * (research_run.illustrative = true, provider "ExampleVerify (illustrative)"), which the import refuses
 * unless ALLOW_ILLUSTRATIVE_DATA=1, and which counts only on sample prospects. Nothing here contacts
 * a verification provider or sends email.
 *
 * Same harness as the other suites: real server actions and RLS; only the session lookup and cache
 * revalidation are replaced.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toLocalInput } from "@/lib/format";
import { parseResearchJson } from "@/lib/research/format";
import type { Readiness } from "@/lib/research/verification";
import { session, sql, createTestUser, actAs, run, form, cleanup, trackOrg, asUser, signIn, appIsUp, APP_URL, RUN, uuid, type TestUser } from "./support/harness";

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
const { saveCampaign, saveScorecard, addExclusion } = await import("@/server/actions/campaigns");
const { publishBatch, setAsideBlocked } = await import("@/server/actions/batches");
const { checkResearch, importResearch } = await import("@/server/actions/research-import");
const { recordDecision } = await import("@/server/actions/review");
const { recordOutreachEvent, bulkRecordOutreach, recordResponse } = await import("@/server/actions/outreach");
const { recordVerification, importVerificationUpdates } = await import("@/server/actions/qualification");
const { buildResearchContext } = await import("@/server/research-context");

const TZ = "Europe/London";
const ILLUSTRATIVE = "ExampleVerify (illustrative)";
const now = () => new Date().toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const today = () => new Date().toISOString().slice(0, 10);

let boss: TestUser;
let ops: TestUser;
let outsider: TestUser;
let client: TestUser;
const A = { ws: "", slug: "", campaign: "", strict: "", legacy: "", batch: "" };
const B = { ws: "", campaign: "" };
const ids: Record<string, string> = {};
let serverUp = false;

// ---------------------------------------------------------------------------------------------
// Illustrative research builders (schema 2.0)
// ---------------------------------------------------------------------------------------------
type V = { status?: string | null; result?: string | null; at?: string | null; provider?: string | null };
interface ContactSpec { email: string; type?: "named" | "role_based"; publication?: "published" | "inferred"; v?: V | null; eligible?: string | null; name?: string | null }

function contact(c: ContactSpec, primary = true) {
  const domain = c.email.split("@")[1];
  return {
    name: c.name ?? null, job_title: "Head of Projects", department: "Projects", email: c.email, primary,
    email_type: c.type ?? "role_based",
    role_verification: { status: "confirmed", source: `https://${domain}/team`, checked_on: today() },
    email_discovery: { method: c.publication === "inferred" ? "provider_inference" : "published_source", source_url: c.publication === "inferred" ? null : `https://${domain}/contact`,
      source_type: "company website", discovered_on: today(), publication: c.publication ?? "published", excerpt: null, notes: null },
    verifications: c.v === null ? [] : [{
      provider: c.v?.provider === undefined ? ILLUSTRATIVE : c.v.provider,
      provider_result: c.v?.result === undefined ? "deliverable" : c.v.result,
      status: c.v?.status === undefined ? "valid" : c.v.status,
      verified_at: c.v?.at === undefined ? now() : c.v.at,
      provider_reference: "ILLUSTRATIVE", evidence: `Illustrative record for ${c.email}. Not a real verification.`,
    }],
    eligibility: c.eligible === null ? null : {
      recipient_jurisdiction: "United Kingdom", sender_jurisdiction: "India", framework: "UK PECR and UK GDPR (corporate subscriber)",
      status: c.eligible ?? "eligible", basis: "Legitimate interests; corporate subscriber address published for business enquiries",
      explanation: "Illustrative assessment: role-based corporate address published for project enquiries.",
      source_urls: [`https://${domain}/contact`], evidence: "Illustrative.", assessed_on: today(), assessed_by: "Illustrative test run",
      conditions: null, review_by: null, unresolved_concerns: null, human_review_required: false, client_visible: true,
    },
  };
}

function prospect(key: string, contacts: ContactSpec[], score = 8) {
  const slug = `${key.toLowerCase()}-${RUN}`;
  return {
    ref: key,
    organisation: { name: orgName(key), website: `https://${slug}.example`, country: "United Kingdom", city: "London" },
    opportunity: { project_name: `Project ${key} ${RUN}`, details: `Clubhouse with padel courts (${key}).`, why_selected: `Named racket-sports amenity in the target region (${key}).` },
    outreach: { suggested_approach: `Offer early input on the ${key} court layout.` },
    qualification: { matches_target_profile: true, reasoning: `Residential developer with a racket-sports amenity (${key}).` },
    contacts: contacts.map((c, i) => contact(c, i === 0)),
    sources: [{ title: `Launch coverage ${key}`, url: `https://news.example/${RUN}/${key}`, published_on: "2026-11-20", accessed_on: today(), finding: "Padel courts planned.", reliability: "reputable_media", visibility: "client" }],
    score: { total: score, max: 10, breakdown: [] },
    priority: "high", confidence: "medium",
    internal_notes: `PRIVATE-${RUN}-${key}`,
  };
}
/** Distinct names, so the fuzzy duplicate check does not link unrelated test organisations. */
const orgName = (key: string) => `${createHash("sha256").update(key + RUN).digest("hex").slice(0, 14)} ${key}`;
const mail = (key: string, local = "projects") => `${local}@${key.toLowerCase()}-${RUN}.example`;

function researchFile(prospects: unknown[], extra: { runId?: string; candidates?: unknown[]; qc?: Record<string, unknown> } = {}) {
  return JSON.stringify({
    schema_version: "2.0",
    research_run: { external_run_id: extra.runId ?? `qual-run-${RUN}-${uuid().slice(0, 8)}`, research_date: today(), prepared_by: "Illustrative test run", illustrative: true },
    accepted_prospects: prospects,
    internal_quality_control: {
      summary: { organisations_researched: prospects.length + (extra.candidates?.length ?? 0), final_accepted: prospects.length, verification_credits_used: prospects.length,
        unresolved_eligibility_issues: 0, shortfall_reason: null, technical_limitations: null, ...(extra.qc ?? {}) },
      excluded_candidates: extra.candidates ?? [],
    },
  });
}

async function importFile(campaignId: string, json: string, opts: { key?: string; allowFlagged?: boolean } = {}) {
  const parsed = parseResearchJson(json);
  expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
  const check = await checkResearch({ workspaceId: A.ws, campaignId, prospects: parsed.prospects });
  expect(check.ok, check.error).toBe(true);
  const r = await importResearch({
    workspaceId: A.ws, campaignId, batchId: null, researchDate: null, submissionKey: opts.key ?? uuid(), source: { kind: "json", filename: "qual-test.json" },
    rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: opts.allowFlagged ?? false })),
    schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates,
  });
  expect(r.ok, r.error).toBe(true);
  return { parsed, check: check.data!, result: r.data! };
}

const idOf = (res: Awaited<ReturnType<typeof importFile>>["result"], key: string) =>
  res.imported.find((x) => x.name === orgName(key))?.id ?? null;

async function readiness(pid: string): Promise<Readiness> {
  return asUser(ops.id, async (tx) => (await tx<{ r: Readiness }[]>`select app.prospect_readiness(${pid}::uuid) as r`)[0]!.r);
}
async function setPolicy(campaignId: string, patch: Record<string, unknown>) {
  await sql`update campaigns set settings = jsonb_set(settings, '{qualification_policy}', (settings->'qualification_policy') || ${sql.json(patch as never)}::jsonb) where id = ${campaignId}`;
}

async function newWorkspace(name: string) {
  actAs(boss);
  const slug = `${name.toLowerCase()}-${RUN}`;
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `${name} ${RUN}`, slug, timezone: TZ })));
  const id = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${id}`;
  trackOrg(w!.client_org_id);
  return { id, slug };
}
async function member(ws: string, u: TestUser, role: "operations" | "client_reviewer", publish = false) {
  actAs(boss);
  const r = await saveMembership({ ok: false }, form({ workspaceId: ws, userId: u.id, role, canPublish: publish ? "on" : undefined, canDelete: publish ? "on" : undefined }));
  expect(r.error).toBeUndefined();
}
async function newCampaign(ws: string, name: string) {
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: ws, name, status: "active", approvalRequired: "true", messageApprovalRequired: "false", "s.client_timezone": TZ })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  const sc = await saveScorecard({ ok: false }, form({ campaignId: id, name: "Fit", threshold: "6", criteria: JSON.stringify([{ label: "Fit", points: 5 }, { label: "Timing", points: 5 }]) }));
  expect(sc.ok, sc.error).toBe(true);
  return id;
}

beforeAll(async () => {
  boss = await createTestUser("super_admin", "Qual Boss");
  ops = await createTestUser("operations", "Qual Ops");
  outsider = await createTestUser("operations", "Qual Outsider");
  client = await createTestUser("client", "Qual Client");
  const a = await newWorkspace("QualA");
  A.ws = a.id; A.slug = a.slug;
  B.ws = (await newWorkspace("QualB")).id;
  await member(A.ws, ops, "operations", true);
  await member(A.ws, client, "client_reviewer");
  await member(B.ws, outsider, "operations", true);
  await sql`update workspaces set client_exports_enabled = true where id = ${A.ws}`;
  actAs(ops);
  A.campaign = await newCampaign(A.ws, `Qual campaign ${RUN}`);
  A.strict = await newCampaign(A.ws, `Qual strict ${RUN}`);
  await setPolicy(A.strict, { require_published_email: true, allow_inferred_email: false });
  A.legacy = await newCampaign(A.ws, `Qual legacy ${RUN}`);
  await sql`update campaigns set settings = settings - 'qualification_policy' where id = ${A.legacy}`;
  actAs(outsider);
  B.campaign = await newCampaign(B.ws, `Qual other ${RUN}`);
  serverUp = await appIsUp();
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

describe("Gate A: final accepted prospects", () => {
  it("new campaigns adopt the standard policy; legacy campaigns are left unchanged", async () => {
    const [c] = await sql<{ p: Record<string, unknown> | null }[]>`select settings->'qualification_policy' as p from campaigns where id = ${A.campaign}`;
    expect(c!.p).toMatchObject({ require_verification: true, require_eligibility: true, accepted_statuses: ["valid"], verification_max_age_days: 30 });
    const [l] = await sql<{ p: unknown }[]>`select settings->'qualification_policy' as p from campaigns where id = ${A.legacy}`;
    expect(l!.p).toBeNull();
  });

  it("1–7, 23: blocks invalid, unassessed, catch-all, mixed-address and unsupported results; accepts a verified role-based address", async () => {
    actAs(ops);
    const file = researchFile([
      prospect("OK", [{ email: mail("OK") }]),                                                         // 3, 7
      prospect("STALE", [{ email: mail("STALE"), v: { at: daysAgo(20) } }]),                          // used for 9–10 (fresh under the 30-day default)
      prospect("TEN", [{ email: mail("TEN"), v: { status: "invalid", result: "undeliverable" } }], 10), // 1
      prospect("NOELIG", [{ email: mail("NOELIG"), eligible: null }]),                                // 2
      prospect("CATCH", [{ email: mail("CATCH"), v: { status: "catch_all", result: "accept_all" } }]), // 4
      prospect("MIXED", [                                                                               // 6
        { email: mail("MIXED", "valid"), eligible: null },
        { email: mail("MIXED", "eligible"), v: { status: "invalid", result: "undeliverable" } },
      ]),
      prospect("NORESULT", [{ email: mail("NORESULT"), v: { status: "valid", result: null } }]),       // 23: missing provider response
      prospect("ODD", [{ email: mail("ODD"), v: { status: "valid", result: "probably fine" } }]),       // 23: unsupported provider response
    ], { candidates: [{ organisation: orgName("REJECTED"), website: `https://rej-${RUN}.example`, category: "catch_all_email", explanation: "Only a catch-all address." }] });
    const { check, result } = await importFile(A.campaign, file);
    expect(check.policy).not.toBeNull();
    for (const k of ["OK", "STALE", "TEN", "NOELIG", "CATCH", "MIXED", "NORESULT", "ODD"]) {
      const id = idOf(result, k);
      if (id) ids[k] = id;
    }
    A.batch = result.batchId;
    expect(result.candidatesRecorded).toBe(1);

    // 3 + 7: verified role-based published address with an eligible assessment is accepted into the batch.
    const ok = await readiness(ids.OK!);
    expect(ok.state).toBe("qualified_for_client_review");
    expect(ok.publish_ok).toBe(true);
    const [okRow] = await sql<{ batch_id: string | null; is_sample: boolean }[]>`select batch_id, is_sample from prospects where id = ${ids.OK!}`;
    expect(okRow!.batch_id).toBe(A.batch);
    expect(okRow!.is_sample).toBe(true); // illustrative records live only on sample prospects

    // 1, 2, 4, 6: kept privately, outside the client batch.
    const held = new Map(result.heldBack.map((h) => [h.id, h.reason]));
    expect(held.get(ids.TEN!)).toMatch(/invalid/i);
    expect(held.get(ids.NOELIG!)).toMatch(/eligibility/i);
    expect(held.get(ids.CATCH!)).toMatch(/catch all/i);
    expect(held.has(ids.MIXED!)).toBe(true); // valid address lacks eligibility; eligible address is invalid
    expect((await readiness(ids.MIXED!)).publish_ok).toBe(false);
    for (const k of ["TEN", "NOELIG", "CATCH", "MIXED"]) {
      const [p] = await sql<{ batch_id: string | null }[]>`select batch_id from prospects where id = ${ids[k]!}`;
      expect(p!.batch_id, k).toBeNull();
    }

    // 23: a missing or unsupported provider response is never stored as a successful verification.
    for (const k of ["NORESULT", "ODD"]) {
      const v = await sql<{ status: string }[]>`select status from email_verifications where email = ${mail(k)}`;
      expect(v.every((x) => x.status !== "valid"), k).toBe(true);
      if (ids[k]) expect((await readiness(ids[k]!)).publish_ok, k).toBe(false);
    }
  });

  it("5: an inferred address is blocked where publicly published addresses are mandatory", async () => {
    actAs(ops);
    const { result } = await importFile(A.strict, researchFile([prospect("INFER", [{ email: mail("INFER"), publication: "inferred" }])]));
    const id = result.imported[0]!.id;
    const r = await readiness(id);
    expect(r.publish_ok).toBe(false);
    expect(r.reason).toMatch(/inferred/i);
    expect(result.heldBack.map((h) => h.id)).toContain(id);
  });

  it("16: imports 30 fully researched prospects with no manual verification or eligibility entry", async () => {
    actAs(ops);
    const list = Array.from({ length: 30 }, (_, i) => prospect(`BULK${i + 1}`, [{ email: mail(`BULK${i + 1}`), v: { at: daysAgo(2) } }]));
    const t0 = performance.now();
    const { result } = await importFile(A.campaign, researchFile(list));
    expect(result.imported).toHaveLength(30);
    expect(result.heldBack).toHaveLength(0);
    expect(result.batchId).toBe(A.batch);
    for (const x of result.imported.slice(0, 3)) expect((await readiness(x.id)).state).toBe("qualified_for_client_review");
    ids.BULK1 = result.imported.find((x) => x.name === orgName("BULK1"))!.id;
    ids.BULK2 = result.imported.find((x) => x.name === orgName("BULK2"))!.id;
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from email_verifications v join prospects p on p.id = v.prospect_id where p.batch_id = ${A.batch}`;
    expect(n).toBeGreaterThanOrEqual(31);
    expect(performance.now() - t0).toBeLessThan(30_000);
  });

  it("12: a repeated research import does not create duplicate records", async () => {
    actAs(ops);
    const file = researchFile([prospect("OK", [{ email: mail("OK") }])], { runId: `qual-repeat-${RUN}` });
    const [{ before }] = await sql<{ before: number }[]>`select count(*)::int as before from email_verifications where email = ${mail("OK")}`;
    const again = await importFile(A.campaign, file);
    expect(again.result.imported).toHaveLength(0);
    expect(again.result.skipped[0]!.reason).toMatch(/already imported/i);
    const key = uuid();
    await importFile(A.campaign, file, { key });
    const third = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: key, source: { kind: "json", filename: null }, rows: [], schemaVersion: "2.0", run: null, qc: null, candidates: [{ organisation: "x", category: "other" } as never] });
    expect(third.data?.repeated).toBe(true);
    const [{ after }] = await sql<{ after: number }[]>`select count(*)::int as after from email_verifications where email = ${mail("OK")}`;
    expect(after).toBe(before);
    const [{ prospects }] = await sql<{ prospects: number }[]>`select count(*)::int as prospects from prospects where organisation_name = ${orgName("OK")}`;
    expect(prospects).toBe(1);
  });

  it("Gate A is enforced at publication, and blocked prospects can be set aside", async () => {
    actAs(ops);
    await sql`update prospects set batch_id = ${A.batch} where id = ${ids.TEN!}`;
    const blocked = await publishBatch({ ok: false }, form({ id: A.batch, confirm: "yes" }));
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/qualification|acceptance|cannot be published/i);
    const aside = await setAsideBlocked(A.batch);
    expect(aside.ok, aside.error).toBe(true);
    const [p] = await sql<{ batch_id: string | null }[]>`select batch_id from prospects where id = ${ids.TEN!}`;
    expect(p!.batch_id).toBeNull();
  });

  it("7: a valid, eligible prospect is published and awaits client approval, with assurance recorded", async () => {
    actAs(ops);
    const r = await publishBatch({ ok: false }, form({ id: A.batch, confirm: "yes" }));
    expect(r.ok, r.error).toBe(true);
    const [p] = await sql<{ approval_status: string; assurance: Record<string, unknown> }[]>`
      select p.approval_status, v.assurance from prospects p join prospect_versions v on v.id = p.current_version_id where p.id = ${ids.OK!}`;
    expect(p!.approval_status).toBe("pending_approval");
    expect(p!.assurance).toMatchObject({ policy_applied: true, accepted: true, deliverable_contact: true, eligibility_documented: true, provider: ILLUSTRATIVE });
    expect((await readiness(ids.OK!)).state).toBe("awaiting_client_approval");
  });
});

describe("Gate B: outreach readiness", () => {
  it("8: client approval makes a prospect outreach-ready only while every requirement holds", async () => {
    actAs(client);
    const d = await recordDecision({ prospectIds: [ids.OK!, ids.STALE!, ids.BULK1!, ids.BULK2!], decision: "approved", confirmBulk: true });
    expect(d.ok, d.error).toBe(true);
    actAs(ops);
    const r = await readiness(ids.OK!);
    expect(r.state).toBe("approved_ready_for_outreach");
    expect(r.outreach_ok).toBe(true);
  });

  it("9: a stale verification blocks outreach preparation; 10: a new qualifying result restores it", async () => {
    actAs(ops);
    await setPolicy(A.campaign, { verification_max_age_days: 10 });
    const stale = await readiness(ids.STALE!);
    expect(stale.state).toBe("reverification_required");
    expect(stale.outreach_ok).toBe(false);
    const prep = await bulkRecordOutreach({ prospectIds: [ids.STALE!], kind: "ready", occurredAt: toLocalInput(new Date(), TZ), confirmed: true });
    expect(prep.ok).toBe(false);

    const [c] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${ids.STALE!} and email is not null`;
    const missing = await recordVerification({ ok: false }, form({ prospectId: ids.STALE!, contactId: c!.id, provider: ILLUSTRATIVE, status: "valid", verifiedAt: now() }));
    expect(missing.ok).toBe(false); // the provider's own result is required
    const fresh = await recordVerification({ ok: false }, form({ prospectId: ids.STALE!, contactId: c!.id, provider: ILLUSTRATIVE, providerResult: "deliverable", status: "valid", verifiedAt: now(), evidence: "Illustrative re-check." }));
    expect(fresh.ok, fresh.error).toBe(true);
    // Manual records are not illustrative-flagged, so confirm the history kept both records.
    const hist = await sql<{ n: number }[]>`select count(*)::int as n from email_verifications where prospect_id = ${ids.STALE!}`;
    expect(hist[0]!.n).toBe(2);
    expect((await readiness(ids.STALE!)).outreach_ok).toBe(true);
  });

  it("22: an outreach event that broke a restriction is recorded as an audited exception, never silently", async () => {
    actAs(ops);
    // A held-back prospect that was never approved: recording outreach to it is a restriction breach.
    const at = toLocalInput(new Date(Date.now() - 60_000), TZ);
    const plain = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.NOELIG!, kind: "initial", occurredAt: at, recipientEmail: mail("NOELIG"), subject: "Hello", body: "Sent externally" }));
    expect(plain.ok).toBe(false);
    const exc = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.NOELIG!, kind: "initial", occurredAt: at, recipientEmail: mail("NOELIG"), subject: "Hello", body: "Sent externally",
      isException: "on", exceptionReason: "Sent from the shared mailbox before the eligibility review was completed." }));
    expect(exc.ok, exc.error).toBe(true);
    const [e] = await sql<{ is_exception: boolean; exception_reason: string }[]>`select is_exception, exception_reason from outreach_events where prospect_id = ${ids.NOELIG!} and kind = 'initial'`;
    expect(e!.is_exception).toBe(true);
    expect(e!.exception_reason).toMatch(/eligibility review/);
    const [a] = await sql<{ n: number }[]>`select count(*)::int as n from audit_events where entity_id = ${ids.NOELIG!} and summary ilike '%exception%'`;
    expect(a!.n).toBeGreaterThan(0);
  });

  it("24: a hard bounce after successful verification restricts that address", async () => {
    actAs(ops);
    const at = toLocalInput(new Date(Date.now() - 2 * 60_000), TZ);
    const sent = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.BULK1!, kind: "initial", occurredAt: at, recipientEmail: mail("BULK1"), subject: "Courts", body: "Hello" }));
    expect(sent.ok, sent.error).toBe(true);
    const bounce = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.BULK1!, kind: "delivery_failed", occurredAt: toLocalInput(new Date(), TZ), recipientEmail: mail("BULK1"), bounceType: "hard" }));
    expect(bounce.ok, bounce.error).toBe(true);
    const [v] = await sql<{ status: string; origin: string }[]>`select status, origin from email_verifications where email = ${mail("BULK1")} order by verified_at desc nulls last limit 1`;
    expect(v).toMatchObject({ status: "invalid", origin: "delivery_failure" });
    const r = await readiness(ids.BULK1!);
    expect(r.outreach_ok).toBe(false);
    expect(r.reason).toMatch(/hard bounce/i);
    const follow = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.BULK1!, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), recipientEmail: mail("BULK1"), subject: "Re", body: "Following up" }));
    expect(follow.ok).toBe(false);
  });

  it("11: a newly identified opt-out blocks subsequent outreach, and the suppression is protected", async () => {
    actAs(ops);
    const at = toLocalInput(new Date(Date.now() - 2 * 60_000), TZ);
    expect((await recordOutreachEvent({ ok: false }, form({ prospectId: ids.BULK2!, kind: "initial", occurredAt: at, recipientEmail: mail("BULK2"), subject: "Courts", body: "Hello" }))).ok).toBe(true);
    const [c] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${ids.BULK2!} and email is not null`;
    const unsub = await recordResponse({ ok: false }, form({ prospectId: ids.BULK2!, contactId: c!.id, receivedAt: toLocalInput(new Date(Date.now() - 60_000), TZ), category: "unsubscribe", content: "Please remove us.", suppressionScope: "contact" }));
    expect(unsub.ok, unsub.error).toBe(true);
    const r = await readiness(ids.BULK2!);
    expect(r.outreach_ok).toBe(false);
    const follow = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.BULK2!, kind: "follow_up", occurredAt: toLocalInput(new Date(), TZ), recipientEmail: mail("BULK2"), subject: "Re", body: "Following up" }));
    expect(follow.ok).toBe(false);
    // The suppression cannot simply be deleted, and a later import cannot reintroduce the contact.
    const del = await asUser(ops.id, async (tx) => tx`delete from exclusions where workspace_id = ${A.ws} and lower(domain_or_email) = ${mail("BULK2")}`).catch((e: Error) => e);
    const [{ still }] = await sql<{ still: number }[]>`select count(*)::int as still from exclusions where workspace_id = ${A.ws} and lower(domain_or_email) = ${mail("BULK2")} and is_suppression and lifted_at is null`;
    expect(still, String(del)).toBe(1);
    const parsed = parseResearchJson(researchFile([{ ...prospect("BULK2b", [{ email: mail("BULK2") }]) }]));
    const check = await checkResearch({ workspaceId: A.ws, campaignId: A.campaign, prospects: parsed.prospects });
    expect(check.data!.checks[0]!.suppressed).toBe(true);
  });
});

describe("Privacy, legacy records and context export", () => {
  it("13: rejected candidates never reach the client", async () => {
    const staff = await asUser(ops.id, (tx) => tx`select organisation_name from research_candidates where workspace_id = ${A.ws}`);
    expect(staff.length).toBeGreaterThan(0);
    const seen = await asUser(client.id, (tx) => tx`select organisation_name from research_candidates where workspace_id = ${A.ws}`);
    expect(seen).toHaveLength(0);
    const queue = await asUser(client.id, (tx) => tx<{ organisation_name: string }[]>`select organisation_name from client_prospects where workspace_id = ${A.ws}`);
    expect(queue.some((q) => q.organisation_name === orgName("REJECTED"))).toBe(false);
    expect(queue.some((q) => q.organisation_name === orgName("TEN"))).toBe(false); // held back, never published
  });

  it("14: client exports contain no private QC data; 20: client pages carry the assurance summary", async () => {
    if (!serverUp) { console.warn("App server not running: HTTP checks for tests 14 and 20 skipped."); return; }
    const { cookie } = await signIn(client);
    const csv = await (await fetch(`${APP_URL}/api/export/prospects?workspace=${A.ws}`, { headers: { cookie } })).text();
    expect(csv).toContain(orgName("OK"));
    expect(csv).toContain("External verification");
    for (const secret of [`PRIVATE-${RUN}`, orgName("REJECTED"), "verification_credits", "final_accepted", "Illustrative test run", "ILLUSTRATIVE"]) expect(csv, secret).not.toContain(secret);
    const page = await (await fetch(`${APP_URL}/c/${A.slug}/batches/${A.batch}`, { headers: { cookie } })).text();
    expect(page).toContain("Research assurance");
    expect(page).toMatch(/external verification recorded as valid/);
    expect(page).toMatch(/documented outreach eligibility assessment/);
    expect(page).not.toContain(`PRIVATE-${RUN}`);
    const dossier = await (await fetch(`${APP_URL}/c/${A.slug}/prospects/${ids.OK!}`, { headers: { cookie } })).text();
    expect(dossier).toContain("External verification recorded");
    expect(dossier).toContain("Documented outreach eligibility assessment");
  });

  it("15 + 19: legacy records stay visible, are not shown as verified, and adopting the policy keeps approvals", async () => {
    actAs(ops);
    const v1 = JSON.stringify({ format: "proddock.research.v1", prospects: [{
      organisation: { name: orgName("LEGACY"), website: `https://legacy-${RUN}.example` },
      opportunity: { why_selected: "Older research record." },
      contacts: [{ name: "Legacy Person", title: "Director", email: `director@legacy-${RUN}.example`, email_status: "verified", primary: true }],
      sources: [{ title: "Older source", url: `https://news.example/${RUN}/legacy` }],
      score: { total: 8, max: 10 },
    }] });
    const parsed = parseResearchJson(v1);
    const r = await importResearch({ workspaceId: A.ws, campaignId: A.legacy, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null },
      rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: false })) });
    expect(r.ok, r.error).toBe(true);
    const pid = r.data!.imported[0]!.id;
    await sql`update prospects set research_model = 'legacy' where id = ${pid}`;
    expect((await publishBatch({ ok: false }, form({ id: r.data!.batchId, confirm: "yes" }))).ok).toBe(true);
    actAs(client);
    expect((await recordDecision({ prospectIds: [pid], decision: "approved", confirmBulk: true })).ok).toBe(true);
    actAs(ops);

    const rd = await readiness(pid);
    expect(rd.enforced).toBe(false);
    expect(rd.flags).toEqual(expect.arrayContaining(["legacy_record", "verification_not_documented"]));
    const [cp] = await asUser(client.id, (tx) => tx<{ snapshot: { contacts: { verification: unknown }[] }; assurance: Record<string, unknown> | null }[]>`
      select snapshot, assurance from client_prospects where id = ${pid}`);
    expect(cp!.snapshot.contacts[0]!.verification).toBeNull();
    expect(cp!.assurance?.deliverable_contact ?? false).toBe(false);

    // 19: adopting the policy later does not rewrite history: approval and published version stay.
    const [before] = await sql<{ approval_status: string; current_version_id: string }[]>`select approval_status, current_version_id from prospects where id = ${pid}`;
    await sql`update campaigns set settings = jsonb_set(settings, '{qualification_policy}', ${sql.json({ require_verification: true, require_eligibility: true } as never)}::jsonb) where id = ${A.legacy}`;
    const [after] = await sql<{ approval_status: string; current_version_id: string }[]>`select approval_status, current_version_id from prospects where id = ${pid}`;
    expect(after).toEqual(before);
    const now2 = await readiness(pid);
    expect(now2.outreach_ok).toBe(false); // but ordinary outreach now needs documented verification and eligibility
    const decisions = await sql`select 1 from approval_decisions where prospect_id = ${pid} and decision = 'approved'`;
    expect(decisions).toHaveLength(1);
  });

  it("17: the research context export reflects the campaign's current policy, exclusions and suppressions", async () => {
    actAs(ops);
    const ex = await addExclusion({ ok: false }, form({ workspaceId: A.ws, organisation: orgName("CUSTOMER"), reason: "existing_client" }));
    expect(ex.ok, ex.error).toBe(true);
    const ctx = await asUser(ops.id, (tx) => buildResearchContext(tx as never, A.campaign, { history: true }));
    expect(ctx!.import_schema_version).toBe("2.0");
    expect(ctx!.qualification_policy).toMatchObject({ adopted: true, verification_max_age_days: 10, require_eligibility: true });
    expect(ctx!.exclusions.map((e) => e.organisation)).toContain(orgName("CUSTOMER"));
    expect(ctx!.suppressions.map((s) => s.email)).toContain(mail("BULK2"));
    expect(ctx!.rejected_history!.map((h) => h.organisation)).toContain(orgName("REJECTED"));
    expect(JSON.stringify(ctx)).not.toContain(`PRIVATE-${RUN}`);
    // A campaign change is reflected immediately.
    await setPolicy(A.campaign, { verification_max_age_days: 45 });
    const ctx2 = await asUser(ops.id, (tx) => buildResearchContext(tx as never, A.campaign, { history: false }));
    expect(ctx2!.qualification_policy).toMatchObject({ verification_max_age_days: 45 });
    expect(ctx2!.rejected_history).toBeUndefined();
  });

  it("bulk verification updates apply only to the exact address and are idempotent", async () => {
    actAs(ops);
    const csv = ["email,provider,provider_result,status,verified_at", `${mail("NOELIG")},${ILLUSTRATIVE},deliverable,valid,${now()}`, `nobody@${RUN}.example,${ILLUSTRATIVE},deliverable,valid,${now()}`].join("\n");
    const first = await importVerificationUpdates({ campaignId: A.campaign, csv });
    expect(first.ok, first.error).toBe(true);
    expect(first.data!.verifications).toBe(1);
    expect(first.data!.unmatched).toHaveLength(1);
    const second = await importVerificationUpdates({ campaignId: A.campaign, csv });
    expect(second.data!.verifications).toBe(0);
    expect(second.data!.duplicates).toBe(1);
  });
});

describe("Security", () => {
  it("18: cross-workspace reads, imports and verification updates are denied", async () => {
    actAs(outsider);
    const parsed = parseResearchJson(researchFile([prospect("XWS", [{ email: mail("XWS") }])]));
    const check = await checkResearch({ workspaceId: A.ws, campaignId: A.campaign, prospects: parsed.prospects });
    expect(check.ok).toBe(false);
    const imp = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null },
      rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: false })), schemaVersion: "2.0", run: parsed.run, qc: parsed.qc, candidates: parsed.candidates });
    expect(imp.ok).toBe(false);
    const [c] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${ids.OK!} limit 1`;
    const ver = await recordVerification({ ok: false }, form({ prospectId: ids.OK!, contactId: c!.id, provider: "X", providerResult: "deliverable", status: "valid", verifiedAt: now() }));
    expect(ver.ok).toBe(false);
    const bulk = await importVerificationUpdates({ campaignId: A.campaign, csv: `email,provider,provider_result,verified_at\n${mail("OK")},X,deliverable,${now()}` });
    expect(bulk.ok && bulk.data!.verifications > 0).toBe(false);
    const rows = await asUser(outsider.id, (tx) => tx`select id from email_verifications where workspace_id = ${A.ws}`);
    expect(rows).toHaveLength(0);
    const ctx = await asUser(outsider.id, (tx) => buildResearchContext(tx as never, A.campaign, { history: true }));
    expect(ctx).toBeNull();
    // Verification history is append-only, even for workspace staff.
    const tamper = await asUser(ops.id, (tx) => tx`update email_verifications set status = 'valid' where email = ${mail("TEN")}`).catch((e: Error) => e);
    expect(tamper).toBeInstanceOf(Error);
  });

  it("illustrative research cannot be imported unless explicitly allowed", async () => {
    actAs(ops);
    process.env.ALLOW_ILLUSTRATIVE_DATA = "";
    try {
      const parsed = parseResearchJson(researchFile([prospect("ILL", [{ email: mail("ILL") }])]));
      const r = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null },
        rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: false })), schemaVersion: "2.0", run: parsed.run, qc: parsed.qc, candidates: parsed.candidates });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/illustrative/i);
    } finally {
      process.env.ALLOW_ILLUSTRATIVE_DATA = "1";
    }
  });

  it("21: the application never sends email", () => {
    const pkg = JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    for (const lib of ["nodemailer", "@sendgrid/mail", "resend", "postmark", "mailgun.js", "@aws-sdk/client-ses", "emailjs"]) expect(deps, lib).not.toContain(lib);
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f)) files.push(p); } };
    walk(path.resolve("src"));
    const offenders = files.filter((f) => /smtp|sendMail\(|createTransport\(|api\.sendgrid|api\.resend|auth\.admin\.inviteUserByEmail/i.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
