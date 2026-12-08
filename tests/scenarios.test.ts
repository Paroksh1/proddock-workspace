/**
 * Operational scenarios A–L (spec §29), run end to end against the local database.
 *
 * Server actions are the real application code. Only two things are replaced: the session lookup
 * in `@/lib/auth` (so a test can act as a given user) and Next's cache revalidation. Every query
 * still runs through `asUser`, so row-level security and the database workflow functions apply.
 * HTTP checks sign in through Supabase Auth and call the running dev server and PostgREST.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addDays, ymdInTz, fromLocalInput } from "@/lib/format";
import { session, sql, createTestUser, actAs, run, form, asUser, signIn, appIsUp, cleanup, trackOrg, APP_URL, RUN, type TestUser } from "./support/harness";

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
const { saveCampaign, addExclusion } = await import("@/server/actions/campaigns");
const { saveBatch, setBatchStatus, publishBatch } = await import("@/server/actions/batches");
const actions = await import("@/server/actions/prospects");
const { publishRevision } = actions;
/** Form payloads omit optional fields; the action's zod schema fills them in, exactly as for the browser form. */
const saveProspect = (x: Record<string, unknown>) => actions.saveProspect(x as Parameters<typeof actions.saveProspect>[0]);
const { recordDecision } = await import("@/server/actions/review");
const { recordOutreachEvent, recordResponse, saveMeeting, saveEmailDraft } = await import("@/server/actions/outreach");
const { createReport, saveReportDraft, publishReport } = await import("@/server/actions/reports");
const { addComment } = await import("@/server/actions/comments");

let boss: TestUser; // super admin
let ops: TestUser; // operations, member of A
let ops2: TestUser; // second operations member of A (scenario J)
let reviewer: TestUser; // client reviewer, workspace A
let viewer: TestUser; // client viewer, workspace A
let rival: TestUser; // client reviewer, workspace B

const A = { ws: "", slug: "", campaign: "", batch: "", prospects: [] as string[] };
const B = { ws: "", slug: "", campaign: "", batch: "", prospect: "" };

let serverUp = false;

/** Dates relative to today in the test workspaces' time zone, so the suite never records future activity. */
const TZ = "Europe/London";
const day = (offset: number) => addDays(ymdInTz(new Date(), TZ), offset);

async function newWorkspace(name: string) {
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `${name} ${RUN}`, slug: `${name.toLowerCase()}-${RUN}`, timezone: "Europe/London" })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ slug: string; client_org_id: string }[]>`select slug, client_org_id from workspaces where id = ${id}`;
  trackOrg(w!.client_org_id);
  return { id, slug: w!.slug };
}

async function member(ws: string, u: TestUser, role: "operations" | "client_reviewer" | "client_viewer", publish = false) {
  actAs(boss);
  const r = await saveMembership({ ok: false }, form({ workspaceId: ws, userId: u.id, role, canPublish: publish ? "on" : undefined, canDelete: publish ? "on" : undefined }));
  expect(r.error).toBeUndefined();
}

async function newCampaign(ws: string, name: string) {
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: ws, name, status: "active", approvalRequired: "true", messageApprovalRequired: "false", startDate: day(-30), objective: "Scenario test" })));
  expect(r).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  // These scenarios cover the workflow for campaigns created before the Qualification & Outreach Policy
  // (legacy rules). The policy itself is covered in tests/qualification.test.ts.
  await sql`update campaigns set settings = settings - 'qualification_policy' where id = ${id}`;
  return id;
}

async function newBatch(campaign: string, title: string) {
  const r = await run(() => saveBatch({ ok: false }, form({ campaignId: campaign, title, researchDate: day(-1), kind: "daily", summary: "Scenario batch" })));
  expect(r).toHaveProperty("redirect");
  return (r as { redirect: string }).redirect.match(/batches\/([0-9a-f-]{36})/)![1]!;
}

