/**
 * Admin workflow optimisation: acceptance tests.
 *
 * Covers: structured JSON import of 30+ records (multiple contacts and sources, missing information,
 * an invalid score, a duplicate, an exclusion), idempotent retries, today's draft batch, editing before
 * publication, batch publication with one grouped notification, client approval, bulk outreach with
 * per-prospect messages and message matching, a recorded reply, the auto-drafted daily report,
 * campaign duplication, cross-workspace denial, and the local PDF reader on two prospect-pack PDFs
 * (skipped unless TEST_PACK_PDF / TEST_LINKED_PACK_PDF point to them; client files are never in the repo).
 *
 * Same harness as scenarios.test.ts: real server actions and RLS; only the session lookup and cache
 * revalidation are replaced.
 */
import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ymdInTz, toLocalInput } from "@/lib/format";
import { parseResearchJson, checkProspect, normaliseProspect, toProspectInput } from "@/lib/research/format";
import { parseResearchText } from "@/lib/research/text-parser";
import { parseMessages, matchMessages } from "@/lib/outreach-import";
import { session, sql, createTestUser, actAs, run, form, cleanup, trackOrg, trackUser, asUser, signIn, RUN, uuid, type TestUser } from "./support/harness";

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
const { publishBatch } = await import("@/server/actions/batches");
const { readResearchFile, checkResearch, importResearch } = await import("@/server/actions/research-import");
const { quickSaveProspect, loadQuickProspect } = await import("@/server/actions/quick");
const { recordDecision } = await import("@/server/actions/review");
const { bulkRecordOutreach, recordResponse } = await import("@/server/actions/outreach");
const { openTodaysReport, publishReport, refreshReportFacts } = await import("@/server/actions/reports");

const TZ = "Asia/Kolkata";
const PACK_PDF = process.env.TEST_PACK_PDF ?? ""; // a 6-prospect pack scored out of 9, contacts without emails
const LINKED_PDF = process.env.TEST_LINKED_PACK_PDF ?? ""; // a 5-prospect pack scored out of 10, sources as PDF hyperlinks

let boss: TestUser;
let ops: TestUser; // operations with publishing rights in A
let outsider: TestUser; // operations member of B only
let client: TestUser; // client reviewer in A
const A = { ws: "", campaign: "", batch: "", ids: [] as string[] };
const B = { ws: "", campaign: "" };
const timings: Record<string, number> = {};

async function newWorkspace(name: string) {
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `${name} ${RUN}`, slug: `${name.toLowerCase()}-${RUN}`, timezone: TZ })));
  const id = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${id}`;
  trackOrg(w!.client_org_id);
  return id;
}
async function member(ws: string, u: TestUser, role: "operations" | "client_reviewer", publish = false) {
  actAs(boss);
  const r = await saveMembership({ ok: false }, form({ workspaceId: ws, userId: u.id, role, canPublish: publish ? "on" : undefined, canDelete: publish ? "on" : undefined }));
  expect(r.error).toBeUndefined();
}
async function newCampaign(ws: string, name: string, extra: Record<string, string> = {}) {
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: ws, name, status: "active", approvalRequired: "true", messageApprovalRequired: "false", "s.daily_research_target": "30", "s.client_timezone": TZ, ...extra })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  // Version 1 imports into a campaign created before the Qualification & Outreach Policy (legacy rules).
  // The policy itself is covered in tests/qualification.test.ts.
  await sql`update campaigns set settings = settings - 'qualification_policy' where id = ${id}`;
  return id;
}

/** 30 complete records plus four edge cases, in the documented proddock.research.v1 format. */
function researchJson() {
  const prospects: Record<string, unknown>[] = [];
  for (let i = 1; i <= 30; i++) {
    prospects.push({
      ref: `R${i}`,
      organisation: { name: `Import Developer ${i} ${RUN}`, website: `https://dev${i}-${RUN}.example`, city: i % 2 ? "Gurugram" : "Noida", country: "India" },
      opportunity: { project_name: `Tower ${i}`, details: `Clubhouse with sports courts, phase ${i}.`, why_selected: `Active project with planned sports amenities (${i}).` },
      outreach: { suggested_approach: `Open with the Tower ${i} clubhouse plan.` },
      contacts: [{ name: `Person ${i}`, title: "Head of Projects", email: `person${i}@dev${i}-${RUN}.example`, email_status: "verified", primary: true }],
      sources: [{ title: `Project announcement ${i}`, url: `https://news.example/${RUN}/${i}`, published_on: "2026-09-10" }],
      score: i === 1
        ? { total: 7, max: 9, breakdown: [{ criterion: "Location", points: 3 }, { criterion: "Project stage", points: 2 }, { criterion: "Decision maker", points: 2 }] }
        : { total: 6, max: 9, breakdown: [{ criterion: "Location", points: 3, status: "awarded" }, { criterion: "Project stage", points: 3, status: "awarded" }, { criterion: "Decision maker", points: 0, status: "not_awarded" }] },
      priority: "high",
      confidence: "medium",
      internal_notes: `PRIVATE-${RUN}-${i}`,
    });
  }
  // Multiple contacts and sources.
  prospects[0]!.contacts = [
    { name: "Person 1", title: "Head of Projects", email: `person1@dev1-${RUN}.example`, email_status: "verified", primary: true },
    { name: null, title: "Procurement Manager", email: null },
    { name: "Second Person", title: "Director", email: `second@dev1-${RUN}.example` },
  ];
  prospects[0]!.sources = [
    { title: "Project announcement 1", url: `https://news.example/${RUN}/1` },
    { title: "RERA filing", url: `https://rera.example/${RUN}/1`, published_on: "10 September 2026" },
  ];
  prospects.push({ organisation: { name: `Sparse Record ${RUN}` } }); // missing info: warnings only
  prospects.push({ organisation: { name: `Bad Score ${RUN}` }, score: { total: 12, max: 9 } }); // invalid score: error
  prospects.push({ ...prospects[4], ref: "dup" }); // same as row 5 in this file
  prospects.push({ organisation: { name: `Excluded Builders ${RUN}`, website: `https://excluded-${RUN}.example` }, opportunity: { why_selected: "x" } });
  return JSON.stringify({ format: "proddock.research.v1", prospects });
}

