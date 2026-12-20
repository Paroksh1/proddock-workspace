/**
 * Automatic submission of a staged email draft when the client approves a prospect
 * (supabase/migrations/20261220000100_auto_draft_on_approval.sql).
 *
 * The automation is opt-in per campaign. These tests run the app's real server actions with row-level
 * security on throwaway workspaces: one enrolled client ("GoSportz stand-in"), one client that keeps the
 * default ("FTI stand-in") and a third client. Nothing contacts a provider or sends email.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toLocalInput } from "@/lib/format";
import { parseResearchJson } from "@/lib/research/format";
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

const TZ = "Asia/Kolkata";
const today = () => new Date().toISOString().slice(0, 10);

let boss: TestUser;
let ops: TestUser;

interface Client { ws: string; reviewer: TestUser; campaign: string }
const G = {} as Client; // enrolled ("GoSportz stand-in")
const F = {} as Client; // default, never enrolled ("FTI stand-in")
const O = {} as Client; // another client, default
let G2 = ""; // a second, non-enrolled campaign in the enrolled client's workspace
let GNOAPPROVAL = ""; // an enrolled campaign that does not use email approval

const orgName = (key: string) => `${createHash("sha256").update(key + RUN).digest("hex").slice(0, 12)} ${key}`;
const mail = (key: string) => `director@${key.toLowerCase()}-${RUN}.example`;

function prospect(key: string) {
  const email = mail(key);
  const domain = email.split("@")[1];
  return {
    ref: key,
    organisation: { name: orgName(key), website: `https://${domain}`, country: "India", city: "Mumbai" },
    opportunity: { project_name: `Courts ${key}`, details: `Sports amenity (${key}).`, why_selected: `Planned courts (${key}).` },
    qualification: { matches_target_profile: true, reasoning: `Developer with planned courts (${key}).` },
    contacts: [{
      name: `Person ${key}`, job_title: "Director", department: "Management", email, primary: true, email_type: "personal",
      role_verification: { status: "confirmed", source: `https://${domain}/team`, checked_on: today() },
      email_discovery: { method: "published_source", source_url: `https://${domain}/contact`, source_type: "company website", discovered_on: today(), publication: "published", excerpt: null, notes: null },
      verifications: [{ provider: "ExampleVerify (illustrative)", provider_result: "deliverable", status: "valid", verified_at: new Date().toISOString(),
        provider_reference: "ILLUSTRATIVE", evidence: "Illustrative record. Not a real verification." }],
      eligibility: {
        recipient_jurisdiction: "India", sender_jurisdiction: "India", framework: "India DPDP Act 2023 (business contact)",
        status: "eligible", basis: "Business contact for a business enquiry", explanation: "Illustrative assessment.",
        source_urls: [`https://${domain}/contact`], evidence: "Illustrative.", assessed_on: today(), assessed_by: "Auto-draft test",
        conditions: null, review_by: null, unresolved_concerns: null, human_review_required: false, client_visible: true,
      },
    }],
    sources: [{ title: `Page ${key}`, url: `https://news.example/${RUN}/${key}`, published_on: "2026-11-20", accessed_on: today(), finding: "Courts planned.", reliability: "primary_source", visibility: "client" }],
    score: { total: 8, max: 10, breakdown: [] },
    priority: "high", confidence: "medium",
  };
}

async function newClient(c: Client, label: string, opts: { messageApproval?: boolean } = {}) {
  actAs(boss);
  const r = await run(() => createClientWorkspace({ ok: false }, form({ clientName: `${label} ${RUN}`, slug: `${label.toLowerCase()}-${RUN}`, timezone: TZ })));
  c.ws = (r as { redirect: string }).redirect.match(/clients\/([0-9a-f-]{36})/)![1]!;
  const [w] = await sql<{ client_org_id: string }[]>`select client_org_id from workspaces where id = ${c.ws}`;
  trackOrg(w!.client_org_id);
  expect((await saveMembership({ ok: false }, form({ workspaceId: c.ws, userId: ops.id, role: "operations", canPublish: "on", canDelete: "on" }))).error).toBeUndefined();
  c.reviewer = await createTestUser("client", `${label} Reviewer`);
  actAs(boss);
  expect((await saveMembership({ ok: false }, form({ workspaceId: c.ws, userId: c.reviewer.id, role: "client_reviewer" }))).error).toBeUndefined();
  c.campaign = await newCampaign(c.ws, `${label} campaign ${RUN}`, opts);
}

async function newCampaign(ws: string, name: string, opts: { messageApproval?: boolean } = {}) {
  actAs(ops);
  const r = await run(() => saveCampaign({ ok: false }, form({ workspaceId: ws, name, status: "active", approvalRequired: "true",
    messageApprovalRequired: opts.messageApproval === false ? "false" : "true", "s.client_timezone": TZ })));
  expect(r, JSON.stringify(r)).toHaveProperty("redirect");
  const id = (r as { redirect: string }).redirect.match(/campaigns\/([0-9a-f-]{36})/)![1]!;
  const sc = await saveScorecard({ ok: false }, form({ campaignId: id, name: "Fit", threshold: "6", criteria: JSON.stringify([{ label: "Fit", points: 5 }, { label: "Timing", points: 5 }]) }));
  expect(sc.ok, sc.error).toBe(true);
  return id;
}

/** Import and publish prospects; returns ids by key. */
async function load(ws: string, campaignId: string, keys: string[]) {
  actAs(ops);
  const parsed = parseResearchJson(JSON.stringify({
    schema_version: "2.0",
    research_run: { external_run_id: `auto-${RUN}-${uuid().slice(0, 8)}`, research_date: today(), prepared_by: "Auto-draft test", illustrative: true },
    accepted_prospects: keys.map(prospect),
  }));
  expect(parsed.fileIssues.filter((i) => i.level === "error")).toEqual([]);
  const check = await checkResearch({ workspaceId: ws, campaignId, prospects: parsed.prospects });
  expect(check.ok, check.error).toBe(true);
  const r = await importResearch({
    workspaceId: ws, campaignId, batchId: null, researchDate: null, submissionKey: uuid(), source: { kind: "json", filename: "auto.json" },
    rows: parsed.prospects.map((p) => ({ prospect: p, allowFlagged: true })), schemaVersion: parsed.schemaVersion, run: parsed.run, qc: parsed.qc, candidates: parsed.candidates,
  });
  expect(r.ok, r.error).toBe(true);
  const ids: Record<string, string> = {};
  for (const k of keys) {
    const id = r.data!.imported.find((x) => x.name === orgName(k))?.id;
    expect(id, `${k} imported`).toBeTruthy();
    ids[k] = id!;
  }
  expect(r.data!.heldBack ?? [], JSON.stringify(r.data!.heldBack)).toEqual([]);
  const pub = await publishBatch({ ok: false }, form({ id: r.data!.batchId, confirm: "yes" }));
  expect(pub.ok, pub.error).toBe(true);
  return ids;
}

