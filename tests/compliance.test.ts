/**
 * Contact source, privacy notice, suppression and launch-approval controls (migration 20261212000100).
 *
 * Synthetic data only: throwaway workspaces, ".example" domains and illustrative verification records,
 * removed at the end. Nothing contacts a provider and no email is sent.
 *
 * Times are taken from the database clock, so the checks hold even when the local database clock
 * differs from the host's.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toLocalInput } from "@/lib/format";
import { checkProspect, parseResearchJson } from "@/lib/research/format";
import { previewReadiness } from "@/lib/research/readiness";
import { effectivePolicy } from "@/lib/research/policy";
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
const { saveCampaign, saveScorecard, addExclusion, liftExclusion } = await import("@/server/actions/campaigns");
const { publishBatch } = await import("@/server/actions/batches");
const { checkResearch, importResearch } = await import("@/server/actions/research-import");
const { recordDecision } = await import("@/server/actions/review");
const { recordOutreachEvent, bulkRecordOutreach, recordResponse, setOutcome } = await import("@/server/actions/outreach");
const { setContactSource, recordLaunchApproval, resolveOptOut } = await import("@/server/actions/compliance");
const { suppressionExport, optOutRequests, privacyNoticeDeadlines } = await import("@/server/compliance");

const TZ = "Europe/London";
const ILLUSTRATIVE = "ExampleVerify (illustrative)";
let SKEW = 0;
const dbNow = () => new Date(Date.now() + SKEW);
const dbDay = (offset = 0) => new Date(dbNow().getTime() + offset * 86_400_000).toISOString().slice(0, 10);
const past = () => toLocalInput(new Date(dbNow().getTime() - 120_000), TZ);

let boss: TestUser, ops: TestUser, client: TestUser, client2: TestUser;
let WS = "", WS2 = "", CAMP = "", LEGACY = "";

interface C {
  email: string;
  d?: Partial<{ method: string; source_url: string | null; source_type: string | null; discovered_on: string | null; publication: string; excerpt: string | null }>;
  v?: Partial<{ provider: string; status: string; provider_result: string; verified_at: string; catch_all: boolean; provider_reference: string }>;
}
const orgName = (key: string) => `${createHash("sha256").update(key + RUN).digest("hex").slice(0, 12)} ${key}`;
const host = (key: string) => `${key.toLowerCase()}-${RUN}.example`;
const mail = (key: string, local = "director") => `${local}@${host(key)}`;
function contact(c: C) {
  const domain = c.email.split("@")[1];
  return {
    name: null, job_title: "Club Director", department: "Management", email: c.email, primary: true, email_type: "role_based",
    role_verification: { status: "confirmed", source: `https://${domain}/staff`, checked_on: dbDay(-2) },
    email_discovery: { method: "published_source", source_url: `https://${domain}/contact`, source_type: "official website", discovered_on: dbDay(-2), publication: "published", excerpt: null, notes: null, ...c.d },
    verifications: [{ provider: ILLUSTRATIVE, provider_result: "deliverable", status: "valid", verified_at: new Date(dbNow().getTime() - 86_400_000).toISOString(),
      provider_reference: "ILLUSTRATIVE", evidence: "Illustrative record. Not a real verification.", ...c.v }],
    eligibility: {
      recipient_jurisdiction: "United States", sender_jurisdiction: "United Kingdom", framework: "Illustrative", status: "eligible",
      basis: "Legitimate interests; business address published for enquiries", explanation: "Illustrative assessment.",
      source_urls: [`https://${domain}/contact`], evidence: "Illustrative.", assessed_on: dbDay(-1), assessed_by: "Illustrative test",
      conditions: null, review_by: null, unresolved_concerns: null, human_review_required: false, client_visible: true,
    },
  };
}
function prospect(key: string, c: Omit<C, "email"> & { email?: string } = {}, name?: string) {
  return {
    ref: key,
    organisation: { name: name ?? orgName(key), website: `https://www.${host(key)}`, country: "United States", city: "New York" },
    opportunity: { project_name: `Programme ${key}`, details: `Youth programme (${key}).`, why_selected: `Competitive youth club with touring history (${key}).` },
    qualification: { matches_target_profile: true, reasoning: `Competitive youth club (${key}).` },
    contacts: [contact({ email: c.email ?? mail(key), d: c.d, v: c.v })],
    sources: [{ title: `Club page ${key}`, url: `https://news.example/${RUN}/${key}`, published_on: "2026-11-20", accessed_on: dbDay(-2), finding: "Programme confirmed.", reliability: "primary_source", visibility: "client" }],
    score: { total: 8, max: 10, breakdown: [] },
    priority: "high", confidence: "medium",
  };
}
function file(prospects: unknown[]) {
  return JSON.stringify({
    schema_version: "2.0",
    research_run: { external_run_id: `compliance-${RUN}-${uuid().slice(0, 8)}`, research_date: dbDay(), prepared_by: "Illustrative compliance test", illustrative: true },
    accepted_prospects: prospects,
  });
}
async function load(campaignId: string, prospects: ReturnType<typeof prospect>[], ws = WS) {
  actAs(ops);
  const parsed = parseResearchJson(file(prospects));
  expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
  const check = await checkResearch({ workspaceId: ws, campaignId, prospects: parsed.prospects });
  expect(check.ok, check.error).toBe(true);
  const r = await importResearch({
    workspaceId: ws, campaignId, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: "compliance.json" },
    rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: true })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates,
  });
  expect(r.ok, r.error).toBe(true);
  const ids: Record<string, string> = {};
  for (const p of prospects) {
    const id = r.data!.imported.find((x) => x.name === p.organisation.name)?.id;
    if (id) ids[p.ref] = id;
  }
  return { ids, batchId: r.data!.batchId, skipped: r.data!.skipped, parsed, check: check.data! };
}
const readiness = (pid: string) => asUser(ops.id, async (tx) => (await tx<{ r: Readiness }[]>`select app.prospect_readiness(${pid}::uuid) as r`)[0]!.r);
const contactOf = async (pid: string) => (await sql<{ id: string; email: string; privacy_footer_type: string | null; privacy_info_provided_at: Date | null }[]>`
  select id, email, privacy_footer_type, privacy_info_provided_at from prospect_contacts where prospect_id = ${pid} order by sort limit 1`)[0]!;
async function setSettings(campaignId: string, patch: Record<string, unknown>) {
  await sql`update campaigns set settings = settings || ${sql.json(patch as never)}::jsonb where id = ${campaignId}`;
}
async function newCampaign(ws: string, name: string, policy: Record<string, unknown> | null) {
  actAs(ops);
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: ws, name, status: "active", approvalRequired: "true", messageApprovalRequired: "false", "s.client_timezone": TZ })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  const sc = await saveScorecard({ ok: false }, form({ campaignId: id, name: "Fit", threshold: "6", criteria: JSON.stringify([{ label: "Fit", points: 5 }, { label: "Timing", points: 5 }]) }));
  expect(sc.ok, sc.error).toBe(true);
  if (policy) await sql`update campaigns set settings = jsonb_set(settings, '{qualification_policy}', (settings->'qualification_policy') || ${sql.json(policy as never)}::jsonb) where id = ${id}`;
  return id;
}
async function workspace(name: string, slug: string) {
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: name, slug, timezone: TZ })));
  const id = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${id}`;
  trackOrg(w!.client_org_id);
  return id;
}
function addBusinessDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  let k = 0;
  while (k < n) { d.setUTCDate(d.getUTCDate() + 1); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) k++; }
  return d.toISOString().slice(0, 10);
}

const P: Record<string, string> = {};
let LOADED: Awaited<ReturnType<typeof load>>;
const SOURCE_POLICY = { official_website_source_only: true, require_privacy_footer_config: true, require_launch_approval: true, approved_providers: [ILLUSTRATIVE], recipient_jurisdictions: ["United States"], sender_jurisdiction: "United Kingdom" };

beforeAll(async () => {
  const [{ t }] = await sql<{ t: number }[]>`select extract(epoch from now())::float8 * 1000 as t`;
  SKEW = Number(t) - Date.now();
  boss = await createTestUser("super_admin", "Compliance Boss");
  ops = await createTestUser("operations", "Compliance Ops");
  client = await createTestUser("client", "Compliance Client");
  client2 = await createTestUser("client", "Compliance Client Two");
  WS = await workspace(`Compliance ${RUN}`, `compliance-${RUN}`);
  actAs(boss);
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: ops.id, role: "operations", canPublish: "on", canDelete: "on" }))).error).toBeUndefined();
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS, userId: client.id, role: "client_reviewer" }))).error).toBeUndefined();
  WS2 = await workspace(`Compliance two ${RUN}`, `compliance-two-${RUN}`);
  actAs(boss);
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS2, userId: ops.id, role: "operations", canPublish: "on" }))).error).toBeUndefined();
  expect((await saveMembership({ ok: false }, form({ workspaceId: WS2, userId: client2.id, role: "client_reviewer" }))).error).toBeUndefined();
  CAMP = await newCampaign(WS, `Source-controlled ${RUN}`, SOURCE_POLICY);
  LEGACY = await newCampaign(WS, `Standard policy ${RUN}`, null);

  LOADED = await load(CAMP, [
    prospect("GOOD"),
    prospect("NOURL", { d: { source_url: null, source_type: "official website" } }),
    prospect("UNPUB", { d: { method: "provider_pattern", publication: "inferred" } }),
    prospect("THIRD", { d: { source_url: `https://directory-${RUN}.example/clubs/third` } }),
    prospect("NODATE", { d: { discovered_on: null } }),
    prospect("HIST", { d: { method: "provider_lookup", source_type: "Hunter discovery, confirmed on the official website" } }),
    prospect("BADVER", { v: { status: "invalid", provider_result: "undeliverable" } }),
    prospect("OLDVER", { v: { verified_at: new Date(dbNow().getTime() - 45 * 86_400_000).toISOString() } }),
    prospect("PENDING"),
    prospect("OPTORG"),
  ]);
  Object.assign(P, LOADED.ids);
  expect(Object.keys(P).sort()).toEqual(["BADVER", "GOOD", "HIST", "NODATE", "NOURL", "OLDVER", "OPTORG", "PENDING", "THIRD", "UNPUB"]);
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

// =============================================================================================
// 1. Contact source rules (enforced in the database; the import preview agrees)
// =============================================================================================
describe("1. Official-website source rules", () => {
  const cases: [string, string][] = [
    ["NOURL", "exact official website page where this address is published is not recorded"],
    ["UNPUB", "not recorded as published there"],
    ["THIRD", "is not on the organisation's official website"],
    ["NODATE", "original collection date of this address is not recorded"],
    ["HIST", "privacy footer type (A, B or C) for this address is not recorded"],
  ];
  it.each(cases)("%s is blocked at the database with the right reason", async (key, reason) => {
    const r = await readiness(P[key]!);
    expect(r.publish_ok).toBe(false);
    expect(r.state).toBe("contact_unavailable");
    expect(r.reason).toContain(reason);
  });

  it("the import preview reports the same reasons as the database", async () => {
    const [c] = await sql<{ settings: Record<string, unknown> }[]>`select settings from campaigns where id = ${CAMP}`;
    const pol = effectivePolicy(c!.settings);
    for (const [key] of cases) {
      const p = LOADED.parsed.prospects.find((x) => x.organisation.name === orgName(key))!;
      const pr = previewReadiness(p, pol, null, 6, dbNow().getTime());
      expect(pr.accepted, key).toBe(false);
      expect(pr.reason, key).toBe((await readiness(P[key]!)).reason);
    }
  });

  it("a compliant official-website address passes the source rule and is typed A at import", async () => {
    expect((await contactOf(P.GOOD!)).privacy_footer_type).toBe("A");
    expect((await readiness(P.GOOD!)).publish_ok).toBe(true);
  });

  it("invalid and outdated verifications block", async () => {
    const bad = await readiness(P.BADVER!);
    expect(bad.publish_ok).toBe(false);
    expect(bad.state).toBe("verification_failed");
    const old = await readiness(P.OLDVER!);
    expect(old.publish_ok).toBe(false);
    expect(old.state).toBe("reverification_required");
  });

  it("a historical (type B) address needs the client's written approval recorded", async () => {
    const ct = await contactOf(P.HIST!);
    actAs(ops);
    const noRef = await setContactSource({ ok: false }, form({ contactId: ct.id, footerType: "B", historicalApproval: "" }));
    expect(noRef.ok).toBe(false);
    // Bypassing the form: the database still refuses readiness without the approval reference.
    await sql`update prospect_contacts set privacy_footer_type = 'B', historical_source_approval = null where id = ${ct.id}`;
    expect((await readiness(P.HIST!)).reason).toContain("needs the client's written approval");
    // Type A is refused for a provider-discovered address.
    await sql`update prospect_contacts set privacy_footer_type = 'A' where id = ${ct.id}`;
    expect((await readiness(P.HIST!)).reason).toContain("Footer type A applies only");
    const ok = await setContactSource({ ok: false }, form({ contactId: ct.id, footerType: "B", historicalApproval: "Illustrative written approval, test document 1" }));
    expect(ok.ok, ok.error).toBe(true);
    expect((await readiness(P.HIST!)).publish_ok).toBe(true);
  });

  it("a campaign without the new policy keys is unchanged (other clients' policies)", async () => {
    const { ids } = await load(LEGACY, [prospect("LEGACYUNPUB", { d: { method: "provider_pattern", publication: "inferred", source_url: null, discovered_on: null } })]);
    const r = await readiness(ids.LEGACYUNPUB!);
    expect(r.publish_ok, r.reason ?? "").toBe(true);
  });

  it("a blocked address cannot be marked ready or recorded as sent, even by direct update", async () => {
    await expect(asUser(ops.id, (tx) => tx`update prospects set outreach_status = 'ready' where id = ${P.UNPUB!}`)).rejects.toThrow(/OUTREACH_BLOCKED/);
    actAs(ops);
    const sent = await recordOutreachEvent({ ok: false }, form({ prospectId: P.UNPUB!, kind: "initial", occurredAt: past(), recipientEmail: mail("UNPUB"), subject: "Tour", body: "Hello" }));
    expect(sent.ok).toBe(false);
  });
});

// =============================================================================================
// 2. Client approval, privacy notice configuration and the launch gate
// =============================================================================================
describe("2. Send-ready gate", () => {
  beforeAll(async () => {
    actAs(ops);
    const pub = await publishBatch({ ok: false }, form({ id: LOADED.batchId, confirm: "yes" }));
    expect(pub.ok, pub.error).toBe(true);
    actAs(client);
    const d = await recordDecision({ prospectIds: [P.GOOD!, P.OPTORG!], decision: "approved", confirmBulk: true });
    expect(d.ok, d.error).toBe(true);
  });
  const ready = (pid: string) => { actAs(ops); return bulkRecordOutreach({ prospectIds: [pid], kind: "ready", occurredAt: past(), confirmed: true }); };

  it("missing client prospect approval blocks", async () => {
    const r = await readiness(P.PENDING!);
    expect(r.outreach_ok).toBe(false);
    expect(r.state).toBe("awaiting_client_approval");
    expect((await ready(P.PENDING!)).data?.blocked[0]?.reason).toMatch(/Client approval is required/);
  });

  it("a missing privacy notice URL blocks send-ready status", async () => {
    const r = await readiness(P.GOOD!);
    expect(r.outreach_ok).toBe(false);
    expect(r.reason).toBe("The approved privacy notice URL is not configured for this campaign.");
    expect((await ready(P.GOOD!)).data?.blocked[0]?.reason).toMatch(/privacy notice URL/);
    await expect(asUser(ops.id, (tx) => tx`update prospects set outreach_status = 'ready' where id = ${P.GOOD!}`)).rejects.toThrow(/privacy notice URL/);
  });

  it("every other privacy item, then written launch approval, is required", async () => {
    await setSettings(CAMP, { privacy_notice_url: "https://privacy.example/notice" });
    expect((await readiness(P.GOOD!)).reason).toMatch(/publication date of the privacy notice/);
    await setSettings(CAMP, { privacy_notice_published_on: dbDay(-1) });
    expect((await readiness(P.GOOD!)).reason).toMatch(/sender identity/);
    await setSettings(CAMP, { sender_identity: "Illustrative Sender, Tours Lead" });
    expect((await readiness(P.GOOD!)).reason).toMatch(/postal address/);
    await setSettings(CAMP, { sender_postal_address: "1 Example Street, Example Town" });
    expect((await readiness(P.GOOD!)).reason).toMatch(/opt-out wording/);
    await setSettings(CAMP, { opt_out_wording: "Reply 'unsubscribe' and we will not contact you again." });
    expect((await readiness(P.GOOD!)).reason).toMatch(/footer text for source type A/);
    await setSettings(CAMP, { footer_text_a: "Illustrative footer A." });
    expect((await readiness(P.GOOD!)).reason).toBe("Written client launch approval for this campaign has not been recorded.");
    expect((await ready(P.GOOD!)).data?.blocked[0]?.reason).toMatch(/launch approval/);
  });

  it("privacy settings can be changed through the versioned settings patch, with history", async () => {
    const { applyPolicyPatch } = await import("@/lib/research/policy-patch");
    const [{ v }] = await sql<{ v: number }[]>`select settings_version as v from campaigns where id = ${CAMP}`;
    const dry = await asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: CAMP, patch: {}, note: "Illustrative", dryRun: true,
      settings: { sender_postal_address: "2 Example Road, Example Town" } }));
    expect(dry.changed).toEqual(["Setting: Sender postal address (privacy footer)"]);
    await expect(asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: CAMP, patch: {}, note: "x", settings: { objective: "x" } }))).rejects.toThrow(/INVALID/);
    const done = await asUser(ops.id, (tx) => applyPolicyPatch(tx, { userId: ops.id, campaignId: CAMP, patch: {}, note: "Illustrative address change",
      settings: { sender_postal_address: "2 Example Road, Example Town" } }));
    expect(done.version).toBe(v + 1);
    const [r] = await sql<{ changed_fields: string[] }[]>`select changed_fields from campaign_revisions where campaign_id = ${CAMP} and version = ${v + 1}`;
    expect(r!.changed_fields).toEqual(["Setting: Sender postal address (privacy footer)"]);
    expect((await readiness(P.GOOD!)).reason).toMatch(/launch approval/);
  });

  it("only a super administrator can record launch approval, with a written reference", async () => {
    actAs(ops);
    await expect(recordLaunchApproval({ ok: false }, form({ campaignId: CAMP, approvedOn: dbDay(-1), approvedBy: "Client", reference: "Illustrative approval" }))).rejects.toThrow(/NEXT_REDIRECT/);
    await expect(asUser(ops.id, (tx) => tx`update campaigns set launch_approved_on = current_date, launch_approved_by_name = 'x', launch_approval_reference = 'xxxxxxxxxxxx' where id = ${CAMP}`)).rejects.toThrow(/PERMISSION/);
    actAs(boss);
    expect((await recordLaunchApproval({ ok: false }, form({ campaignId: CAMP, approvedOn: dbDay(-1), approvedBy: "Client", reference: "short" }))).ok).toBe(false);
    const ok = await recordLaunchApproval({ ok: false }, form({ campaignId: CAMP, approvedOn: dbDay(-1), approvedBy: "Illustrative client", reference: "Illustrative written approval, test document 2" }));
    expect(ok.ok, ok.error).toBe(true);
    const r = await readiness(P.GOOD!);
    expect(r.state).toBe("approved_ready_for_outreach");
    const m = await ready(P.GOOD!);
    expect(m.ok, m.error).toBe(true);
    expect(m.data?.blocked).toEqual([]);
  });
});

// =============================================================================================
// 3. Opt-out and suppression
// =============================================================================================
describe("3. Opt-out and suppression", () => {
  const A = () => mail("GOOD");
  let draftId = "", scheduledId = "", optId = "";

  beforeAll(async () => {
    actAs(ops);
    // A scheduled send in two days, an unsent draft and a pending follow-up date, all before the opt-out arrives.
    const s = await recordOutreachEvent({ ok: false }, form({ prospectId: P.GOOD!, kind: "scheduled", occurredAt: toLocalInput(new Date(dbNow().getTime() + 2 * 86_400_000), TZ), recipientEmail: A(), subject: "Tour", body: "Hello" }));
    expect(s.ok, s.error).toBe(true);
    scheduledId = (await sql<{ id: string }[]>`select id from outreach_events where prospect_id = ${P.GOOD!} and kind = 'scheduled'`)[0]!.id;
    const [row] = await asUser(ops.id, (tx) => tx<{ id: string }[]>`insert into outreach_drafts (prospect_id, workspace_id, recipient_email, subject, body, status, version, created_by)
      values (${P.GOOD!}, ${WS}, ${A()}, 'Follow-up', 'Draft body', 'draft', 1, ${ops.id}) returning id`);
    draftId = row!.id;
    await sql`update prospects set next_follow_up_on = ${dbDay(5)}::date where id = ${P.GOOD!}`;
  });

  it("an unsubscribe received in the mailbox is recorded manually with date, channel and a two-business-day deadline", async () => {
    actAs(ops);
    const r = await addExclusion({ ok: false }, form({ workspaceId: WS, campaignId: CAMP, domainOrEmail: A(), reason: "opt_out", level: "contact",
      requestedOn: dbDay(-1), requestChannel: "Reply to the outreach mailbox", notes: "Illustrative opt-out" }));
    expect(r.ok, r.error).toBe(true);
    const [x] = await sql<{ id: string; scope: string; requested_on: string; response_due_on: string; resolution_status: string; request_channel: string; is_suppression: boolean }[]>`
      select id, scope, requested_on::text, response_due_on::text, resolution_status, request_channel, is_suppression from exclusions where workspace_id = ${WS} and domain_or_email = ${A()}`;
    optId = x!.id;
    expect(x).toMatchObject({ scope: "workspace", requested_on: dbDay(-1), resolution_status: "open", request_channel: "Reply to the outreach mailbox", is_suppression: true });
    expect(x!.response_due_on).toBe(addBusinessDays(dbDay(-1), 2));
  });

  it("outreach is blocked immediately", async () => {
    const r = await readiness(P.GOOD!);
    expect(r.outreach_ok).toBe(false);
    expect(r.state).toBe("outreach_blocked");
    actAs(ops);
    const f = await recordOutreachEvent({ ok: false }, form({ prospectId: P.GOOD!, kind: "initial", occurredAt: past(), recipientEmail: A(), subject: "Tour", body: "Hello" }));
    expect(f.ok).toBe(false);
    expect(f.error).toMatch(/suppressed/i);
  });

  it("pending follow-ups, drafts and scheduled sends are cancelled", async () => {
    const [p] = await sql<{ next_follow_up_on: string | null; outreach_status: string }[]>`select next_follow_up_on, outreach_status from prospects where id = ${P.GOOD!}`;
    expect(p!.next_follow_up_on).toBeNull();
    expect(p!.outreach_status).toBe("paused");
    expect((await sql<{ status: string }[]>`select status from outreach_drafts where id = ${draftId}`)[0]!.status).toBe("superseded");
    const [e] = await sql<{ cancelled_at: Date | null }[]>`select cancelled_at from outreach_events where id = ${scheduledId}`;
    expect(e!.cancelled_at).not.toBeNull();
  });

  it("no exception can schedule a send to a suppressed address", async () => {
    actAs(ops);
    const r = await recordOutreachEvent({ ok: false }, form({ prospectId: P.GOOD!, kind: "scheduled", occurredAt: toLocalInput(new Date(dbNow().getTime() + 86_400_000), TZ),
      recipientEmail: A(), subject: "Tour", body: "Hello", isException: "on", exceptionReason: "Illustrative attempt to override" }));
    expect(r.ok).toBe(false);
  });

  it("an organisation-wide unsubscribe cannot be reactivated by clearing do-not-contact or by operations staff", async () => {
    actAs(ops);
    const resp = await recordResponse({ ok: false }, form({ prospectId: P.OPTORG!, receivedAt: past(), category: "unsubscribe", content: "Please remove us.", suppressionScope: "organisation" }));
    expect(resp.ok, resp.error).toBe(true);
    const [p] = await sql<{ do_not_contact: boolean }[]>`select do_not_contact from prospects where id = ${P.OPTORG!}`;
    expect(p!.do_not_contact).toBe(true);
    await expect(asUser(ops.id, (tx) => tx`update prospects set do_not_contact = false where id = ${P.OPTORG!}`)).rejects.toThrow(/PROTECTED/);
    const out = await setOutcome({ ok: false }, form({ prospectId: P.OPTORG!, outcome: "not_established", doNotContact: "", note: "Illustrative reactivation attempt" }));
    const [after] = await sql<{ do_not_contact: boolean }[]>`select do_not_contact from prospects where id = ${P.OPTORG!}`;
    expect(after!.do_not_contact, JSON.stringify(out)).toBe(true);
    const [x] = await sql<{ id: string; request_channel: string; response_due_on: string }[]>`select id, request_channel, response_due_on::text from exclusions where workspace_id = ${WS} and level = 'organisation' and reason = 'opt_out'`;
    expect(x!.request_channel).toMatch(/mailbox/);
    const lift = await liftExclusion({ ok: false }, form({ id: x!.id, reason: "Illustrative attempt to lift" }));
    expect(lift.ok).toBe(false);
  });

  it("re-importing a suppressed address does not make it eligible", async () => {
    const again = await load(CAMP, [prospect("REIMPORT", { email: A() })]);
    if (again.ids.REIMPORT) {
      const r = await readiness(again.ids.REIMPORT);
      expect(r.publish_ok).toBe(false);
      expect(r.state).toBe("outreach_blocked");
    } else {
      expect(again.skipped.length).toBe(1);
    }
    expect(again.check.checks.find((x) => x.suppressed)).toBeTruthy();
  });

  it("the opt-out shows on the compliance list and can be marked resolved; the suppression stays", async () => {
    const open = await asUser(ops.id, (tx) => optOutRequests(tx, WS));
    expect(open.find((o) => o.id === optId)?.due_state).not.toBe("resolved");
    actAs(ops);
    expect((await resolveOptOut({ ok: false }, form({ id: optId, note: "Illustrative confirmation sent" }))).ok).toBe(true);
    const [x] = await sql<{ resolution_status: string; lifted_at: Date | null }[]>`select resolution_status, lifted_at from exclusions where id = ${optId}`;
    expect(x).toMatchObject({ resolution_status: "resolved", lifted_at: null });
    expect((await readiness(P.GOOD!)).outreach_ok).toBe(false);
  });

  it("the client's suppression list exports, and only that client's", async () => {
    const mine = await asUser(ops.id, (tx) => suppressionExport(tx, WS));
    expect(mine.headers).toContain("Response due");
    expect(mine.rows.some((r) => r[1] === A() && r[5] === "Reply to the outreach mailbox")).toBe(true);
    const other = await asUser(ops.id, (tx) => suppressionExport(tx, WS2));
    expect(other.rows.some((r) => r[1] === A())).toBe(false);
  });
});

// =============================================================================================
// 4. Article 14 deadlines, workspace isolation
// =============================================================================================
describe("4. Privacy-notice deadlines and isolation", () => {
  it("tracks collection date + one month, flags overdue records and records provision on first outreach", async () => {
    const ct = await contactOf(P.THIRD!);
    actAs(ops);
    expect((await setContactSource({ ok: false }, form({ contactId: ct.id, footerType: "A", collectedOn: dbDay(-40) }))).ok).toBe(true);
    const rows = await asUser(ops.id, (tx) => privacyNoticeDeadlines(tx, WS));
    const third = rows.find((r) => r.contact_id === ct.id)!;
    expect(third.notice_status).toBe("overdue");
    const hist = rows.find((r) => r.prospect_id === P.HIST!)!;
    expect(hist.collected_on).toBe(dbDay(-2));
    expect(["open", "due_soon"]).toContain(hist.notice_status);
    // A compliant address becomes send-ready; recording the first email to it marks the privacy notice as provided.
    const { ids, batchId } = await load(CAMP, [prospect("SENDER")]);
    actAs(ops);
    expect((await publishBatch({ ok: false }, form({ id: batchId, confirm: "yes" }))).ok).toBe(true);
    actAs(client);
    expect((await recordDecision({ prospectIds: [ids.SENDER!], decision: "approved", confirmBulk: true })).ok).toBe(true);
    expect((await asUser(ops.id, (tx) => privacyNoticeDeadlines(tx, WS))).find((r) => r.prospect_id === ids.SENDER)?.notice_status).toBe("open");
    actAs(ops);
    const sent = await recordOutreachEvent({ ok: false }, form({ prospectId: ids.SENDER!, kind: "initial", occurredAt: past(), recipientEmail: mail("SENDER"), subject: "Tour", body: "Hello" }));
    expect(sent.ok, sent.error).toBe(true);
    expect((await contactOf(ids.SENDER!)).privacy_info_provided_at).not.toBeNull();
    const after = await asUser(ops.id, (tx) => privacyNoticeDeadlines(tx, WS));
    expect(after.find((r) => r.prospect_id === ids.SENDER)).toBeUndefined();
  });

  it("another client's users see none of this workspace's suppressions, deadlines or readiness", async () => {
    const ex = await asUser(client2.id, (tx) => tx`select id from exclusions where workspace_id = ${WS}`);
    expect(ex.length).toBe(0);
    const dl = await asUser(client2.id, (tx) => tx`select contact_id from privacy_notice_deadlines where workspace_id = ${WS}`);
    expect(dl.length).toBe(0);
    await expect(asUser(client2.id, (tx) => tx`select app.prospect_readiness(${P.GOOD!}::uuid)`)).rejects.toThrow(/PERMISSION/);
    await expect(asUser(client2.id, (tx) => tx`update campaigns set launch_approved_on = null where id = ${CAMP}`)).resolves.toBeDefined();
    const [c] = await sql<{ launch_approved_on: string | null }[]>`select launch_approved_on::text from campaigns where id = ${CAMP}`;
    expect(c!.launch_approved_on).not.toBeNull();
  });
});

// =============================================================================================
// 5. A complete research JSON fills every compliance field on import (no manual entry)
// =============================================================================================
describe("5. Research JSON import populates the compliance fields", () => {
  const withContactSource = (p: ReturnType<typeof prospect>) => {
    (p.sources as unknown[]).push({ title: `Staff page ${p.ref}`, url: p.contacts[0]!.email_discovery.source_url, published_on: null, accessed_on: dbDay(-2),
      finding: "Publishes the club director's address (mailto link).", reliability: "primary_source", visibility: "client", related_to: { kind: "contact", contact: 1, criterion: null } });
    return p;
  };
  const declare = (p: ReturnType<typeof prospect>, footer: string) => {
    (p.contacts[0]!.email_discovery as Record<string, unknown>).privacy_footer_type = footer;
    return p;
  };
  let ids: Record<string, string> = {};
  let parsed: Awaited<ReturnType<typeof load>>["parsed"];

  beforeAll(async () => {
    const r = await load(CAMP, [
      withContactSource(declare(prospect("FULL", { d: { excerpt: "Club director: mailto link on the staff page" } }), "A")),
      declare(prospect("CLAIMA", { d: { source_url: `https://directory-${RUN}.example/clubs/claima` } }), "A"),
      declare(prospect("CLAIMB", { d: { method: "provider_lookup", source_type: "Hunter discovery, confirmed on the official website" } }), "B"),
      prospect("JOBPOST", { d: { source_type: "job posting" } }),
    ]);
    ids = r.ids; parsed = r.parsed;
  });

  it("source category, exact source URL, collection date, evidence, verification and footer type A are all recorded", async () => {
    const [c] = await sql<Record<string, unknown>[]>`
      select email_discovery_method, email_publication, email_source_url, email_source_type, email_discovered_on::text as collected, email_source_excerpt,
             privacy_footer_type, historical_source_approval from prospect_contacts where prospect_id = ${ids.FULL!} and is_primary`;
    expect(c).toMatchObject({
      email_discovery_method: "published_source", email_publication: "published", email_source_url: `https://${host("FULL")}/contact`,
      email_source_type: "official website", collected: dbDay(-2), email_source_excerpt: "Club director: mailto link on the staff page",
      privacy_footer_type: "A", historical_source_approval: null,
    });
    const [v] = await sql<{ provider: string; status: string; provider_result: string; verified_at: Date | null; evidence: string | null }[]>`
      select provider, status, provider_result, verified_at, evidence from email_verifications where prospect_id = ${ids.FULL!}`;
    expect(v).toMatchObject({ provider: ILLUSTRATIVE, status: "valid", provider_result: "deliverable" });
    expect(v!.verified_at).not.toBeNull();
    expect(v!.evidence).toBeTruthy();
    const ev = await sql<{ url: string; contact_id: string | null }[]>`select url, contact_id from prospect_evidence where prospect_id = ${ids.FULL!} and contact_id is not null`;
    expect(ev.map((e) => e.url)).toEqual([`https://${host("FULL")}/contact`]);
    const [e] = await sql<{ status: string }[]>`select status from eligibility_assessments where prospect_id = ${ids.FULL!}`;
    expect(e!.status).toBe("eligible");
    // Passes the source rule with no manual step; nothing is approved automatically and the gates still apply.
    const r = await readiness(ids.FULL!);
    expect(r.publish_ok, r.reason ?? "").toBe(true);
    const [p] = await sql<{ approval_status: string; outreach_status: string; score_total: number }[]>`select approval_status, outreach_status, score_total from prospects where id = ${ids.FULL!}`;
    expect(p!.approval_status).not.toBe("approved");
    expect(p!.outreach_status).toBe("not_contacted");
    expect(Number(p!.score_total)).toBe(8);
    expect(checkProspect(parsed.prospects.find((x) => x.ref === "FULL")!, null).filter((i) => i.field?.includes("privacy_footer_type"))).toEqual([]);
  });

  it("a declared footer type is never taken from the file: unsupported A, historical B and job postings get none and are blocked", async () => {
    for (const key of ["CLAIMA", "CLAIMB", "JOBPOST"]) {
      expect((await contactOf(ids[key]!)).privacy_footer_type, key).toBeNull();
      expect((await readiness(ids[key]!)).publish_ok, key).toBe(false);
    }
    const warn = (key: string) => checkProspect(parsed.prospects.find((x) => x.ref === key)!, null).filter((i) => i.field?.includes("privacy_footer_type")).map((i) => i.message).join(" ");
    expect(warn("CLAIMA")).toMatch(/footer type A is declared, but the recorded source does not show/);
    expect(warn("CLAIMB")).toMatch(/footer type B is for historical records only/);
  });

  it("the research instructions and context explain the official-website rule", async () => {
    const { claudeInstructions, RESEARCH_JSON_SCHEMA } = await import("@/lib/research/claude-kit");
    const [c] = await sql<{ settings: Record<string, unknown> }[]>`select settings from campaigns where id = ${CAMP}`;
    expect(claudeInstructions({ policy: effectivePolicy(c!.settings), campaign: "x" })).toMatch(/Official-website sources only/);
    expect(JSON.stringify(RESEARCH_JSON_SCHEMA)).toContain("privacy_footer_type");
  });
});

describe("Apollo.io Email Validation results (migration 20261220000100)", () => {
  const APOLLO = "Apollo.io";
  const at = (days: number) => new Date(dbNow().getTime() - days * 86_400_000).toISOString();
  const v = (provider_result: string, status: string, extra: Partial<NonNullable<C["v"]>> = {}) =>
    ({ provider: APOLLO, provider_result, status, verified_at: at(1), provider_reference: "illustrative-request-id", ...extra });
  let ids: Record<string, string> = {};
  let other: Record<string, string> = {};
  let apolloCamp = "", apolloBatch = "";

  beforeAll(async () => {
    apolloCamp = await newCampaign(WS, `Apollo approved ${RUN}`, { ...SOURCE_POLICY, approved_providers: [APOLLO], verification_max_age_days: 30 });
    const legacyCamp = await newCampaign(WS, `Hunter and ZeroBounce only ${RUN}`, { ...SOURCE_POLICY, approved_providers: ["Hunter", "ZeroBounce"], verification_max_age_days: 30 });
    ({ ids, batchId: apolloBatch } = await load(apolloCamp, [
      prospect("APVALID", { v: v("validated", "valid") }),
      prospect("APNOTVAL", { v: v("not_validated", "valid") }),
      prospect("APCATCH", { v: v("not_validated", "catch_all", { catch_all: true }) }),
      prospect("APSTORED", { v: v("verified", "valid") }),
      prospect("APLIKELY", { v: v("likely to engage", "valid") }),
      prospect("APOLD", { v: v("validated", "valid", { verified_at: at(31) }) }),
      prospect("APLOOKUP", { v: v("validated", "valid"), d: { method: "provider_lookup", publication: "inferred", source_url: null, source_type: "Apollo.io database", excerpt: null } }),
    ]));
    ({ ids: other } = await load(legacyCamp, [prospect("APNOTAPPROVED", { v: v("validated", "valid") })]));
  });

  it("the database and the importer read Apollo's wording the same way", async () => {
    const { providerResultMeaning } = await import("@/lib/research/verification");
    for (const w of ["validated", "not_validated", "not validated", "verified", "likely to engage", "extrapolated", "guessed", "update required", "unavailable", "unverified", "deliverable", "catch-all"]) {
      const [r] = await sql<{ m: string | null }[]>`select app.verification_meaning(${w}) as m`;
      expect(r!.m, w).toBe(providerResultMeaning(w));
    }
    expect(providerResultMeaning("validated")).toBe("valid");
    expect(providerResultMeaning("verified")).toBeNull();
  });

  it("only a 'validated' Email Validation result from an approved provider passes the gate", async () => {
    const ok = await readiness(ids.APVALID!);
    expect(ok.publish_ok, ok.reason ?? "").toBe(true);
    const rec = await sql<{ status: string; provider: string; provider_result: string }[]>`select status, provider, provider_result from email_verifications where prospect_id = ${ids.APVALID!}`;
    expect(rec).toEqual([{ status: "valid", provider: APOLLO, provider_result: "validated" }]);
  });

  it("not_validated, catch-all and Apollo's stored labels are never valid", async () => {
    for (const key of ["APNOTVAL", "APCATCH", "APSTORED", "APLIKELY"]) {
      const r = await readiness(ids[key]!);
      expect(r.publish_ok, key).toBe(false);
      expect(["verification_failed", "verification_incomplete"], `${key}: ${r.state}`).toContain(r.state);
      const [rec] = await sql<{ status: string }[]>`select status from email_verifications where prospect_id = ${ids[key]!}`;
      expect(rec!.status, key).not.toBe("valid");
    }
  });

  it("the 30-day freshness rule, the official-website rule and the approved-provider list still apply", async () => {
    expect((await readiness(ids.APOLD!)).state).toBe("reverification_required");
    const lookup = await readiness(ids.APLOOKUP!);
    expect(lookup.publish_ok).toBe(false);
    expect(lookup.state).toBe("contact_unavailable");
    const legacy = await readiness(other.APNOTAPPROVED!);
    expect(legacy.publish_ok).toBe(false);
    expect(legacy.state).toBe("verification_failed");
  });

  it("an approved Apollo 'validated' contact clears the outreach readiness gate; not_validated never does", async () => {
    // Same privacy-notice settings as the source-controlled campaign, then the client's written launch approval.
    const [src] = await sql<{ settings: Record<string, unknown> }[]>`select settings from campaigns where id = ${CAMP}`;
    const { qualification_policy: _q, ...rest } = src!.settings;
    await setSettings(apolloCamp, rest);
    actAs(ops);
    expect((await publishBatch({ ok: false }, form({ id: apolloBatch, confirm: "yes" }))).ok).toBe(true);
    actAs(client);
    expect((await recordDecision({ prospectIds: [ids.APVALID!], decision: "approved", confirmBulk: true })).ok).toBe(true);
    actAs(boss);
    expect((await recordLaunchApproval({ ok: false }, form({ campaignId: apolloCamp, approvedOn: dbDay(-1), approvedBy: "Illustrative client", reference: "Illustrative written approval, Apollo test" }))).ok).toBe(true);
    const r = await readiness(ids.APVALID!);
    expect(r.state, r.reason ?? "").toBe("approved_ready_for_outreach");
    expect(r.outreach_ok).toBe(true);
    actAs(ops);
    const m = await bulkRecordOutreach({ prospectIds: [ids.APVALID!], kind: "ready", occurredAt: past(), confirmed: true });
    expect(m.ok, m.error).toBe(true);
    expect(m.data?.blocked).toEqual([]);
    for (const key of ["APNOTVAL", "APCATCH", "APSTORED", "APLIKELY"]) expect((await readiness(ids[key]!)).outreach_ok, key).toBe(false);
  });

  it("the research instructions, schema and context export say how to record Apollo results", async () => {
    const { claudeInstructions, RESEARCH_JSON_SCHEMA } = await import("@/lib/research/claude-kit");
    const { buildResearchContext, contextMarkdown } = await import("@/server/research-context");
    const text = claudeInstructions();
    expect(text).toMatch(/only an Apollo Email Validation check is a verification/);
    expect(text).toMatch(/are discovery data, not verification/);
    expect(JSON.stringify(RESEARCH_JSON_SCHEMA)).toContain("not_validated");
    const ctx = await asUser(ops.id, (tx) => buildResearchContext(tx as never, CAMP, { history: false }));
    expect(ctx!.verification_recording_notes.join(" ")).toMatch(/Apollo\.io/);
    expect(contextMarkdown(ctx!)).toMatch(/Only "validated" may be recorded as "valid"/);
  });
});