function prospectInput(ws: string, campaign: string, batch: string | null, i: number, extra: Partial<Record<string, unknown>> = {}) {
  return {
    workspaceId: ws, campaignId: campaign, batchId: batch, saveMode: "save" as const, researchStatus: "internally_reviewed" as const, acknowledgeDuplicates: true,
    org: { organisation_name: `Scenario Org ${i} ${RUN}`, website: `https://org${i}-${RUN}.example`, category: i % 2 ? "Academy" : "School", country: "United Kingdom", city: "Leeds" },
    research: { opportunity_summary: `Opportunity ${i}`, relevance: `Relevant because ${i}` },
    findings: [{ statement: `Finding ${i}`, basis: "reported" as const }],
    rationale: { primary_reason: `Reason ${i}` },
    priority: "medium" as const, confidence: "medium" as const,
    contacts: [{ full_name: `Contact ${i}`, job_title: "Director", email: `contact${i}@org${i}-${RUN}.example`, verification_status: "verified_externally" as const, is_primary: true }],
    evidence: [{ title: `Source ${i}`, url: `https://news.example/${RUN}/${i}`, reliability: "reputable_media" as const }],
    score: { breakdownEstablished: false, criteria: [], overall: 7, noScore: false },
    internal: { qa_status: "passed" as const, internal_notes: `INTERNAL-NOTE-${RUN}-${i}` },
    ...extra,
  };
}

beforeAll(async () => {
  boss = await createTestUser("super_admin", "Scenario Boss");
  ops = await createTestUser("operations", "Scenario Ops");
  ops2 = await createTestUser("operations", "Scenario Ops Two");
  reviewer = await createTestUser("client", "Scenario Reviewer");
  viewer = await createTestUser("client", "Scenario Viewer");
  rival = await createTestUser("client", "Scenario Rival");
  serverUp = await appIsUp();
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

describe("Scenario A: workspace, campaign, 15 prospects, published batch", () => {
  it("admin sets up two isolated workspaces", async () => {
    const a = await newWorkspace("Alpha");
    const b = await newWorkspace("Bravo");
    Object.assign(A, { ws: a.id, slug: a.slug });
    Object.assign(B, { ws: b.id, slug: b.slug });
    await member(A.ws, ops, "operations", true);
    await member(A.ws, ops2, "operations", true);
    await member(A.ws, reviewer, "client_reviewer");
    await member(A.ws, viewer, "client_viewer");
    await member(B.ws, ops, "operations", true);
    await member(B.ws, rival, "client_reviewer");
  });

  it("operations user creates a campaign, a batch and 15 prospects, then publishes", async () => {
    actAs(ops);
    A.campaign = await newCampaign(A.ws, `Alpha campaign ${RUN}`);
    A.batch = await newBatch(A.campaign, `Alpha batch ${RUN}`);
    for (let i = 1; i <= 15; i++) {
      const r = await saveProspect(prospectInput(A.ws, A.campaign, A.batch, i));
      expect(r.error, r.error).toBeUndefined();
      A.prospects.push(r.data!.id!);
    }
    // A second, unpublished draft batch must stay invisible to the client.
    await newBatch(A.campaign, `Alpha draft batch ${RUN}`);
    expect((await setBatchStatus({ ok: false }, form({ id: A.batch, status: "ready" }))).ok).toBe(true);
    expect((await publishBatch({ ok: false }, form({ id: A.batch }))).ok).toBe(false); // must confirm the preview
    const pub = await publishBatch({ ok: false }, form({ id: A.batch, confirm: "yes" }));
    expect(pub.error, pub.error).toBeUndefined();

    B.campaign = await newCampaign(B.ws, `Bravo campaign ${RUN}`);
    B.batch = await newBatch(B.campaign, `Bravo batch ${RUN}`);
    const bp = await saveProspect(prospectInput(B.ws, B.campaign, B.batch, 99));
    B.prospect = bp.data!.id!;
    await setBatchStatus({ ok: false }, form({ id: B.batch, status: "ready" }));
    expect((await publishBatch({ ok: false }, form({ id: B.batch, confirm: "yes" }))).ok).toBe(true);
  });

  it("client sees only the published batch of their own workspace", async () => {
    const batches = await asUser(reviewer.id, (tx) => tx<{ id: string; workspace_id: string }[]>`select id, workspace_id from batches`);
    expect(batches.map((b) => b.id)).toEqual([A.batch]);
    const prospects = await asUser(reviewer.id, (tx) => tx<{ id: string; workspace_id: string }[]>`select id, workspace_id from client_prospects`);
    expect(prospects).toHaveLength(15);
    expect(new Set(prospects.map((p) => p.workspace_id))).toEqual(new Set([A.ws]));
    const notes = await asUser(reviewer.id, (tx) => tx`select * from notifications where user_id = ${reviewer.id} and kind = 'batch_published'`);
    expect(notes.length).toBeGreaterThan(0);
  });

  it("the client portal renders the batch for the client (HTTP)", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie } = await signIn(reviewer);
    const r = await fetch(`${APP_URL}/c/${A.slug}/batches/${A.batch}`, { headers: { cookie }, redirect: "manual" });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain(`Alpha batch ${RUN}`);
    expect(html).not.toContain(`Alpha draft batch ${RUN}`);
    expect(html).not.toContain(`INTERNAL-NOTE-${RUN}`);
  });
});