/** Stage an email the way the ops tooling does (database owner, outside any user session). */
async function stage(pid: string, opts: { email?: string; subject?: string; ws?: string; campaign?: string; contact?: string | null } = {}) {
  const [p] = await sql<{ workspace_id: string; campaign_id: string; organisation_name: string }[]>`select workspace_id, campaign_id, organisation_name from prospects where id = ${pid}`;
  const key = p!.organisation_name.split(" ")[1]!;
  const [row] = await sql<{ id: string }[]>`
    insert into staged_outreach_drafts (workspace_id, campaign_id, prospect_id, contact_id, recipient_name, recipient_email, subject, body, template_ref, source_ref)
    values (${opts.ws ?? p!.workspace_id}, ${opts.campaign ?? p!.campaign_id}, ${pid}, ${opts.contact ?? null}, ${`Person ${key}`}, ${opts.email ?? mail(key)},
            ${opts.subject ?? `Courts at ${key}`}, ${`Hi,\n\nA staged first-touch email for ${key}.\n\nRehan`}, 'template-03', 'auto-draft.test')
    returning id`;
  return row!.id;
}

const drafts = (pid: string) => sql<{ id: string; status: string; recipient_email: string; subject: string; body: string; version: number; contact_id: string | null }[]>`
  select id, status, recipient_email, subject, body, version, contact_id from outreach_drafts where prospect_id = ${pid} order by version`;