beforeAll(async () => {
  boss = await createTestUser("super_admin", "Import Boss");
  ops = await createTestUser("operations", "Import Ops");
  outsider = await createTestUser("operations", "Import Outsider");
  client = await createTestUser("client", "Import Client");
  A.ws = await newWorkspace("ImportA");
  B.ws = await newWorkspace("ImportB");
  await member(A.ws, ops, "operations", true);
  await member(A.ws, client, "client_reviewer");
  await member(B.ws, outsider, "operations", true);
  actAs(ops);
  A.campaign = await newCampaign(A.ws, `Import campaign ${RUN}`);
  const sc = await saveScorecard({ ok: false }, form({
    campaignId: A.campaign, name: "Fit", threshold: "6",
    criteria: JSON.stringify([{ label: "Location", points: 3 }, { label: "Project stage", points: 3 }, { label: "Decision maker", points: 3 }]),
  }));
  expect(sc.ok, sc.error).toBe(true);
  const ex = await addExclusion({ ok: false }, form({ workspaceId: A.ws, organisation: `Excluded Builders ${RUN}`, reason: "existing_client" }));
  expect(ex.ok, ex.error).toBe(true);
  actAs(outsider);
  B.campaign = await newCampaign(B.ws, `Other client ${RUN}`);
});

afterAll(async () => {
  await cleanup();
  await sql.end();
  console.log("Workflow timings (ms):", timings);
});