describe("Scenario B: approve 10, reject 3, request changes on 2", () => {
  it("records each decision and only approved prospects become eligible for outreach", async () => {
    actAs(reviewer);
    const approve = A.prospects.slice(0, 10);
    const noConfirm = await recordDecision({ prospectIds: approve, decision: "approved" });
    expect(noConfirm.ok).toBe(false); // bulk needs explicit confirmation
    expect((await recordDecision({ prospectIds: approve, decision: "approved", confirmBulk: true })).ok).toBe(true);
    const noReason = await recordDecision({ prospectIds: [A.prospects[10]!], decision: "rejected" });
    expect(noReason.ok).toBe(false);
    expect((await recordDecision({ prospectIds: A.prospects.slice(10, 13), decision: "rejected", reason: "existing_customer", confirmBulk: true })).ok).toBe(true);
    expect((await recordDecision({ prospectIds: [A.prospects[13]!], decision: "changes_requested", comment: "Please find the head of football instead." })).ok).toBe(true);
    expect((await recordDecision({ prospectIds: [A.prospects[14]!], decision: "changes_requested", comment: "Confirm the tour dates." })).ok).toBe(true);

    // A viewer cannot decide, even by calling the action directly.
    actAs(viewer);
    expect((await recordDecision({ prospectIds: [A.prospects[0]!], decision: "withdrawn", comment: "x" })).ok).toBe(false);

    const rows = await asUser(ops.id, (tx) => tx<{ id: string; approval_status: string; block: string | null }[]>`
      select id, approval_status, app.outreach_block_reason(p, 'ready') as block from prospects p where batch_id = ${A.batch}`);
    const by = (s: string) => rows.filter((r) => r.approval_status === s).length;
    expect([by("approved"), by("rejected"), by("changes_requested")]).toEqual([10, 3, 2]);
    for (const r of rows) expect(r.block === null).toBe(r.approval_status === "approved");
    const decisions = await asUser(ops.id, (tx) => tx`select * from approval_decisions where prospect_id = any(${A.prospects}) and decision in ('approved','rejected','changes_requested')`);
    expect(decisions).toHaveLength(15);
    const tasks = await asUser(ops.id, (tx) => tx`select * from notifications where user_id = ${ops.id} and kind = 'client_decision'`);
    expect(tasks.length).toBeGreaterThan(0);
  });
});