const staged = async (id: string) => (await sql<{ status: string; draft_id: string | null; last_error: string | null; attempts: number }[]>`
  select status, draft_id, last_error, attempts from staged_outreach_drafts where id = ${id}`)[0]!;
const approve = (c: Client, ids: string[]) => {
  actAs(c.reviewer);
  return recordDecision({ prospectIds: ids, decision: "approved", confirmBulk: ids.length > 1 ? true : undefined });
};
const eventsFor = async (pid: string) => (await sql<{ n: number }[]>`select count(*)::int as n from outreach_events where prospect_id = ${pid}`)[0]!.n;

/** Everything about one client's workspace that the automation could touch. */
async function fingerprint(ws: string) {
  const q = async (t: string) => (await sql.unsafe(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h, count(*)::int as n from ${t} x where workspace_id = $1`, [ws]))[0] as unknown as { h: string; n: number };
  return {
    drafts: await q("outreach_drafts"),
    events: await q("outreach_events"),
    staged: await q("staged_outreach_drafts"),
    notificationsMsg: (await sql<{ n: number }[]>`select count(*)::int as n from notifications where workspace_id = ${ws} and kind in ('message_approval', 'auto_draft_failed')`)[0]!.n,
    autoAudit: (await sql<{ n: number }[]>`select count(*)::int as n from audit_events where workspace_id = ${ws} and (action like 'message.%')`)[0]!.n,
    outreach: (await sql<{ s: string }[]>`select coalesce(string_agg(outreach_status, ',' order by id), '') as s from prospects where workspace_id = ${ws}`)[0]!.s,
  };
}

const P: Record<string, string> = {};
const FP: Record<string, string> = {};
const OP: Record<string, string> = {};
const S: Record<string, string> = {};

beforeAll(async () => {
  boss = await createTestUser("super_admin", "Auto Boss");
  ops = await createTestUser("operations", "Auto Ops");
  await newClient(G, "Gsz");
  await newClient(F, "Fti");
  await newClient(O, "Other");
  G2 = await newCampaign(G.ws, `Gsz second campaign ${RUN}`);
  GNOAPPROVAL = await newCampaign(G.ws, `Gsz no email approval ${RUN}`, { messageApproval: false });
  // Enrol exactly the GoSportz stand-in's main campaign and the no-email-approval campaign.
  await sql`insert into auto_draft_enrolments (campaign_id, workspace_id, enabled, submit_as, note) values (${G.campaign}, ${G.ws}, true, ${boss.id}, 'test'), (${GNOAPPROVAL}, ${G.ws}, true, ${boss.id}, 'test')`;

  Object.assign(P, await load(G.ws, G.campaign, ["HAPPY", "HOLD", "REJECT", "CHANGES", "DUP", "RACE", "MISSING", "BADADDR", "LATE", "EDIT", "NOSEND"]));
  Object.assign(P, await load(G.ws, G2, ["SECOND"]));
  Object.assign(P, await load(G.ws, GNOAPPROVAL, ["NOAPPROVAL"]));
  Object.assign(FP, await load(F.ws, F.campaign, ["FTIA", "FTIB"]));
  Object.assign(OP, await load(O.ws, O.campaign, ["OTHERA"]));

  for (const k of ["HAPPY", "HOLD", "REJECT", "CHANGES", "DUP", "RACE", "EDIT", "NOSEND", "SECOND", "NOAPPROVAL"]) S[k] = await stage(P[k]!);
  S.BADADDR = await stage(P.BADADDR!, { email: `someone.else@unrelated-${RUN}.example` });
  // Staged rows on clients that are not enrolled: even if someone staged them, nothing may happen.
  S.FTIA = await stage(FP.FTIA!);
  S.OTHERA = await stage(OP.OTHERA!);
});

afterAll(async () => {
  await cleanup();
  await sql.end();
});

describe("Feature flag: GoSportz-only, default off", () => {
  it("only explicitly enrolled campaigns are enabled; every other campaign has no enrolment", async () => {
    const rows = await sql<{ campaign_id: string }[]>`select campaign_id from auto_draft_enrolments where workspace_id in (${G.ws}, ${F.ws}, ${O.ws}) and enabled`;
    expect(rows.map((r) => r.campaign_id).sort()).toEqual([G.campaign, GNOAPPROVAL].sort());
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from auto_draft_enrolments where campaign_id in (${F.campaign}, ${O.campaign}, ${G2})`;
    expect(n).toBe(0);
  });

  it("an enrolment cannot name a campaign of another workspace", async () => {
    await expect(sql`insert into auto_draft_enrolments (campaign_id, workspace_id, enabled, submit_as) values (${F.campaign}, ${G.ws}, true, ${boss.id})`).rejects.toThrow(/does not belong/);
  });

  it("an enrolment must submit as active ProdDock staff, never as a client account", async () => {
    await expect(sql`insert into auto_draft_enrolments (campaign_id, workspace_id, enabled, submit_as) values (${G2}, ${G.ws}, true, ${G.reviewer.id})`).rejects.toThrow(/submit_as/);
  });

  it("clients cannot see staged emails or enrolments, and cannot trigger a retry", async () => {
    const seen = await asUser(G.reviewer.id, async (tx) => ({
      staged: (await tx<{ n: number }[]>`select count(*)::int as n from staged_outreach_drafts`)[0]!.n,
      enrol: (await tx<{ n: number }[]>`select count(*)::int as n from auto_draft_enrolments`)[0]!.n,
    }));
    expect(seen).toEqual({ staged: 0, enrol: 0 });
    await expect(asUser(G.reviewer.id, (tx) => tx`select app.retry_staged_draft(${S.HAPPY!}::uuid)`)).rejects.toThrow(/PERMISSION/);
    await expect(asUser(G.reviewer.id, (tx) => tx`select app.submit_staged_draft(${P.HAPPY!}::uuid)`)).rejects.toThrow(/permission denied/);
    await expect(asUser(G.reviewer.id, (tx) => tx`insert into staged_outreach_drafts (workspace_id, campaign_id, prospect_id, recipient_email, subject, body)
      values (${G.ws}, ${G.campaign}, ${P.LATE!}, ${mail("LATE")}, 's', 'b')`)).rejects.toThrow();
  });
});

