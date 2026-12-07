/**
 * Development seed data. NEVER run against production.
 *
 *   npm run db:reset && npm run db:seed
 *
 * Creates one workspace, "Example Tours": a fictional client with fictional organisations (marked
 * "(Sample)", .example addresses) used to demonstrate approvals, recorded outreach, a response, a meeting,
 * an opportunity and a published report.
 *
 * Every seeded workspace, campaign, batch, prospect and report is flagged is_sample = true and the UI labels
 * it "Sample data". Seed accounts use the development password in scripts/seed-accounts.ts.
 */
import { sql, asUser, ensureUser, isLocalDatabase, type Tx } from "./script-db";
import { SEED_PASSWORD, SEED_ACCOUNTS } from "./seed-accounts";

if (process.env.ALLOW_SAMPLE_SEED !== "true") {
  console.error("Refusing to seed: set ALLOW_SAMPLE_SEED=true in .env.local (development only).");
  process.exit(1);
}
if (!isLocalDatabase() && !process.argv.includes("--i-understand-this-is-not-local")) {
  console.error("Refusing to seed a non-local database. Production workspaces must start clean.");
  process.exit(1);
}

type Contact = { full_name?: string | null; job_title?: string | null; department?: string | null; email?: string | null;
  verification_status?: string; relevance?: string | null; source?: string | null; is_primary?: boolean };
type Evidence = { title: string; publication?: string | null; url?: string | null; published_on?: string | null; finding?: string | null;
  reliability?: string; note?: string | null };
type Finding = { statement: string; basis: "confirmed" | "reported" | "hypothesis"; source?: string | null };
type Criterion = { criterion_id: string; label: string; points: number; status: "awarded" | "not_awarded" | "unverified"; justification: string | null };

interface ProspectSeed {
  org: Record<string, string | null>;
  research?: Record<string, string | null>;
  rationale?: Record<string, string | null>;
  findings?: Finding[];
  contacts?: Contact[];
  evidence?: Evidence[];
  priority?: "high" | "medium" | "low";
  confidence?: "high" | "medium" | "low";
  score: { total: number; breakdown?: Criterion[]; note?: string | null };
  internal?: { internal_notes?: string | null; info_required?: string | null; qa_status?: string };
  researchStatus?: string;
}

async function insertProspect(
  tx: Tx,
  ctx: { ws: string; campaign: string; batch: string | null; template: { id: string; version: number; max: number; threshold: number }; createdBy: string },
  p: ProspectSeed,
): Promise<string> {
  const row = {
    workspace_id: ctx.ws, campaign_id: ctx.campaign, batch_id: ctx.batch,
    ...p.org, ...(p.research ?? {}), ...(p.rationale ?? {}),
    priority: p.priority ?? "medium", confidence: p.confidence ?? "medium",
    research_status: p.researchStatus ?? "internally_reviewed",
    score_total: p.score.total, score_max: ctx.template.max, score_threshold: ctx.template.threshold,
    is_sample: true, created_by: ctx.createdBy, updated_by: ctx.createdBy,
  };
  const [r] = await tx<{ id: string }[]>`insert into prospects ${tx(row as Record<string, string | number | boolean | null>)} returning id`;
  const id = r!.id;
  await tx`update prospects set findings = ${tx.json((p.findings ?? []) as never)} where id = ${id}`;
  for (const [i, c] of (p.contacts ?? []).entries()) {
    await tx`insert into prospect_contacts ${tx({
      prospect_id: id, workspace_id: ctx.ws, full_name: c.full_name ?? null, job_title: c.job_title ?? null,
      department: c.department ?? null, email: c.email ?? null, verification_status: c.verification_status ?? "requires_verification",
      relevance: c.relevance ?? null, source: c.source ?? null, is_primary: c.is_primary ?? i === 0, sort: i,
    } as Record<string, string | number | boolean | null>)}`;
  }
  for (const [i, e] of (p.evidence ?? []).entries()) {
    await tx`insert into prospect_evidence ${tx({
      prospect_id: id, workspace_id: ctx.ws, title: e.title, publication: e.publication ?? null, url: e.url ?? null,
      published_on: e.published_on ?? null, finding: e.finding ?? null, reliability: e.reliability ?? "not_assessed",
      note: e.note ?? null, sort: i,
    } as Record<string, string | number | null>)}`;
  }
  await tx`insert into score_assessments (prospect_id, workspace_id, template_id, template_version, total, max_score, threshold,
                                          criteria, breakdown_established, note, created_by)
           values (${id}, ${ctx.ws}, ${ctx.template.id}, ${ctx.template.version}, ${p.score.total}, ${ctx.template.max},
                   ${ctx.template.threshold}, ${tx.json((p.score.breakdown ?? []) as never)}, ${!!p.score.breakdown},
                   ${p.score.note ?? null}, ${ctx.createdBy})`;
  await tx`insert into prospect_internal (prospect_id, workspace_id, assigned_researcher_id, qa_status, internal_notes, info_required)
           values (${id}, ${ctx.ws}, ${ctx.createdBy}, ${p.internal?.qa_status ?? "passed"}, ${p.internal?.internal_notes ?? null},
                   ${p.internal?.info_required ?? null})`;
  return id;
}