describe("Scenario C: revise after feedback and resubmit", () => {
  it("client sees the revised research and the original feedback history", async () => {
    const id = A.prospects[13]!;
    actAs(ops);
    const lock_version = (await sql<{ lock_version: number }[]>`select lock_version from prospects where id = ${id}`)[0]!.lock_version;
    const r = await saveProspect({
      ...prospectInput(A.ws, A.campaign, A.batch, 14),
      id, lockVersion: lock_version,
      contacts: [{ full_name: "New Head of Football", job_title: "Head of Football", email: `hof@org14-${RUN}.example`, verification_status: "verified_externally" as const, is_primary: true }],
    });
    expect(r.error, r.error).toBeUndefined();
    const before = await asUser(reviewer.id, (tx) => tx<{ snapshot: { contacts: { full_name: string }[] } }[]>`select snapshot from client_prospects where id = ${id}`);
    expect(before[0]!.snapshot.contacts[0]!.full_name).toBe("Contact 14"); // unpublished edits are invisible
    const pub = await publishRevision({ ok: false }, form({ id, kind: "revision", summary: "Primary contact changed to the head of football." }));
    expect(pub.error, pub.error).toBeUndefined();

    const after = await asUser(reviewer.id, (tx) => tx<{ approval_status: string; current_version_number: number; snapshot: { contacts: { full_name: string }[] } }[]>`
      select approval_status, current_version_number, snapshot from client_prospects where id = ${id}`);
    expect(after[0]!.approval_status).toBe("pending_approval");
    expect(after[0]!.current_version_number).toBe(2);
    expect(after[0]!.snapshot.contacts[0]!.full_name).toBe("New Head of Football");
    const versions = await asUser(reviewer.id, (tx) => tx<{ version_number: number; snapshot: { contacts: { full_name: string }[] } }[]>`
      select version_number, snapshot from prospect_versions where prospect_id = ${id} order by version_number`);
    expect(versions.map((v) => v.version_number)).toEqual([1, 2]);
    expect(versions[0]!.snapshot.contacts[0]!.full_name).toBe("Contact 14"); // original preserved
    const history = await asUser(reviewer.id, (tx) => tx<{ decision: string; comment: string | null }[]>`
      select decision, comment from approval_decisions where prospect_id = ${id} order by decided_at`);
    expect(history.some((h) => h.decision === "changes_requested" && h.comment?.includes("head of football"))).toBe(true);
    expect(history.at(-1)!.decision).toBe("resubmitted");
  });

  it("a material change to an approved prospect requires renewed approval; a minor correction does not", async () => {
    actAs(ops);
    const minor = A.prospects[1]!;
    let [p] = await sql<{ lock_version: number }[]>`select lock_version from prospects where id = ${minor}`;
    await saveProspect({ ...prospectInput(A.ws, A.campaign, A.batch, 2), id: minor, lockVersion: p!.lock_version, org: { ...prospectInput(A.ws, A.campaign, A.batch, 2).org, city: "Leeds (city centre)" } });
    expect((await publishRevision({ ok: false }, form({ id: minor, kind: "minor_correction", summary: "Clarified the city." }))).ok).toBe(true);
    const [m] = await sql<{ approval_status: string }[]>`select approval_status from prospects where id = ${minor}`;
    expect(m!.approval_status).toBe("approved");

    const material = A.prospects[2]!;
    [p] = await sql<{ lock_version: number }[]>`select lock_version from prospects where id = ${material}`;
    await saveProspect({ ...prospectInput(A.ws, A.campaign, A.batch, 3), id: material, lockVersion: p!.lock_version, rationale: { primary_reason: "A completely different outreach rationale" } });
    const res = await publishRevision({ ok: false }, form({ id: material, kind: "minor_correction", summary: "Tweak" }));
    expect(res.ok).toBe(true);
    const [x] = await sql<{ approval_status: string }[]>`select approval_status from prospects where id = ${material}`;
    expect(x!.approval_status).toBe("pending_approval");
    actAs(reviewer);
    expect((await recordDecision({ prospectIds: [material], decision: "approved" })).ok).toBe(true);
  });
});