describe("Enrolled client: prospect approval submits the staged email", () => {
  it("before approval: nothing is submitted", async () => {
    expect(await drafts(P.HAPPY!)).toEqual([]);
    expect((await staged(S.HAPPY!)).status).toBe("staged");
  });

  it("approval → the staged email appears as one draft awaiting the client's email approval, and the reviewer is notified", async () => {
    const r = await approve(G, [P.HAPPY!]);
    expect(r.ok, r.error).toBe(true);
    const d = await drafts(P.HAPPY!);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ status: "submitted", recipient_email: mail("HAPPY"), subject: "Courts at HAPPY", version: 1 });
    expect(d[0]!.body).toContain("staged first-touch email for HAPPY");
    expect(d[0]!.contact_id).toBeTruthy();
    expect(await staged(S.HAPPY!)).toMatchObject({ status: "submitted", draft_id: d[0]!.id, last_error: null, attempts: 1 });
    const [p] = await sql<{ approval_status: string; outreach_status: string }[]>`select approval_status, outreach_status from prospects where id = ${P.HAPPY!}`;
    expect(p).toEqual({ approval_status: "approved", outreach_status: "message_prepared" });
    // The approving reviewer is notified (the existing "Email draft awaiting your approval" notice).
    const [note] = await sql<{ title: string; link: string }[]>`select title, link from notifications where user_id = ${G.reviewer.id} and kind = 'message_approval' and group_key = ${`msg:${P.HAPPY}`}`;
    expect(note!.title).toBe(`Email draft awaiting your approval: ${orgName("HAPPY")}`);
    expect(note!.link).toContain(`/prospects/${P.HAPPY}`);
    // Visible to the client reviewer through row-level security, as on the portal.
    const visible = await asUser(G.reviewer.id, (tx) => tx<{ status: string }[]>`select status from outreach_drafts where prospect_id = ${P.HAPPY!}`);
    expect(visible.map((x) => x.status)).toEqual(["submitted"]);
    const [audit] = await sql<{ client_visible: boolean }[]>`select client_visible from audit_events where entity_id = ${P.HAPPY!} and action = 'message.submitted'`;
    expect(audit!.client_visible).toBe(true);
  });

  it("the client then approves or requests changes through the existing email decision", async () => {
    const [d] = await drafts(P.HAPPY!);
    actAs(ops);
    const staffTry = await decideMessage({ ok: false }, form({ draftId: d!.id, decision: "approved", feedback: "" }));
    expect(staffTry.ok, "staff cannot approve the email on the client's behalf").toBe(false);
    actAs(G.reviewer);
    const ok = await decideMessage({ ok: false }, form({ draftId: d!.id, decision: "approved", feedback: "" }));
    expect(ok.ok, ok.error).toBe(true);
    expect((await drafts(P.HAPPY!))[0]!.status).toBe("approved");
  });
});