describe("Import research", () => {
  it("validates, previews and imports 30+ structured records into today's draft batch", async () => {
    actAs(ops);
    const t0 = performance.now();
    const parsed = parseResearchJson(researchJson());
    expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
    expect(parsed.prospects).toHaveLength(34);

    const check = await checkResearch({ workspaceId: A.ws, campaignId: A.campaign, prospects: parsed.prospects });
    expect(check.ok, check.error).toBe(true);
    const { checks, template } = check.data!;
    expect(template?.max_score).toBe(9);
    // Row 33 repeats row 5; row 34 is on the exclusion list.
    expect(checks[32]!.sameAsRow).toBe(4);
    expect(checks[33]!.exclusions.length).toBeGreaterThan(0);
    // Errors are separate from optional gaps.
    const sparse = checkProspect(parsed.prospects[30]!, template);
    expect(sparse.some((i) => i.level === "error")).toBe(false);
    expect(sparse.some((i) => i.level === "warning")).toBe(true);
    const bad = checkProspect(parsed.prospects[31]!, template);
    expect(bad.some((i) => i.level === "error" && /score/i.test(i.message))).toBe(true);

    const key = uuid();
    const rows = parsed.prospects.map((p) => ({ prospect: p, allowFlagged: false }));
    const r = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: key, source: { kind: "json", filename: null }, rows });
    timings.import34 = Math.round(performance.now() - t0);
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.imported).toHaveLength(31);
    expect(r.data!.skipped.map((s) => s.index).sort((a, b) => a - b)).toEqual([31, 32, 33]);
    A.batch = r.data!.batchId;
    A.ids = r.data!.imported.map((x) => x.id);

    const [b] = await sql<{ status: string; research_date: string; title: string }[]>`select status, research_date::text, title from batches where id = ${A.batch}`;
    expect(b!.status).toBe("draft");
    expect(b!.research_date).toBe(ymdInTz(new Date(), TZ));
    const [{ n, unpublished }] = await sql<{ n: number; unpublished: number }[]>`
      select count(*)::int as n, count(*) filter (where current_version_id is null)::int as unpublished from prospects where batch_id = ${A.batch}`;
    expect(n).toBe(31);
    expect(unpublished).toBe(31); // nothing is published automatically

    // Multiple contacts and sources carried through, with no invented email for the role-only contact.
    const first = r.data!.imported.find((x) => x.index === 0)!.id;
    const contacts = await sql<{ full_name: string | null; job_title: string | null; email: string | null; is_primary: boolean }[]>`
      select full_name, job_title, email, is_primary from prospect_contacts where prospect_id = ${first} order by sort`;
    expect(contacts).toHaveLength(3);
    expect(contacts.filter((c) => c.is_primary)).toHaveLength(1);
    expect(contacts.find((c) => c.job_title === "Procurement Manager")!.email).toBeNull();
    const [{ ev }] = await sql<{ ev: number }[]>`select count(*)::int as ev from prospect_evidence where prospect_id = ${first}`;
    expect(ev).toBe(2);
    const [score] = await sql<{ score_total: number; score_max: number }[]>`select score_total, score_max from prospects where id = ${first}`;
    // Partial points cannot be put on a met/not-met scorecard: the overall 7/9 is kept, the breakdown goes to the note.
    expect([score!.score_total, score!.score_max]).toEqual([7, 9]);
    const second = r.data!.imported.find((x) => x.index === 1)!.id;
    const [s2] = await sql<{ score_total: number; score_max: number }[]>`select score_total, score_max from prospects where id = ${second}`;
    expect([s2!.score_total, s2!.score_max]).toEqual([6, 9]);
    const [a1] = await sql<{ breakdown_established: boolean; note: string | null }[]>`select breakdown_established, note from score_assessments where prospect_id = ${first} and is_current`;
    expect(a1!.breakdown_established).toBe(false);
    expect(a1!.note).toMatch(/Project stage 2/);
    const [a2] = await sql<{ breakdown_established: boolean; criteria: { status: string }[] }[]>`select breakdown_established, criteria from score_assessments where prospect_id = ${second} and is_current`;
    expect(a2!.breakdown_established).toBe(true);
    expect(a2!.criteria.map((c) => c.status)).toEqual(["awarded", "awarded", "not_awarded"]);

    const [run1] = await sql<{ imported_rows: number; skipped_rows: number; created_by: string }[]>`select imported_rows, skipped_rows, created_by from import_runs where submission_key = ${key}`;
    expect(run1).toMatchObject({ imported_rows: 31, skipped_rows: 3, created_by: ops.id });

    // Retrying the same submission returns the first result and creates nothing.
    const again = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: key, source: { kind: "json", filename: null }, rows });
    expect(again.data!.repeated).toBe(true);
    expect(again.data!.runId).toBe(r.data!.runId);
    // A new submission of the same records skips everything already imported.
    const fresh = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null }, rows: rows.slice(0, 30) });
    expect(fresh.data!.imported).toHaveLength(0);
    expect(fresh.data!.skipped).toHaveLength(30);
    const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from prospects where campaign_id = ${A.campaign}`;
    expect(total).toBe(31);
  });

  it("rejects formulas and unsafe links in uploaded content", () => {
    const { prospect } = normaliseProspect({ organisation: { name: "=HYPERLINK(\"http://x\")", website: "javascript:alert(1)" } });
    const issues = checkProspect(prospect, null);
    expect(issues.filter((i) => i.level === "error").length).toBeGreaterThanOrEqual(2);
  });

  it("keeps a score on its own scale and reads hyperlinked sources from a document", () => {
    const tpl = { id: uuid(), max_score: 6, threshold: 5, criteria: [] };
    const { prospect } = normaliseProspect({ organisation: { name: "Scale Test Club" }, score: { total: 7, max: 10 } });
    const issues = checkProspect(prospect, tpl);
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
    expect(issues.some((i) => i.field === "score.max" && i.level === "warning")).toBe(true);
    const input = toProspectInput(prospect, { workspaceId: tpl.id, campaignId: tpl.id, batchId: null, researcherId: null, researchDate: null, template: tpl });
    expect([input.score.overall, input.score.max]).toEqual([7, 10]); // not squeezed onto the 6-point scorecard

    const text = ["## Link Test FC", "Location: Austin, Texas, USA", "Suggested approach: Offer a UK tour.",
      "Research source 1 <https://example.org/staff> | Research source 2 <https://example.org/travel>"].join("\n");
    const p = parseResearchText(text).prospects[0]!;
    expect(p.sources.map((x) => x.url)).toEqual(["https://example.org/staff", "https://example.org/travel"]);
    expect(p.outreach.suggested_approach).toBe("Offer a UK tour.");
    expect([p.organisation.region, p.organisation.country]).toEqual(["Texas", "USA"]);
  });

  it("denies importing into another client's workspace", async () => {
    actAs(outsider);
    const parsed = parseResearchJson(researchJson());
    const chk = await checkResearch({ workspaceId: A.ws, campaignId: A.campaign, prospects: parsed.prospects.slice(0, 2) });
    expect(chk.ok).toBe(false);
    const r = await importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null }, rows: [{ prospect: parsed.prospects[0], allowFlagged: false }] });
    expect(r.ok).toBe(false);
    // Claiming B's workspace with A's campaign is refused too.
    const mixed = await importResearch({ workspaceId: B.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null }, rows: [{ prospect: parsed.prospects[0], allowFlagged: false }] });
    expect(mixed.ok).toBe(false);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from prospects where campaign_id = ${A.campaign}`;
    expect(n).toBe(31);
    actAs(client);
    await expect(importResearch({ workspaceId: A.ws, campaignId: A.campaign, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: null }, rows: [] })).rejects.toThrow(/NEXT_REDIRECT/);
  });
});