describe("Scenario D: manually recorded outreach", () => {
  it("records subject, body, recipient and actual time; the client sees it", async () => {
    actAs(ops);
    const id = A.prospects[0]!;
    const r = await recordOutreachEvent({ ok: false }, form({
      prospectId: id, kind: "initial", recipientName: "Contact 1", recipientEmail: `contact1@org1-${RUN}.example`, senderEmail: "outreach@proddock.example",
      subject: `Tour planning ${RUN}`, body: "Hello, here is our proposal.", occurredAt: `${day(-1)}T10:15`, nextFollowUpOn: day(3), internalNotes: `OUTREACH-INTERNAL-${RUN}`,
    }));
    expect(r.error, r.error).toBeUndefined();
    const seen = await asUser(reviewer.id, (tx) => tx<{ subject: string; body: string; recipient_email: string; occurred_at: Date }[]>`
      select subject, body, recipient_email, occurred_at from client_outreach_events where prospect_id = ${id}`);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.subject).toBe(`Tour planning ${RUN}`);
    expect(seen[0]!.occurred_at.toISOString()).toBe(fromLocalInput(`${day(-1)}T10:15`, TZ)!.toISOString()); // stored as the actual send time
    const [status] = await sql<{ outreach_status: string }[]>`select outreach_status from prospects where id = ${id}`;
    expect(status!.outreach_status).toBe("initial_sent");
  });

  it("the codebase contains no email-sending integration", () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => { const p = path.join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); });
    walk(path.resolve(__dirname, "../src"));
    const pkg = readFileSync(path.resolve(__dirname, "../package.json"), "utf8");
    expect(pkg).not.toMatch(/nodemailer|@sendgrid|resend|postmark|mailgun|smtp|imap|googleapis|@microsoft\/microsoft-graph/i);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/from ["'](nodemailer|@sendgrid\/mail|resend|postmark|mailgun\.js)["']/);
  });
});

describe("Scenario E: positive response and proposed meeting", () => {
  it("dashboard metrics reflect the genuine recorded outcome", async () => {
    actAs(ops);
    const id = A.prospects[0]!;
    expect((await recordResponse({ ok: false }, form({ prospectId: id, contactName: "Contact 1", receivedAt: `${day(-1)}T15:00`, subject: "Re: Tour planning", content: "Interested, let's talk.", category: "positive_interest", clientAttention: "on" }))).ok).toBe(true);
    expect((await recordResponse({ ok: false }, form({ prospectId: A.prospects[3]!, receivedAt: `${day(-1)}T15:05`, content: "I am out of the office.", category: "out_of_office" }))).ok).toBe(true);
    expect((await saveMeeting({ ok: false }, form({ prospectId: id, title: "Intro call", startsAt: `${day(3)}T14:00`, timezone: "Europe/London", status: "proposed" }))).error).toBeUndefined();

    const [{ m }] = await asUser(reviewer.id, (tx) => tx<{ m: Record<string, number> }[]>`
      select app.campaign_metrics(${A.ws}::uuid, ${A.campaign}::uuid, ${day(-30)}::timestamptz, ${day(2)}::timestamptz, '{}'::jsonb) as m`);
    expect(m.responses_total).toBe(1); // out-of-office excluded
    expect(m.positive).toBe(1);
    expect(m.meetings_booked).toBe(0); // proposed is not booked
    const [p] = await sql<{ outcome: string }[]>`select outcome from prospects where id = ${id}`;
    expect(p!.outcome).toBe("meeting_proposed"); // positive reply, then a proposed (not booked) meeting
  });

  it("the client overview shows the reply needing attention (HTTP)", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie } = await signIn(reviewer);
    const html = await (await fetch(`${APP_URL}/c/${A.slug}?range=campaign`, { headers: { cookie } })).text();
    expect(html).toContain("needs your input");
    expect(html).toContain("Intro call");
  });
});