describe("Not approved → no email", () => {
  it("on hold, rejected or changes requested: no draft", async () => {
    actAs(G.reviewer);
    expect((await recordDecision({ prospectIds: [P.HOLD!], decision: "on_hold", revisitOn: "2027-03-01" })).ok).toBe(true);
    expect((await recordDecision({ prospectIds: [P.REJECT!], decision: "rejected", reason: "not_relevant" })).ok).toBe(true);
    expect((await recordDecision({ prospectIds: [P.CHANGES!], decision: "changes_requested", comment: "Check the project." })).ok).toBe(true);
    for (const k of ["HOLD", "REJECT", "CHANGES"]) {
      expect(await drafts(P[k]!), k).toEqual([]);
      expect((await staged(S[k]!)).status, k).toBe("staged");
    }
  });

  it("a direct call for an unapproved prospect does nothing", async () => {
    const [{ r }] = await sql<{ r: string }[]>`select app.submit_staged_draft(${P.HOLD!}::uuid) as r`;
    expect(r).toBe("not_approved");
    expect(await drafts(P.HOLD!)).toEqual([]);
  });
});

describe("Duplicates", () => {
  it("withdraw and re-approve, a repeated call, or a second staging: still exactly one draft", async () => {
    expect((await approve(G, [P.DUP!])).ok).toBe(true);
    actAs(G.reviewer);
    expect((await recordDecision({ prospectIds: [P.DUP!], decision: "withdrawn", comment: "Wrong project." })).ok).toBe(true);
    expect((await approve(G, [P.DUP!])).ok).toBe(true);
    const [{ r }] = await sql<{ r: string }[]>`select app.submit_staged_draft(${P.DUP!}::uuid) as r`;
    expect(r).toBe("already_submitted");
    await expect(stage(P.DUP!)).rejects.toThrow(/staged_outreach_drafts_one_live/);
    expect(await drafts(P.DUP!)).toHaveLength(1);
  });

  it("two simultaneous approvals of the same prospect produce one draft", async () => {
    const results = await Promise.all([approve(G, [P.RACE!]), approve(G, [P.RACE!])]);
    expect(results.filter((x) => x.ok).length).toBeGreaterThanOrEqual(1);
    expect(await drafts(P.RACE!)).toHaveLength(1);
  });

  it("a prospect that already has a manual draft is skipped, not duplicated", async () => {
    expect((await approve(G, [P.EDIT!])).ok).toBe(true); // auto-submitted
    // Simulate a separate staged row arriving later for a prospect that already has a draft.
    const [{ r }] = await sql<{ r: string }[]>`select app.submit_staged_draft(${P.EDIT!}::uuid) as r`;
    expect(r).toBe("already_submitted");
    expect(await drafts(P.EDIT!)).toHaveLength(1);
  });
});