describe("Document upload", () => {
  it.skipIf(!PACK_PDF || !existsSync(PACK_PDF))("reads a prospect-pack PDF locally without inventing data", async () => {
    actAs(ops);
    const bytes = readFileSync(PACK_PDF);
    const fd = new FormData();
    fd.set("file", new File([bytes], "pack.pdf", { type: "application/pdf" }));
    const r = await readResearchFile(fd);
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.kind).toBe("text");
    const ps = r.data!.prospects!;
    expect(ps).toHaveLength(6);
    expect(ps.every((p) => p.organisation.name)).toBe(true);
    expect(ps.flatMap((p) => p.contacts).every((c) => c.email === null)).toBe(true); // the sample publishes no emails
    expect(ps.every((p) => p.score?.max === 9 && p.score.breakdown.length === 0)).toBe(true); // overall scores only
    expect(r.data!.fileIssues!.some((i) => /breakdown/i.test(i.message))).toBe(true);
    expect(r.data!.text!.length).toBeGreaterThan(500); // editable-text fallback
  });

  it.skipIf(!LINKED_PDF || !existsSync(LINKED_PDF))("reads a PDF with hyperlinked sources and keeps scores out of 10", async () => {
    actAs(ops);
    const fd = new FormData();
    fd.set("file", new File([readFileSync(LINKED_PDF)], "linked-pack.pdf", { type: "application/pdf" }));
    const r = await readResearchFile(fd);
    expect(r.ok, r.error).toBe(true);
    const ps = r.data!.prospects!;
    expect(ps.map((p) => `${p.score?.total}/${p.score?.max}`)).toEqual(["9/10", "8/10", "7/10", "7/10", "6/10"]);
    expect(ps.every((p) => p.sources.length === 2 && p.sources.every((s) => /^https:\/\//.test(s.url ?? "")))).toBe(true);
    expect(ps.every((p) => !/Research source/.test(p.outreach.suggested_approach ?? ""))).toBe(true);
    expect(ps.map((p) => p.organisation.country)).toEqual(["USA", "USA", "Canada", "USA", "Canada"]);
    const sixPoint = { id: uuid(), max_score: 6, threshold: 5, criteria: [] };
    expect(ps.flatMap((p) => checkProspect(p, sixPoint)).filter((i) => i.level === "error")).toEqual([]);
  });

  it("explains the fallback when a PDF has no extractable text", async () => {
    actAs(ops);
    const fd = new FormData();
    fd.set("file", new File([Buffer.from("%PDF-1.4\n%%EOF\n")], "scan.pdf", { type: "application/pdf" }));
    const r = await readResearchFile(fd);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/JSON|text/);
  });
});

describe("Review, publish, approve, outreach, report", () => {
  it("edits a prospect in place before publishing", async () => {
    actAs(ops);
    const id = A.ids[1]!;
    const loaded = await loadQuickProspect(id);
    expect(loaded.ok, loaded.error).toBe(true);
    const r = await quickSaveProspect({ ...loaded.data!.values, why_selected: `Edited before publishing ${RUN}`, contact_title: "Chief Projects Officer" });
    expect(r.ok, r.error).toBe(true);
    const [p] = await sql<{ relevance: string; current_version_id: string | null }[]>`select relevance, current_version_id from prospects where id = ${id}`;
    expect(p!.relevance).toBe(`Edited before publishing ${RUN}`);
    expect(p!.current_version_id).toBeNull();
  });

  it("publishes the whole batch with one grouped client notification", async () => {
    actAs(ops);
    const t0 = performance.now();
    const r = await publishBatch({ ok: false }, form({ id: A.batch, confirm: "yes" }));
    timings.publish31 = Math.round(performance.now() - t0);
    expect(r.ok, r.error).toBe(true);
    const notes = await sql<{ n: number }[]>`select count(*)::int as n from notifications where user_id = ${client.id} and kind = 'batch_published'`;
    expect(notes[0]!.n).toBe(1);
    const [{ pending }] = await sql<{ pending: number }[]>`select count(*)::int as pending from prospects where batch_id = ${A.batch} and approval_status = 'pending_approval'`;
    expect(pending).toBe(31);
    // Internal notes never reach the published snapshot.
    const [{ leaked }] = await sql<{ leaked: number }[]>`select count(*)::int as leaked from prospect_versions where batch_id = ${A.batch} and snapshot::text like ${`%PRIVATE-${RUN}%`}`;
    expect(leaked).toBe(0);
  });

  it("records client approvals, bulk outreach with per-prospect messages, a reply and the daily report", async () => {
    actAs(client);
    const approve = A.ids.slice(0, 10);
    expect((await recordDecision({ prospectIds: approve, decision: "approved", confirmBulk: true })).ok).toBe(true);

    // Messages written elsewhere, matched by email, name and stable ID.
    const rows = await sql<{ id: string; name: string; emails: string[] }[]>`
      select p.id, p.organisation_name as name, array(select lower(email) from prospect_contacts c where c.prospect_id = p.id and c.email is not null) as emails
      from prospects p where p.id = any(${approve}::uuid[])`;
    const csv = ["organisation,email,subject,body",
      ...rows.slice(0, 5).map((r, i) => `"${r.name}",,Courts at ${r.name},"Hello, about your clubhouse (${i})."`),
      ...rows.slice(5, 9).map((r, i) => `,${r.emails[0]},Follow the plan,"Personal note ${i} for ${r.name}"`)].join("\n");
    const parsedMsgs = parseMessages(csv);
    expect(parsedMsgs.error).toBeUndefined();
    const json = JSON.stringify([{ prospect_id: rows[9]!.id, subject: "By ID", body: "Matched by ID" }, { organisation: "Unknown Org", body: "x" }]);
    const matched = [...matchMessages(parsedMsgs.messages, rows), ...matchMessages(parseMessages(json).messages, rows)];
    expect(matched.filter((m) => m.status === "matched")).toHaveLength(10);
    expect(matched.find((m) => m.message.organisation === "Unknown Org")!.status).toBe("unmatched");

    actAs(ops);
    // Backdate within today (workspace time) so the daily report counts it even just after midnight.
    const sinceMidnight = (() => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number); return (h! * 60 + m!) * 60_000; })();
    const back = Math.max(60_000, Math.min(30 * 60_000, sinceMidnight - 60_000));
    const at = toLocalInput(new Date(Date.now() - back), TZ);
    const t0 = performance.now();
    const perRow = matched.filter((m) => m.status === "matched").map((m) => ({ prospectId: (m as { prospectId: string }).prospectId, subject: m.message.subject ?? undefined, body: m.message.body ?? undefined }));
    const out = await bulkRecordOutreach({ prospectIds: approve, kind: "initial", occurredAt: at, senderEmail: "outreach@proddock.example", nextFollowUpOn: ymdInTz(new Date(Date.now() + 4 * 86400_000), TZ), rows: perRow, confirmed: true });
    timings.bulkOutreach10 = Math.round(performance.now() - t0);
    expect(out.ok, out.error).toBe(true);
    expect(out.message).toMatch(/^10 prospects updated/);
    const events = await sql<{ prospect_id: string; body: string; subject: string }[]>`select prospect_id, body, subject from outreach_events where prospect_id = any(${approve}::uuid[]) and kind = 'initial'`;
    expect(events).toHaveLength(10);
    expect(new Set(events.map((e) => e.body)).size).toBe(10); // no shared generic body
    expect(events.find((e) => e.prospect_id === rows[9]!.id)!.body).toBe("Matched by ID");

    // Unapproved prospects are skipped, not overridden.
    const blocked = await bulkRecordOutreach({ prospectIds: [A.ids[20]!], kind: "initial", occurredAt: at, confirmed: true });
    expect(blocked.ok).toBe(false);

    // Follow-up date in bulk.
    const fu = await bulkRecordOutreach({ prospectIds: approve.slice(0, 3), kind: "follow_up_date", nextFollowUpOn: ymdInTz(new Date(Date.now() + 7 * 86400_000), TZ), confirmed: true });
    expect(fu.ok, fu.error).toBe(true);

    const reply = await recordResponse({ ok: false }, form({ prospectId: approve[0]!, receivedAt: toLocalInput(new Date(Date.now() - Math.min(5 * 60_000, back / 2)), TZ), category: "positive_interest", content: "Interested. Please send details." }));
    expect(reply.ok, reply.error).toBe(true);

    // Daily report drafted from records.
    const open = await run(() => openTodaysReport({ ok: false }, form({ campaignId: A.campaign })));
    expect(open).toHaveProperty("redirect");
    const reportId = (open as { redirect: string }).redirect.match(/reports\/([0-9a-f-]{36})/)![1]!;
    const reopen = await run(() => openTodaysReport({ ok: false }, form({ campaignId: A.campaign })));
    expect((reopen as { redirect: string }).redirect).toContain(reportId); // one daily update per campaign per day
    const [rep] = await sql<{ sections: Record<string, string | null> }[]>`select sections from reports where id = ${reportId}`;
    expect(rep!.sections.worked_on).toMatch(/Researched 31 prospects/);
    expect(rep!.sections.worked_on).toMatch(/Published Research/);
    expect(rep!.sections.outreach).toMatch(/Initial emails sent to 10 prospects/);
    expect(rep!.sections.responses).toMatch(/Positive interest/);
    expect(rep!.sections.worked_on).toMatch(/10 approved/);
    expect(rep!.sections.decisions_needed).not.toMatch(/approved/);
    expect(rep!.sections.decisions_needed).toMatch(/21 prospects are waiting/);
    expect(rep!.sections.observations ?? null).toBeNull(); // narrative is left to the team
    expect((await refreshReportFacts({ ok: false }, form({ reportId }))).ok).toBe(true);
    const pub = await publishReport({ ok: false }, form({ reportId }));
    expect(pub.ok, pub.error).toBe(true);
    const [revision] = await sql<{ metrics: Record<string, number> }[]>`select metrics from report_revisions where report_id = ${reportId}`;
    expect(revision!.metrics.initial_sent).toBe(10);
    expect(revision!.metrics.approved).toBe(10);
  });
});