describe("Scenario F: end-of-day report", () => {
  it("publishes a report with a metrics snapshot; the client can browse earlier reports", async () => {
    actAs(ops);
    const ids: string[] = [];
    for (const date of [day(-2), day(-1)]) {
      const r = await run(() => createReport({ ok: false }, form({ campaignId: A.campaign, kind: "daily", date })));
      const id = (r as { redirect: string }).redirect.split("/").pop()!;
      ids.push(id);
      const [rep] = await sql<{ lock_version: number; title: string }[]>`select lock_version, title from reports where id = ${id}`;
      expect((await saveReportDraft({ ok: false }, form({ reportId: id, lockVersion: String(rep!.lock_version), title: rep!.title, worked_on: `Worked on ${date}` }))).ok).toBe(true);
      const pub = await publishReport({ ok: false }, form({ reportId: id }));
      expect(pub.error, pub.error).toBeUndefined();
    }
    const seen = await asUser(reviewer.id, (tx) => tx<{ report_id: string; metrics: Record<string, number> }[]>`
      select report_id, metrics from report_revisions where workspace_id = ${A.ws} order by period_start`);
    expect(seen.map((s) => s.report_id)).toEqual(ids);
    expect(seen[1]!.metrics.initial_sent).toBe(1);
    // Draft working copies stay staff-only.
    expect(await asUser(reviewer.id, (tx) => tx`select * from reports`)).toHaveLength(0);
  });
});