describe("Missing or invalid staged email: safe, visible failure; approval stands", () => {
  it("no staged email: approval succeeds, no draft, staff are told", async () => {
    const r = await approve(G, [P.MISSING!]);
    expect(r.ok, r.error).toBe(true);
    expect(await drafts(P.MISSING!)).toEqual([]);
    const [p] = await sql<{ approval_status: string }[]>`select approval_status from prospects where id = ${P.MISSING!}`;
    expect(p!.approval_status).toBe("approved");
    const [a] = await sql<{ client_visible: boolean }[]>`select client_visible from audit_events where entity_id = ${P.MISSING!} and action = 'message.auto_submit_failed'`;
    expect(a!.client_visible).toBe(false);
    const staff = await sql<{ user_id: string }[]>`select user_id from notifications where kind = 'auto_draft_failed' and group_key = ${`autodraft-missing:${P.MISSING}`}`;
    expect(staff.map((x) => x.user_id)).toContain(ops.id);
    const clientNotes = await sql`select 1 from notifications where user_id = ${G.reviewer.id} and kind = 'auto_draft_failed'`;
    expect(clientNotes).toHaveLength(0);
  });

  it("staging later for an already-approved prospect submits at once", async () => {
    const id = await stage(P.MISSING!);
    expect((await staged(id)).status).toBe("submitted");
    expect(await drafts(P.MISSING!)).toHaveLength(1);
  });

  it("recipient not a contact of the prospect: failed with the reason, then corrected and retried", async () => {
    expect((await approve(G, [P.BADADDR!])).ok).toBe(true);
    expect(await drafts(P.BADADDR!)).toEqual([]);
    const s = await staged(S.BADADDR!);
    expect(s.status).toBe("failed");
    expect(s.last_error).toMatch(/not a researched contact/);
    // Staff retry before fixing: still failed.
    const again = await asUser(ops.id, (tx) => tx<{ r: string }[]>`select app.retry_staged_draft(${S.BADADDR!}::uuid) as r`);
    expect(again[0]!.r).toBe("failed");
    // Correcting the staged row re-queues it and submits.
    await sql`update staged_outreach_drafts set recipient_email = ${mail("BADADDR")}, status = 'staged' where id = ${S.BADADDR!}`;
    expect((await staged(S.BADADDR!)).status).toBe("submitted");
    expect((await drafts(P.BADADDR!))[0]).toMatchObject({ status: "submitted", recipient_email: mail("BADADDR") });
  });

  it("an enrolled campaign without email approval fails visibly instead of creating an unreviewable draft", async () => {
    expect((await approve(G, [P.NOAPPROVAL!])).ok).toBe(true);
    expect(await drafts(P.NOAPPROVAL!)).toEqual([]);
    expect((await staged(S.NOAPPROVAL!)).last_error).toMatch(/does not use email approval/);
  });
});

describe("Wrong client, campaign, prospect or recipient association is blocked", () => {
  it("cannot stage against another client's workspace or another campaign", async () => {
    await expect(stage(P.LATE!, { ws: F.ws })).rejects.toThrow(/different workspace/);
    await expect(stage(P.LATE!, { campaign: G2 })).rejects.toThrow(/different campaign/);
    await expect(stage(FP.FTIB!, { ws: G.ws, campaign: G.campaign })).rejects.toThrow(/different workspace/);
  });

  it("cannot stage with another prospect's contact", async () => {
    const [ct] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${P.HOLD!} limit 1`;
    await expect(stage(P.LATE!, { contact: ct!.id })).rejects.toThrow(/different prospect/);
  });

  it("a submitted staged email cannot be rewritten", async () => {
    await expect(sql`update staged_outreach_drafts set body = 'changed' where id = ${S.HAPPY!}`).rejects.toThrow(/IMMUTABLE/);
  });
});

describe("Existing email workflow is unchanged", () => {
  it("change request on an auto-submitted email → staff save a new version through the normal flow → client decides again", async () => {
    const [d] = await drafts(P.EDIT!);
    actAs(G.reviewer);
    expect((await decideMessage({ ok: false }, form({ draftId: d!.id, decision: "changes_requested", feedback: "Shorter please." }))).ok).toBe(true);
    const [ct] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${P.EDIT!} limit 1`;
    actAs(ops);
    const s = await saveEmailDraft({ ok: false }, form({ prospectId: P.EDIT!, contactId: ct!.id, recipientEmail: mail("EDIT"), subject: "Courts at EDIT", body: "Shorter.", intent: "submit" }));
    expect(s.ok, s.error).toBe(true);
    const all = await drafts(P.EDIT!);
    expect(all.map((x) => [x.version, x.status])).toEqual([[1, "superseded"], [2, "submitted"]]); // the existing flow supersedes the version that had changes requested
    actAs(G.reviewer);
    expect((await decideMessage({ ok: false }, form({ draftId: all[1]!.id, decision: "approved", feedback: "" }))).ok).toBe(true);
  });
});