describe("New client with logins", () => {
  it("creates the client, its portal and the people's logins in one step, and they can sign in", async () => {
    actAs(boss);
    const slug = `newco-${RUN}`;
    const chosen = `Chosen-${RUN}-Pass9`;
    const base = { clientName: `NewCo ${RUN}`, slug, timezone: "Europe/London", mustChange: "on" };
    const people = {
      personName: ["Alex Reviewer", "Viv Viewer"],
      personEmail: [`alex.${RUN}@newco.test`, `viv.${RUN}@newco.test`],
      personPassword: [chosen, ""],
      personRole: ["client_reviewer", "client_viewer"],
    };

    const weak = await createClientWorkspace({ ok: false }, form({ ...base, ...people, personPassword: ["short", ""] }));
    expect(weak.ok).toBe(false);
    expect(weak.error).toMatch(/12 characters/);
    const twice = await createClientWorkspace({ ok: false }, form({ ...base, ...people, personEmail: [people.personEmail[0]!, people.personEmail[0]!] }));
    expect(twice.error).toMatch(/twice/);
    expect(await sql`select 1 from workspaces where slug = ${slug}`).toHaveLength(0); // nothing half-made

    const r = await createClientWorkspace({ ok: false }, form({ ...base, ...people }));
    expect(r.ok, r.error).toBe(true);
    const d = r.data!;
    const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${d.workspaceId}`;
    trackOrg(w!.client_org_id);
    const ids = await sql<{ id: string; email: string; must_change_password: boolean; role: string }[]>`
      select p.id, p.email, p.must_change_password, m.role from profiles p join workspace_members m on m.user_id = p.id and m.workspace_id = ${d.workspaceId}
      where p.global_role = 'client' order by p.email`;
    ids.forEach((u) => trackUser(u.id));
    expect(ids.map((u) => u.role)).toEqual(["client_reviewer", "client_viewer"]);
    expect(ids.every((u) => u.must_change_password)).toBe(true);
    expect(d.loginPath).toBe(`/login?next=/c/${slug}`);
    expect(d.logins[0]!.password).toBe(chosen);
    expect(d.logins[1]!.generated).toBe(true);
    expect(d.logins[1]!.password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/);

    // Both can sign in with those passwords, and see only their own workspace.
    for (const [i, u] of ids.entries()) {
      const tu: TestUser = { id: u.id, email: u.email, password: d.logins.find((l) => l.email === u.email)!.password, role: "client", fullName: people.personName[i]! };
      await signIn(tu);
      const seen = await asUser(u.id, (tx) => tx<{ id: string }[]>`select id from workspaces`);
      expect(seen.map((x) => x.id)).toEqual([d.workspaceId]);
    }

    const again = await createClientWorkspace({ ok: false }, form({ ...base, slug: `${slug}-2`, ...people }));
    expect(again.error).toMatch(/already exists/);
  });
});

describe("Quick setup", () => {
  it("duplicates a campaign's settings and scorecard without prospects or decisions", async () => {
    actAs(ops);
    const copy = await newCampaign(A.ws, `Copy ${RUN}`, { copyScorecardFrom: A.campaign, "s.target_regions": "Delhi NCR" });
    const [c] = await sql<{ settings: Record<string, unknown>; scorecard_template_id: string | null }[]>`select settings, scorecard_template_id from campaigns where id = ${copy}`;
    expect(c!.settings.daily_research_target).toBe(30);
    expect(c!.scorecard_template_id).not.toBeNull();
    const crit = await sql<{ label: string }[]>`select label from scorecard_criteria where template_id = ${c!.scorecard_template_id!} order by sort`;
    expect(crit.map((x) => x.label)).toEqual(["Location", "Project stage", "Decision maker"]);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from prospects where campaign_id = ${copy}`;
    expect(n).toBe(0);
    // Another workspace's scorecard cannot be copied by someone without access to it.
    actAs(outsider);
    const other = await newCampaign(B.ws, `Copy attempt ${RUN}`, { copyScorecardFrom: A.campaign });
    const [o] = await sql<{ scorecard_template_id: string | null }[]>`select scorecard_template_id from campaigns where id = ${other}`;
    expect(o!.scorecard_template_id).toBeNull();
  });

  it("Quick Add saves into today's batch with only the organisation name", async () => {
    actAs(ops);
    const r = await quickSaveProspect({ workspaceId: A.ws, campaignId: A.campaign, organisation_name: `Quick Only Name ${RUN}` });
    expect(r.ok, r.error).toBe(true);
    const [p] = await sql<{ batch_id: string | null; research_status: string }[]>`select batch_id, research_status from prospects where id = ${r.data!.id}`;
    expect(p!.batch_id).not.toBeNull();
    expect(p!.batch_id).not.toBe(A.batch); // today's daily batch is published, so a supplement is opened
    const [b] = await sql<{ status: string; title: string }[]>`select status, title from batches where id = ${p!.batch_id!}`;
    expect(b!.status).toBe("draft");
    expect(b!.title).toMatch(/additional research/);
  });
});