describe("Scenario G: cross-workspace access is denied", () => {
  it("at the database level", async () => {
    const rows = await asUser(reviewer.id, (tx) => tx`select id from client_prospects where id = ${B.prospect}`);
    expect(rows).toHaveLength(0);
    actAs(reviewer);
    const r = await recordDecision({ prospectIds: [B.prospect], decision: "approved" });
    expect(r.ok).toBe(false);
    const fd = form({ workspaceId: B.ws, targetType: "prospect", targetId: B.prospect, body: "sneaky" });
    expect((await addComment({ ok: false }, fd)).ok).toBe(false);
  });

  it("through the web app and the REST API", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie, accessToken } = await signIn(reviewer);
    for (const url of [`/c/${B.slug}`, `/c/${A.slug}/prospects/${B.prospect}`, `/c/${A.slug}/review/${B.prospect}`, `/c/${B.slug}/prospects/${B.prospect}`, `/admin/prospects/${B.prospect}`]) {
      const r = await fetch(`${APP_URL}${url}`, { headers: { cookie }, redirect: "manual" });
      expect([307, 308, 404], url).toContain(r.status);
      const body = await r.text();
      expect(body, url).not.toContain(`Scenario Org 99 ${RUN}`);
    }
    const exp = await fetch(`${APP_URL}/api/export/prospects?workspace=${B.ws}`, { headers: { cookie } });
    expect(exp.status).toBe(404);
    const rest = (t: string) => fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${t}`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${accessToken}` } });
    const viaRest = await (await rest(`client_prospects?id=eq.${B.prospect}&select=id`)).json();
    expect(viaRest).toEqual([]);
    const anon = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/client_prospects?select=id`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! } });
    expect(anon.ok ? await anon.json() : []).toEqual([]);
  });
});

describe("Scenario H: internal notes are unreachable for clients", () => {
  it("at the database level", async () => {
    actAs(ops);
    expect((await addComment({ ok: false }, form({ workspaceId: A.ws, targetType: "prospect", targetId: A.prospects[0]!, body: `INTERNAL-COMMENT-${RUN}`, visibility: "internal" }))).ok).toBe(true);
    const q = (s: string) => asUser(reviewer.id, (tx) => tx.unsafe(s));
    expect(await q(`select * from prospect_internal`)).toHaveLength(0);
    expect(await q(`select * from prospects`)).toHaveLength(0);
    expect(await q(`select * from outreach_events`)).toHaveLength(0);
    expect(await q(`select * from comments where visibility = 'internal'`)).toHaveLength(0);
    const all = JSON.stringify(await asUser(reviewer.id, (tx) => tx`select * from client_prospects`))
      + JSON.stringify(await asUser(reviewer.id, (tx) => tx`select * from client_outreach_events`))
      + JSON.stringify(await asUser(reviewer.id, (tx) => tx`select * from prospect_versions`))
      + JSON.stringify(await asUser(reviewer.id, (tx) => tx`select * from comments`));
    expect(all).not.toContain(`INTERNAL-NOTE-${RUN}`);
    expect(all).not.toContain(`OUTREACH-INTERNAL-${RUN}`);
    expect(all).not.toContain(`INTERNAL-COMMENT-${RUN}`);
    // A client asking for an internal comment gets a shared one: clients cannot create hidden notes.
    actAs(reviewer);
    expect((await addComment({ ok: false }, form({ workspaceId: A.ws, targetType: "prospect", targetId: A.prospects[0]!, body: `CLIENT-ASKED-INTERNAL-${RUN}`, visibility: "internal" }))).ok).toBe(true);
    const [c] = await sql<{ visibility: string; author_is_staff: boolean }[]>`select visibility, author_is_staff from comments where body = ${`CLIENT-ASKED-INTERNAL-${RUN}`}`;
    expect(c).toEqual({ visibility: "shared", author_is_staff: false });
    // And the database refuses a client-authored internal row even if the action were bypassed.
    await expect(asUser(reviewer.id, (tx) => tx`insert into comments (workspace_id, target_type, target_id, body, visibility, author_id, author_is_staff)
      values (${A.ws}, 'prospect', ${A.prospects[0]!}, 'x', 'internal', ${reviewer.id}, false)`)).rejects.toThrow(/row-level security/);
  });

  it("through the REST API, the web app and exports", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie, accessToken } = await signIn(reviewer);
    const rest = async (t: string) => {
      const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${t}`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, Authorization: `Bearer ${accessToken}` } });
      return r.ok ? r.json() : [];
    };
    expect(await rest("prospect_internal?select=*")).toEqual([]);
    expect(await rest("outreach_events?select=*")).toEqual([]);
    const page = await (await fetch(`${APP_URL}/c/${A.slug}/prospects/${A.prospects[0]}`, { headers: { cookie } })).text();
    expect(page).toContain(`Scenario Org 1 ${RUN}`);
    for (const secret of [`INTERNAL-NOTE-${RUN}`, `OUTREACH-INTERNAL-${RUN}`, `INTERNAL-COMMENT-${RUN}`]) expect(page).not.toContain(secret);
    await sql`update workspaces set client_exports_enabled = true where id = ${A.ws}`;
    for (const kind of ["prospects", "outreach", "responses", "decisions"]) {
      const csv = await (await fetch(`${APP_URL}/api/export/${kind}?workspace=${A.ws}`, { headers: { cookie } })).text();
      expect(csv, kind).not.toMatch(/INTERNAL-(NOTE|COMMENT)|OUTREACH-INTERNAL/);
    }
  });
});

describe("Scenario I: outreach to rejected or suppressed prospects is blocked", () => {
  it("blocks rejected, unapproved and excluded prospects in the ordinary workflow", async () => {
    actAs(ops);
    const rejected = A.prospects[10]!;
    const send = (id: string) => recordOutreachEvent({ ok: false }, form({ prospectId: id, kind: "initial", recipientEmail: "x@example.com", subject: "Hi", body: "Hi", occurredAt: `${day(-1)}T11:00` }));
    const r1 = await send(rejected);
    expect(r1.ok).toBe(false);
    expect(r1.error).toMatch(/rejected/i);
    expect((await send(A.prospects[14]!)).ok).toBe(false); // changes requested, not approved
    const draft = await saveEmailDraft({ ok: false }, form({ prospectId: rejected, body: "Hello", intent: "save" }));
    expect(draft.ok).toBe(false);

    const suppressed = A.prospects[4]!; // approved, then excluded
    const ex = await addExclusion({ ok: false }, form({ workspaceId: A.ws, organisation: `Scenario Org 5 ${RUN}`, reason: "existing_client" }));
    expect(ex.error, ex.error).toBeUndefined();
    const r2 = await send(suppressed);
    expect(r2.ok).toBe(false);
    expect(r2.error).toMatch(/exclusion/i);
    // Direct inserts are blocked by the database trigger as well.
    await expect(asUser(ops.id, (tx) => tx`insert into outreach_events (prospect_id, workspace_id, campaign_id, kind, occurred_at, recorded_by)
      values (${rejected}, ${A.ws}, ${A.campaign}, 'initial', now(), ${ops.id})`)).rejects.toThrow(/OUTREACH_BLOCKED/);
  });
});