describe("Approving a prospect never sends or approves an email", () => {
  it("after auto-submission the email is not approved and no outreach can be recorded with it", async () => {
    expect((await approve(G, [P.NOSEND!])).ok).toBe(true);
    const [d] = await drafts(P.NOSEND!);
    expect(d!.status).toBe("submitted");
    actAs(ops);
    const sent = await recordOutreachEvent({ ok: false }, form({ prospectId: P.NOSEND!, kind: "initial", occurredAt: toLocalInput(new Date(Date.now() - 60_000), TZ),
      draftId: d!.id, recipientEmail: mail("NOSEND"), subject: d!.subject, body: d!.body }));
    expect(sent.ok).toBe(false);
    expect(await eventsFor(P.NOSEND!)).toBe(0);
    for (const k of Object.keys(P)) expect(await eventsFor(P[k]!), k).toBe(0);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from outreach_drafts d join auto_draft_enrolments e on e.workspace_id = d.workspace_id
      where d.workspace_id = ${G.ws} and d.status = 'approved' and d.decided_by is distinct from ${G.reviewer.id}`;
    expect(n, "every approved email was approved by the client reviewer").toBe(0);
  });
});

describe("Isolation: FTI stand-in and other clients keep today's behaviour", () => {
  it("FTI stand-in: approving prospects creates no draft and changes nothing the automation could touch", async () => {
    const before = await fingerprint(F.ws);
    const r = await approve(F, [FP.FTIA!, FP.FTIB!]);
    expect(r.ok, r.error).toBe(true);
    const after = await fingerprint(F.ws);
    expect(after).toEqual(before);
    expect(after.drafts.n).toBe(0);
    expect(await staged(S.FTIA!)).toMatchObject({ status: "staged", attempts: 0, draft_id: null });
    // The manual path behaves exactly as before.
    const [ct] = await sql<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${FP.FTIB!} limit 1`;
    actAs(ops);
    const s = await saveEmailDraft({ ok: false }, form({ prospectId: FP.FTIB!, contactId: ct!.id, recipientEmail: mail("FTIB"), subject: "Manual", body: "Manual draft.", intent: "submit" }));
    expect(s.ok, s.error).toBe(true);
    expect((await drafts(FP.FTIB!)).map((x) => x.status)).toEqual(["submitted"]);
  });

  it("another client: no draft", async () => {
    const before = await fingerprint(O.ws);
    expect((await approve(O, [OP.OTHERA!])).ok).toBe(true);
    expect(await fingerprint(O.ws)).toEqual(before);
    expect(await drafts(OP.OTHERA!)).toEqual([]);
    expect((await staged(S.OTHERA!)).status).toBe("staged");
  });

  it("a non-enrolled campaign in the enrolled client's own workspace: no draft", async () => {
    expect((await approve(G, [P.SECOND!])).ok).toBe(true);
    expect(await drafts(P.SECOND!)).toEqual([]);
    expect((await staged(S.SECOND!)).status).toBe("staged");
  });

  it("disabling the enrolment turns the automation off", async () => {
    await sql`update auto_draft_enrolments set enabled = false where campaign_id = ${G.campaign}`;
    try {
      expect((await approve(G, [P.LATE!])).ok).toBe(true);
      expect(await drafts(P.LATE!)).toEqual([]);
    } finally {
      await sql`update auto_draft_enrolments set enabled = true where campaign_id = ${G.campaign}`;
    }
  });
});