async function createTemplate(tx: Tx, ws: string, campaign: string, name: string, threshold: number, notes: string,
  criteria: { label: string; description: string; points: number }[], by: string) {
  const max = criteria.filter((c) => c.points > 0).reduce((s, c) => s + c.points, 0);
  const [t] = await tx<{ id: string }[]>`
    insert into scorecard_templates (workspace_id, campaign_id, name, version, max_score, threshold, notes, created_by)
    values (${ws}, ${campaign}, ${name}, 1, ${max}, ${threshold}, ${notes}, ${by}) returning id`;
  const ids: string[] = [];
  for (const [i, c] of criteria.entries()) {
    const [r] = await tx<{ id: string }[]>`insert into scorecard_criteria (template_id, workspace_id, label, description, points, sort)
      values (${t!.id}, ${ws}, ${c.label}, ${c.description}, ${c.points}, ${i}) returning id`;
    ids.push(r!.id);
  }
  await tx`update campaigns set scorecard_template_id = ${t!.id} where id = ${campaign}`;
  return { id: t!.id, version: 1, max, threshold, criteriaIds: ids, criteria };
}

async function main() {
  const exists = await sql`select 1 from workspaces where slug = 'example-tours'`;
  if (exists.length) {
    console.error("Sample workspaces already exist. Run `npm run db:reset` first for a clean seed.");
    process.exit(1);
  }

  // ---------------------------------------------------------------------------------------------
  // People
  // ---------------------------------------------------------------------------------------------
  const ids: Record<string, string> = {};
  for (const a of SEED_ACCOUNTS) {
    ids[a.key] = await ensureUser({ email: a.email, password: SEED_PASSWORD, fullName: a.fullName, title: a.title, role: a.role, mustChangePassword: false });
  }
  const admin = ids.admin!;
  const meera = ids.ops!;
  const tom = ids.ops2!;
  const reviewer = ids.reviewer!;

  // ---------------------------------------------------------------------------------------------
  // Organisations and workspaces (system level, as an administrator would via the UI)
  // ---------------------------------------------------------------------------------------------
  const [demoOrg] = await sql<{ id: string }[]>`insert into client_organisations (name, created_by) values ('Example Tours', ${admin}) returning id`;
  const [demo] = await sql<{ id: string }[]>`insert into workspaces (client_org_id, name, slug, timezone, client_exports_enabled, is_sample, created_by)
    values (${demoOrg!.id}, 'Example Tours', 'example-tours', 'America/New_York', true, true, ${admin}) returning id`;
  const DEMO = demo!.id;
  await sql`insert into workspace_members (workspace_id, user_id, role, can_publish, can_delete, created_by) values
    (${DEMO}, ${meera}, 'operations', true, true, ${admin}),
    (${DEMO}, ${tom}, 'operations', false, false, ${admin}),
    (${DEMO}, ${reviewer}, 'client_reviewer', false, false, ${admin}),
    (${DEMO}, ${ids.viewer!}, 'client_viewer', false, false, ${admin})`;

  // ---------------------------------------------------------------------------------------------
  // Example Tours — fictional demonstration records
  // ---------------------------------------------------------------------------------------------
  const demoSettings = {
    services: "International sports tours for football (soccer) clubs and organisations. [Sample settings — edit to match the agreed campaign.]",
    target_industries: ["Youth and amateur football", "Collegiate athletics"],
    target_org_types: ["Youth soccer clubs with competitive teams", "Soccer academies", "Collegiate soccer programmes"],
    target_regions: ["United States", "Canada"],
    priority_cities: ["Chicago", "Toronto", "Vancouver", "Boston"],
    decision_maker_roles: ["Club director", "Director of coaching", "Head coach"],
    ideal_characteristics: "Competitive teams aged U13–U19 with evidence of interest in international development trips.",
    min_qualification_score: 6,
    exclusion_criteria: "Clubs already travelling with Example Tours or in active discussion with Example Tours.",
    existing_customers_exclude: [], active_quotations_exclude: [], competitors_exclude: [],
    outreach_tone: "Warm, concise and specific to the club; no hard selling.",
    sender_identity: "Example Tours partnerships team (sample)",
    sender_email: "partnerships@example-tours.example",
    sending_window: "09:00–11:30 recipient local time",
    follow_up_intervals: "4 working days, then 7 working days",
    daily_research_target: 10, daily_outreach_target: 10, publication_time: "17:00 ET",
    client_review_expectations: "Jordan reviews each batch within two working days.",
    client_timezone: "Europe/London", target_timezone: "America/New_York", working_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    qualified_opportunity_definition: "A club decision-maker confirms interest in a tour within the next 18 months and agrees to a call.",
    success_definition: "Booked discovery calls with qualified clubs. [Sample]",
  };
  const [demoCampaign] = await sql<{ id: string }[]>`
    insert into campaigns (workspace_id, name, status, objective, approval_required, message_approval_required, start_date, client_contact_name,
                           assigned_staff_id, settings, is_sample, created_by)
    values (${DEMO}, 'North American football clubs — international tours', 'active',
      'Identify suitable North American football clubs and relevant sports organisations for international sports tours.',
      true, false, '2026-12-01', 'Jordan', ${meera}, ${sql.json(demoSettings as never)}, true, ${admin}) returning id`;
  const demoTpl = await sql.begin((tx) => createTemplate(tx as unknown as Tx, DEMO, demoCampaign!.id, "Example Tours tour-fit scorecard (sample)", 6,
    "Sample criteria for demonstration. Edit or replace for the real campaign.",
    [
      { label: "Competitive youth or academy teams (U13–U19)", description: "Teams of tour age at a competitive level.", points: 3 },
      { label: "Evidence of international travel interest", description: "Past tours, published plans or stated interest.", points: 2 },
      { label: "Named decision-maker with business email", description: "Director or coach with a published business email.", points: 2 },
      { label: "Priority region", description: "Located in a priority metro area.", points: 1 },
      { label: "Season calendar allows a summer tour", description: "No conflicting summer commitments known.", points: 1 },
      { label: "Existing exclusive tour-operator relationship", description: "Deduct where an exclusive arrangement is established.", points: -3 },
    ], admin));
  await sql`insert into campaign_revisions (campaign_id, workspace_id, version, snapshot, changed_fields, summary, changed_by)
            select id, workspace_id, 1, to_jsonb(c), '{}', 'Campaign created (sample).', ${admin} from campaigns c where id = ${demoCampaign!.id}`;

  const [b1] = await sql<{ id: string }[]>`
    insert into batches (workspace_id, campaign_id, title, sequence, research_date, summary, targeting_focus, observations, client_questions, status, is_sample, created_by)
    values (${DEMO}, ${demoCampaign!.id}, 'Example Tours — 3 December 2026 — Research batch 01', 1, '2026-12-03',
      'Eight fictional clubs and academies used to demonstrate the review workflow.',
      'Competitive youth clubs and academies in the US Midwest, Northeast and Canada.',
      'Several clubs publish summer travel plans late in the season; timing is noted on each record.',
      'Are collegiate programmes in scope for this campaign?', 'draft', true, ${meera}) returning id`;
  const [b2] = await sql<{ id: string }[]>`
    insert into batches (workspace_id, campaign_id, title, sequence, research_date, summary, status, is_sample, created_by)
    values (${DEMO}, ${demoCampaign!.id}, 'Example Tours — 7 December 2026 — Research batch 02', 1, '2026-12-07',
      'Draft batch in preparation (not visible to the client).', 'draft', true, ${meera}) returning id`;

  const c = demoTpl.criteriaIds;
  const crit = (awards: [number, "awarded" | "not_awarded" | "unverified", string | null][]): Criterion[] =>
    awards.map(([i, status, justification]) => ({ criterion_id: c[i]!, label: demoTpl.criteria[i]!.label, points: demoTpl.criteria[i]!.points, status, justification }));
  const sampleNote = "Fictional sample record for demonstration.";
  const demoSeeds: (ProspectSeed & { key: string })[] = [
    { key: "lakeshore", org: { organisation_name: "Lakeshore Youth Soccer Club (Sample)", website: "https://lakeshore-ysc.example", industry: "Youth football", category: "Youth soccer club", country: "United States", region: "Illinois", city: "Chicago", project_name: "Summer 2027 international development trip" },
      research: { opportunity_summary: "The club's (fictional) newsletter mentions plans for an international development trip for its U16 and U17 teams in summer 2027.", relevance: "Competitive teams of tour age with a stated travel plan.", why_now: "Travel planning for summer 2027 typically starts in winter.", relevant_service: "Escorted international football tour" },
      rationale: { primary_reason: "Stated plan for a 2027 trip.", personalisation_angle: "Reference the U17 team's regional final.", opening_approach: "Short note offering a tour outline for summer 2027.", value_proposition: "Fully organised tour with matches against European academies." },
      findings: [{ statement: "Plans an international trip for U16/U17 teams in summer 2027.", basis: "reported", source: "Club newsletter (fictional)" }],
      contacts: [{ full_name: "Dana Whitfield", job_title: "Club Director", email: "director@lakeshore-ysc.example", verification_status: "verified_externally", is_primary: true }],
      evidence: [{ title: "Club newsletter, November 2026 (fictional)", publication: "Lakeshore YSC", url: "https://lakeshore-ysc.example/news", published_on: "2026-11-20", reliability: "primary_source" }],
      priority: "high", score: { total: 8, breakdown: crit([[0, "awarded", "U15–U17 competitive teams"], [1, "awarded", "Newsletter plan"], [2, "awarded", "Director email verified"], [3, "awarded", "Chicago"], [4, "not_awarded", "Spring league overlaps June"], [5, "not_awarded", null]]) } },
    { key: "mapleridge", org: { organisation_name: "Maple Ridge FC Academy (Sample)", website: "https://mapleridge-fca.example", industry: "Youth football", category: "Soccer academy", country: "Canada", region: "British Columbia", city: "Vancouver" },
      research: { opportunity_summary: "Academy with three U15–U18 squads; toured abroad in 2024 (fictional).", relevance: "Repeat-tour potential.", why_now: "Previous tour was two seasons ago." },
      rationale: { primary_reason: "Past tour history.", opening_approach: "Ask how the 2024 trip went and what they would change." },
      findings: [{ statement: "Toured abroad in 2024.", basis: "confirmed", source: "Academy website (fictional)" }],
      contacts: [{ full_name: "Ravi Sandhu", job_title: "Technical Director", email: "ravi@mapleridge-fca.example", verification_status: "verified_externally", is_primary: true }],
      evidence: [{ title: "Academy history page (fictional)", url: "https://mapleridge-fca.example/history", reliability: "primary_source" }],
      priority: "high", score: { total: 7, breakdown: crit([[0, "awarded", null], [1, "awarded", "2024 tour"], [2, "awarded", null], [3, "awarded", "Vancouver"], [4, "unverified", "Summer calendar not published"], [5, "unverified", "Previous operator unknown"]]) } },
    { key: "harbour", org: { organisation_name: "Harbour City Athletic Association (Sample)", website: "https://harbourcity-aa.example", industry: "Multi-sport club", category: "Multi-sport club", country: "United States", region: "Massachusetts", city: "Boston" },
      research: { opportunity_summary: "Multi-sport association with a growing soccer section.", relevance: "New soccer leadership may be open to a development trip." },
      rationale: { opening_approach: "Introduce Example Tours through a short case study." },
      contacts: [{ full_name: "Morgan Lee", job_title: "Director of Soccer", email: "mlee@harbourcity-aa.example", verification_status: "unverified", is_primary: true }],
      score: { total: 6, breakdown: crit([[0, "awarded", null], [2, "awarded", null], [3, "awarded", "Boston"], [1, "not_awarded", null], [4, "unverified", null], [5, "not_awarded", null]]) } },
    { key: "prairie", org: { organisation_name: "Prairie Wind Soccer Alliance (Sample)", website: "https://prairiewind-sa.example", industry: "Youth football", category: "Youth soccer club", country: "United States", region: "Missouri", city: "Kansas City" },
      research: { opportunity_summary: "Large club alliance with an elite programme.", relevance: "Scale suggests multiple teams could travel." },
      rationale: { opening_approach: "Offer a multi-team tour outline." },
      contacts: [{ full_name: "Chris Navarro", job_title: "Executive Director", email: "cnavarro@prairiewind-sa.example", verification_status: "verified_externally", is_primary: true }],
      score: { total: 7, breakdown: crit([[0, "awarded", null], [1, "awarded", null], [2, "awarded", null], [4, "unverified", null], [3, "not_awarded", "Not a priority metro"], [5, "not_awarded", null]]) } },
    { key: "coastal", org: { organisation_name: "Coastal Bend United (Sample)", website: "https://coastalbend-utd.example", industry: "Youth football", category: "Youth soccer club", country: "United States", region: "Texas", city: "Corpus Christi" },
      research: { opportunity_summary: "Regional club with two competitive teams." },
      contacts: [{ full_name: "Alex Romero", job_title: "Head Coach", email: "coach@coastalbend-utd.example", verification_status: "role_based", is_primary: true }],
      score: { total: 5, breakdown: crit([[0, "awarded", null], [2, "awarded", "Role-based address"], [1, "not_awarded", null], [3, "not_awarded", null], [4, "unverified", null], [5, "not_awarded", null]]) } },
    { key: "granite", org: { organisation_name: "Granite State Futbol Club (Sample)", website: "https://granitestate-fc.example", industry: "Youth football", category: "Youth soccer club", country: "United States", region: "New Hampshire", city: "Manchester" },
      research: { opportunity_summary: "Club announced a new academy pathway (fictional)." },
      contacts: [{ full_name: "Jordan Pike", job_title: "Club Director", email: "jpike@granitestate-fc.example", verification_status: "unverified", is_primary: true }],
      score: { total: 6, breakdown: crit([[0, "awarded", null], [2, "awarded", null], [4, "awarded", null], [1, "not_awarded", null], [3, "not_awarded", null], [5, "not_awarded", null]]) } },
    { key: "bluewater", org: { organisation_name: "Bluewater Collegiate Soccer (Sample)", website: "https://bluewater-college.example", industry: "Collegiate athletics", category: "Collegiate programme", country: "Canada", region: "Ontario", city: "Toronto" },
      research: { opportunity_summary: "Collegiate programme with a pre-season tradition of overseas camps (fictional).", relevance: "Pre-season tour fit." },
      contacts: [{ full_name: "Sam Okafor", job_title: "Head Coach, Men's Soccer", email: "sokafor@bluewater-college.example", verification_status: "verified_externally", is_primary: true }],
      score: { total: 7, breakdown: crit([[0, "awarded", null], [1, "awarded", null], [2, "awarded", null], [3, "unverified", null], [4, "not_awarded", null], [5, "not_awarded", null]]) } },
    { key: "desert", org: { organisation_name: "Desert Sun Youth Football (Sample)", website: "https://desertsun-yf.example", industry: "Youth football", category: "Youth soccer club", country: "United States", region: "Arizona", city: "Phoenix" },
      research: { opportunity_summary: "Club fundraising for a 2027 overseas trip (fictional)." },
      contacts: [{ full_name: "Taylor Brooks", job_title: "Director of Coaching", email: "tbrooks@desertsun-yf.example", verification_status: "requires_verification", is_primary: true }],
      score: { total: 6, breakdown: crit([[0, "awarded", null], [1, "awarded", null], [4, "awarded", null], [2, "unverified", "Email not yet verified"], [3, "not_awarded", null], [5, "not_awarded", null]]) } },
  ];
  const draftSeeds: ProspectSeed[] = [
    { org: { organisation_name: "Riverbend SC (Sample)", website: "https://riverbend-sc.example", category: "Youth soccer club", country: "United States", region: "Ohio", city: "Columbus" }, contacts: [{ full_name: "Pat Quinn", job_title: "Club Director", email: "pquinn@riverbend-sc.example", verification_status: "unverified" }], score: { total: 6 }, researchStatus: "ready_for_review", internal: { internal_notes: "Internal: confirm the director before publishing.", qa_status: "in_review" } },
    { org: { organisation_name: "Northern Lights Soccer Club (Sample)", website: "https://northernlights-sc.example", category: "Youth soccer club", country: "Canada", region: "Alberta", city: "Calgary" }, score: { total: 5 }, researchStatus: "in_progress" },
    { org: { organisation_name: "Evergreen Premier Academy (Sample)", website: "https://evergreen-pa.example", category: "Soccer academy", country: "United States", region: "Washington", city: "Seattle" }, score: { total: 7 }, researchStatus: "draft" },
  ];
  const demoIds: Record<string, string> = {};
  await sql.begin(async (tx) => {
    for (const p of demoSeeds) {
      demoIds[p.key] = await insertProspect(tx as unknown as Tx, { ws: DEMO, campaign: demoCampaign!.id, batch: b1!.id, template: demoTpl, createdBy: meera },
        { ...p, internal: { internal_notes: `${sampleNote} Internal note: never visible to the client.`, qa_status: "passed" } });
    }
    for (const p of draftSeeds) {
      await insertProspect(tx as unknown as Tx, { ws: DEMO, campaign: demoCampaign!.id, batch: b2!.id, template: demoTpl, createdBy: tom }, p);
    }
  });
  await asUser(meera, (tx) => tx`select app.publish_batch(${b1!.id}::uuid)`);

  // Jordan reviews (fictional demonstration decisions).
  await asUser(reviewer, async (tx) => {
    await tx`select app.record_client_decision(${[demoIds.lakeshore, demoIds.mapleridge, demoIds.harbour, demoIds.prairie]}::uuid[], 'approved', null, null, null)`;
    await tx`select app.record_client_decision(${[demoIds.coastal]}::uuid[], 'rejected', 'already_in_discussion', 'We are already talking to this club directly.', null)`;
    await tx`select app.record_client_decision(${[demoIds.granite]}::uuid[], 'changes_requested', null, 'I believe the club director changed this season — please confirm who leads the academy pathway before we approve.', null)`;
  });

  // Outreach recorded by ProdDock (the emails themselves are fictional; nothing is sent by the platform).
  const tz = "America/New_York";
  const at = (ymd: string, hm: string) => {
    const [h, m] = hm.split(":").map(Number);
    const base = new Date(`${ymd}T00:00:00Z`);
    const off = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(base).find((p) => p.type === "timeZoneName")!.value;
    const mm = off.match(/([+-])(\d{2}):(\d{2})/)!;
    const offMin = (mm[1] === "-" ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3]));
    return new Date(base.getTime() + (h! * 60 + m! - offMin) * 60_000).toISOString();
  };
  await asUser(meera, async (tx) => {
    const send = async (key: string, kind: "initial" | "follow_up", when: string, subject: string, body: string, next: string | null, n?: number) => {
      const [ct] = await tx<{ id: string; full_name: string; email: string }[]>`select id, full_name, email from prospect_contacts where prospect_id = ${demoIds[key]!} and is_primary`;
      await tx`insert into outreach_events (prospect_id, workspace_id, campaign_id, contact_id, kind, follow_up_number, recipient_name, recipient_email,
                 sender_email, subject, body, occurred_at, recorded_by, next_follow_up_on)
               values (${demoIds[key]!}, ${DEMO}, ${demoCampaign!.id}, ${ct!.id}, ${kind}, ${n ?? null}, ${ct!.full_name}, ${ct!.email},
                 'partnerships@example-tours.example', ${subject}, ${body}, ${when}, ${meera}, ${next})`;
      await tx`update prospects set outreach_status = ${kind === "initial" ? "initial_sent" : "awaiting_response"}, next_follow_up_on = ${next}, last_activity_at = now() where id = ${demoIds[key]!}`;
      await tx`select app.log_event(${DEMO}::uuid, ${`outreach.${kind}`}, 'prospect', ${demoIds[key]!}::uuid, ${`ProdDock recorded ${kind === "initial" ? "an initial email" : `follow-up ${n}`} to ${key === "lakeshore" ? "Lakeshore Youth Soccer Club (Sample)" : key === "mapleridge" ? "Maple Ridge FC Academy (Sample)" : "Harbour City Athletic Association (Sample)"}.`}, null, null, true)`;
    };
    await send("lakeshore", "initial", at("2026-12-04", "09:40"), "Summer 2027 tour for your U16 and U17 teams [sample]",
      "Hi Dana,\n\nCongratulations on the U17 regional final. Your newsletter mentioned a development trip in summer 2027 — Example Tours organises football tours with matches against European academies, and I would be glad to share an outline.\n\nWould a 20-minute call next week be useful?\n\nBest regards,\nExample Tours partnerships (sample)", "2026-12-10");
    await send("mapleridge", "initial", at("2026-12-04", "10:05"), "Next international trip for Maple Ridge [sample]",
      "Hi Ravi,\n\nI understand the academy toured abroad in 2024. If another trip is on the horizon, Example Tours can put together a tailored itinerary.\n\nBest regards,\nExample Tours partnerships (sample)", "2026-12-08");
    await send("harbour", "initial", at("2026-12-04", "10:30"), "A development trip for Harbour City soccer [sample]",
      "Hi Morgan,\n\nAs the soccer section grows, a short development tour can be a strong motivator for players. Happy to share a case study.\n\nBest regards,\nExample Tours partnerships (sample)", "2026-12-08");
    await send("mapleridge", "follow_up", at("2026-12-07", "09:30"), "Re: Next international trip for Maple Ridge [sample]",
      "Hi Ravi,\n\nFollowing up on my note last week — happy to send a sample itinerary if useful.\n\nBest regards", "2026-12-14", 1);
    await tx`update prospects set outreach_status = 'ready' where id = ${demoIds.prairie!}`;
    // Fictional reply from Lakeshore
    const [ct] = await tx<{ id: string; full_name: string }[]>`select id, full_name from prospect_contacts where prospect_id = ${demoIds.lakeshore!} and is_primary`;
    await tx`insert into responses (prospect_id, workspace_id, contact_id, contact_name, received_at, subject, content, category, interpretation,
               recommended_action, follow_up_required, assigned_to, client_attention_required, recorded_by)
             values (${demoIds.lakeshore!}, ${DEMO}, ${ct!.id}, ${ct!.full_name}, ${at("2026-12-05", "14:12")},
               'Re: Summer 2027 tour for your U16 and U17 teams [sample]',
               'Thanks for reaching out — the board is discussing the 2027 trip in January. Could you send an outline with rough costs? A call the week of 14 December could work.',
               'positive_interest', 'Genuine interest; budget discussion in January. A call is plausible before then.',
               'Send a tour outline and propose a call for the week of 14 December.', true, ${meera}, true, ${meera})`;
    await tx`update prospects set outreach_status = 'response_received', outcome = 'meeting_proposed', follow_up_review_required = true where id = ${demoIds.lakeshore!}`;
    await tx`select app.log_event(${DEMO}::uuid, 'response.recorded', 'prospect', ${demoIds.lakeshore!}::uuid, 'An interested response was recorded from Lakeshore Youth Soccer Club (Sample).', null, null, true)`;
    await tx`select app.notify(${DEMO}::uuid, 'clients', 'interested_prospect', 'Interested response recorded: Lakeshore Youth Soccer Club (Sample)', 'Genuine interest; budget discussion in January.', ${`/c/example-tours/conversations/${demoIds.lakeshore}`}, null, false)`;
    const [opp] = await tx<{ id: string }[]>`
      insert into opportunities (prospect_id, workspace_id, contact_id, contact_name, description, relevant_service, qualification_notes, stage, next_action, owner_id, client_involvement_required, created_by)
      values (${demoIds.lakeshore!}, ${DEMO}, ${ct!.id}, ${ct!.full_name}, 'Summer 2027 international development trip for U16 and U17 teams (sample).',
        'International football tour', 'Board discussion in January; no budget confirmed yet.', 'identified', 'Send outline; propose call.', ${meera}, true, ${meera}) returning id`;
    await tx`insert into meetings (workspace_id, prospect_id, opportunity_id, title, contact_name, starts_at, timezone, location, status, participants, objective, prep_notes, created_by)
             values (${DEMO}, ${demoIds.lakeshore!}, ${opp!.id}, 'Discovery call — Lakeshore Youth Soccer Club (sample)', ${ct!.full_name}, ${at("2026-12-15", "11:00")},
               'America/New_York', 'Video call (link to be supplied manually)', 'proposed', 'Dana Whitfield; Jordan (Example Tours); ProdDock',
               'Understand the 2027 trip requirements, group size and budget timing.',
               'Club reached the U17 regional final. Board meets in January. Prepare a two-destination outline.', ${meera})`;
    await tx`select app.log_event(${DEMO}::uuid, 'meeting.proposed', 'prospect', ${demoIds.lakeshore!}::uuid, 'A discovery call was proposed with Lakeshore Youth Soccer Club (Sample).', null, null, true)`;
  });

  // Back-date the sample timeline so period filters show realistic activity.
  const ts = (d: string) => at(d, "17:05");
  await sql`update batches set published_at = ${ts("2026-12-03")} where id = ${b1!.id}`;
  await sql`update prospects set first_published_at = ${ts("2026-12-03")}, last_published_at = ${ts("2026-12-03")}, created_at = ${at("2026-12-03", "11:00")} where batch_id = ${b1!.id}`;
  await sql`update prospect_versions set published_at = ${ts("2026-12-03")} where batch_id = ${b1!.id}`;
  await sql`update approval_decisions set decided_at = ${ts("2026-12-03")} where prospect_id = any(${Object.values(demoIds)}::uuid[]) and decision = 'submitted'`;
  await sql`update approval_decisions set decided_at = ${at("2026-12-04", "08:20")} where prospect_id = any(${Object.values(demoIds)}::uuid[]) and decision <> 'submitted'`;
  await sql`update audit_events set created_at = ${ts("2026-12-03")} where workspace_id = ${DEMO} and action = 'batch.published'`;
  await sql`update audit_events set created_at = ${at("2026-12-04", "08:20")} where workspace_id = ${DEMO} and action like 'approval.%'`;
  await sql`update audit_events set created_at = ${at("2026-12-04", "10:40")} where workspace_id = ${DEMO} and action = 'outreach.initial'`;
  await sql`update audit_events set created_at = ${at("2026-12-05", "15:00")} where workspace_id = ${DEMO} and action in ('response.recorded', 'meeting.proposed')`;
  await sql`update audit_events set created_at = ${at("2026-12-07", "09:45")} where workspace_id = ${DEMO} and action = 'outreach.follow_up'`;
  await sql`update responses set recorded_at = ${at("2026-12-05", "15:00")} where workspace_id = ${DEMO}`;

  // A published daily report for 4 December (metrics snapshot captured through the real function).
  await asUser(meera, async (tx) => {
    const start = at("2026-12-04", "00:00");
    const end = at("2026-12-05", "00:00");
    const [r] = await tx<{ id: string }[]>`
      insert into reports (workspace_id, campaign_id, kind, title, period_start, period_end, sections, is_sample, created_by)
      values (${DEMO}, ${demoCampaign!.id}, 'daily', 'Daily update — 4 December 2026', ${start}, ${end}, ${tx.json({
        worked_on: "Recorded Jordan's decisions on batch 01 and sent initial emails to the three approved clubs with verified contacts. [Sample report]",
        observations: "Two clubs publish summer plans late in the season; we will re-check Desert Sun in January.",
        outreach: "Three initial emails recorded (Lakeshore, Maple Ridge, Harbour City). Prairie Wind is approved and queued for tomorrow.",
        responses: "No responses yet.",
        blockers: "Granite State: waiting to confirm the current club director before resubmitting.",
        decisions_needed: "Two prospects in batch 01 are still awaiting your decision.",
        next_plan: "Send Prairie Wind, research batch 02 (Ohio, Alberta, Washington).",
      })}, true, ${meera}) returning id`;
    const [m] = await tx<{ metrics: unknown }[]>`select app.campaign_metrics(${DEMO}::uuid, ${demoCampaign!.id}::uuid, ${start}::timestamptz, ${end}::timestamptz, '{}'::jsonb) as metrics`;
    await tx`insert into report_revisions (report_id, workspace_id, campaign_id, kind, title, revision, period_start, period_end, cutoff_at, sections, metrics, published_by)
             select id, workspace_id, campaign_id, kind, title, 1, period_start, period_end, ${end}, sections, ${tx.json(m!.metrics as never)}, ${meera} from reports where id = ${r!.id}`;
    await tx`update reports set status = 'published', current_revision = 1, has_unpublished_changes = false where id = ${r!.id}`;
    await tx`select app.log_event(${DEMO}::uuid, 'report.published', 'report', ${r!.id}::uuid, 'ProdDock published the daily progress report: Daily update — 4 December 2026.', null, null, true)`;
    await tx`select app.notify(${DEMO}::uuid, 'clients', 'report_published', 'New progress report: Daily update — 4 December 2026', null, ${`/c/example-tours/reports/${r!.id}`}, ${`report:${r!.id}`}, false)`;
  });
  await sql`update report_revisions set published_at = ${at("2026-12-04", "18:00")} where workspace_id = ${DEMO}`;
  await sql`update audit_events set created_at = ${at("2026-12-04", "18:00")} where workspace_id = ${DEMO} and action = 'report.published'`;

  console.log("Seeded the sample workspace: Example Tours (fictional).");
  console.log("Seed accounts (development only) are listed in scripts/seed-accounts.ts.");
  await sql.end();
}

main().catch(async (e) => {
  console.error(e);
  await sql.end();
  process.exit(1);
});