describe("Scenario J: concurrent edits", () => {
  it("the second save with a stale version is refused and the first is kept", async () => {
    const id = A.prospects[5]!;
    const lock_version = (await sql<{ lock_version: number }[]>`select lock_version from prospects where id = ${id}`)[0]!.lock_version;
    const base = prospectInput(A.ws, A.campaign, A.batch, 6);
    actAs(ops);
    const first = await saveProspect({ ...base, id, lockVersion: lock_version, research: { ...base.research, opportunity_summary: "Edit by first admin" } });
    expect(first.error, first.error).toBeUndefined();
    actAs(ops2);
    const second = await saveProspect({ ...base, id, lockVersion: lock_version, research: { ...base.research, opportunity_summary: "Edit by second admin" } });
    expect(second.ok).toBe(false);
    expect(second.error).toMatch(/saved changes to this prospect after you opened it/);
    const [p] = await sql<{ opportunity_summary: string }[]>`select opportunity_summary from prospects where id = ${id}`;
    expect(p!.opportunity_summary).toBe("Edit by first admin");
  });
});

describe("Scenario K: mobile review", () => {
  it("the review centre ships a card layout with decision controls for small screens (HTTP)", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie } = await signIn(reviewer);
    const html = await (await fetch(`${APP_URL}/c/${A.slug}/review`, { headers: { cookie } })).text();
    expect(html).toContain("md:hidden"); // card list for phones
    expect(html).toMatch(/aria-label="Approve Scenario Org 14/); // decision control rendered for the reviewer
    const viewerHtml = await (await fetch(`${APP_URL}/c/${A.slug}/review`, { headers: { cookie: (await signIn(viewer)).cookie } })).text();
    expect(viewerHtml).not.toMatch(/aria-label="Approve /);
    expect(viewerHtml).toContain("view-only access");
  });
});

describe("Scenario L: data persists across sessions", () => {
  it("everything remains after signing out and reconnecting", async () => {
    const counts = async () => {
      const fresh = (await import("postgres")).default(process.env.DATABASE_URL!, { max: 1, prepare: false, onnotice: () => {} });
      try {
        const [c] = await fresh<{ p: number; d: number; e: number; r: number }[]>`
          select (select count(*) from prospects where workspace_id = ${A.ws})::int as p,
                 (select count(*) from approval_decisions where workspace_id = ${A.ws})::int as d,
                 (select count(*) from outreach_events where workspace_id = ${A.ws})::int as e,
                 (select count(*) from report_revisions where workspace_id = ${A.ws})::int as r`;
        return c!;
      } finally {
        await fresh.end();
      }
    };
    const before = await counts();
    session.user = null; // signed out
    const after = await counts();
    expect(after).toEqual(before);
    expect(after.p).toBe(15);
    expect(after.r).toBe(2);
    expect(after.e).toBeGreaterThanOrEqual(1);
  });

  it("signing in again shows the same reports (HTTP)", async (ctx) => {
    if (!serverUp) return ctx.skip();
    const { cookie } = await signIn(reviewer);
    const html = await (await fetch(`${APP_URL}/c/${A.slug}/reports`, { headers: { cookie } })).text();
    expect((html.match(/\/reports\/[0-9a-f-]{36}/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
