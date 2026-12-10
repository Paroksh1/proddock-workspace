import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { toCsv } from "@/lib/csv";
import { rateLimit } from "@/lib/rate-limit";
import { labelOf, APPROVAL_STATUS, OUTREACH_STATUS, OUTCOME, RESPONSE_CATEGORY, DECISION, REJECTION_REASONS, OUTREACH_KIND } from "@/lib/labels";
import type { Snapshot } from "@/lib/snapshot";
import { suppressionExport } from "@/server/compliance";

/**
 * CSV exports. Staff exports read operational tables (RLS: workspace staff). Client exports are
 * only available when the workspace allows them, and are built exclusively from client-safe views
 * and published snapshots, so internal notes, QA and researcher fields can never be included.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!rateLimit(`export:${user.id}`, 20, 60_000).allowed) return NextResponse.json({ error: "Too many exports. Try again in a minute." }, { status: 429 });
  const { kind } = await params;
  const wsId = req.nextUrl.searchParams.get("workspace") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(wsId)) return NextResponse.json({ error: "Choose a workspace" }, { status: 400 });
  let ws;
  try { ws = await getWorkspaceById(user, wsId); } catch { return NextResponse.json({ error: "Not found" }, { status: 404 }); }
  if (!ws.isStaff && !ws.clientExportsEnabled) return NextResponse.json({ error: "Exports are not enabled for this workspace." }, { status: 403 });
  const staff = ws.isStaff;

  const result = await asUser(user.id, async (tx) => {
    let headers: string[] = [];
    let rows: unknown[][] = [];
    if (kind === "prospects") {
      if (staff) {
        const data = await tx<Record<string, unknown>[]>`
          select p.organisation_name, p.project_name, p.website, p.category, p.city, p.region, p.country, c.name as campaign, b.title as batch,
            p.priority, p.confidence, p.score_total, p.score_max, p.research_status, p.approval_status, p.outreach_status, p.outcome, p.do_not_contact,
            (select pc.full_name from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact_name,
            (select pc.job_title from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact_title,
            (select pc.email from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact_email,
            (select v.status from prospect_contacts pc join email_verifications v on v.prospect_id = p.id and v.email_normalized = pc.email_normalized
               where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort, v.verified_at desc nulls last limit 1) as external_verification,
            (select v.provider || ' ' || to_char(v.verified_at at time zone 'UTC', 'YYYY-MM-DD') from prospect_contacts pc join email_verifications v on v.prospect_id = p.id and v.email_normalized = pc.email_normalized
               where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort, v.verified_at desc nulls last limit 1) as verified_by_on,
            (select a.status from prospect_contacts pc join eligibility_assessments a on a.prospect_id = p.id and a.email_normalized = pc.email_normalized
               where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort, a.assessed_on desc nulls last, a.recorded_at desc limit 1) as eligibility_assessment,
            app.prospect_readiness(p.id)->>'state' as readiness,
            p.research_model,
            p.next_follow_up_on, p.first_published_at, p.updated_at
          from prospects p join campaigns c on c.id = p.campaign_id left join batches b on b.id = p.batch_id
          where p.workspace_id = ${wsId} and p.archived_at is null order by p.organisation_name`;
        headers = Object.keys(data[0] ?? { organisation_name: 1 });
        rows = data.map((r) => headers.map((h) => r[h]));
      } else {
        const data = await tx<{ snapshot: Snapshot; approval_status: string; outreach_status: string; outcome: string; current_version_number: number; first_published_at: string }[]>`
          select snapshot, approval_status, outreach_status, outcome, current_version_number, first_published_at from client_prospects where workspace_id = ${wsId} order by organisation_name`;
        headers = ["Organisation", "Project", "Website", "Category", "City", "Country", "Priority", "Score", "Primary contact", "Contact title", "Contact email", "External verification", "Eligibility assessment", "Approval", "Outreach", "Outcome", "Version", "Published"];
        rows = data.map((d) => {
          const s = d.snapshot;
          const c = s.contacts.find((x) => x.is_primary) ?? s.contacts[0];
          return [s.organisation.name, s.organisation.project_name, s.organisation.website, s.organisation.category, s.organisation.city, s.organisation.country, s.priority,
            s.score?.total != null ? `${s.score.total}/${s.score.max ?? ""}` : "", c?.full_name, c?.job_title, c?.email,
            c?.email ? (c.verification ? [c.verification.status, c.verification.provider, c.verification.verified_at?.slice(0, 10)].filter(Boolean).join(" · ") : "Not documented") : "",
            c?.email ? (c.eligibility ? [c.eligibility.status, c.eligibility.framework, c.eligibility.assessed_on].filter(Boolean).join(" · ") : "Not recorded") : "",
            labelOf(APPROVAL_STATUS, d.approval_status), labelOf(OUTREACH_STATUS, d.outreach_status), labelOf(OUTCOME, d.outcome), d.current_version_number, d.first_published_at];
        });
      }
    } else if (kind === "outreach") {
      const data = staff
        ? await tx<Record<string, unknown>[]>`select p.organisation_name, e.kind, e.follow_up_number, e.recipient_name, e.recipient_email, e.sender_email, e.subject, e.occurred_at, e.recorded_at, e.is_exception, e.exception_reason
            from outreach_events e join prospects p on p.id = e.prospect_id where e.workspace_id = ${wsId} and e.kind <> 'note' order by e.occurred_at`
        : await tx<Record<string, unknown>[]>`select cp.organisation_name, e.kind, e.follow_up_number, e.recipient_name, e.recipient_email, e.sender_email, e.subject, e.occurred_at, e.recorded_at, e.is_exception, e.exception_reason
            from client_outreach_events e join client_prospects cp on cp.id = e.prospect_id where e.workspace_id = ${wsId} order by e.occurred_at`;
      headers = ["Organisation", "Activity", "Follow-up #", "Recipient", "Recipient email", "Sent from", "Subject", "Happened at (UTC)", "Recorded at (UTC)", "Exception", "Exception reason"];
      rows = data.map((r) => [r.organisation_name, labelOf(OUTREACH_KIND, r.kind as string), r.follow_up_number, r.recipient_name, r.recipient_email, r.sender_email, r.subject, r.occurred_at, r.recorded_at, r.is_exception ? "yes" : "", r.exception_reason]);
    } else if (kind === "responses") {
      const data = staff
        ? await tx<Record<string, unknown>[]>`select p.organisation_name, r.contact_name, r.received_at, r.category, r.subject, r.content, r.interpretation, r.recommended_action
            from responses r join prospects p on p.id = r.prospect_id where r.workspace_id = ${wsId} order by r.received_at`
        : await tx<Record<string, unknown>[]>`select cp.organisation_name, r.contact_name, r.received_at, r.category, r.subject, r.content, r.interpretation, r.recommended_action
            from responses r join client_prospects cp on cp.id = r.prospect_id where r.workspace_id = ${wsId} order by r.received_at`;
      headers = ["Organisation", "From", "Received (UTC)", "Category", "Subject", "Content", "ProdDock interpretation", "Recommended action"];
      rows = data.map((r) => [r.organisation_name, r.contact_name, r.received_at, labelOf(RESPONSE_CATEGORY, r.category as string), r.subject, r.content, r.interpretation, r.recommended_action]);
    } else if (kind === "decisions") {
      const data = await tx<Record<string, unknown>[]>`
        select coalesce(cp.organisation_name, p.organisation_name) as organisation_name, d.decision, d.reason_code, d.comment, d.revisit_on, d.decided_at, pr.full_name as decided_by, v.version_number
        from approval_decisions d left join client_prospects cp on cp.id = d.prospect_id
        left join prospects p on p.id = d.prospect_id and ${staff}
        left join profiles pr on pr.id = d.decided_by left join prospect_versions v on v.id = d.version_id
        where d.workspace_id = ${wsId} and (${staff} or cp.id is not null) order by d.decided_at`;
      headers = ["Organisation", "Decision", "Reason", "Comment", "Revisit on", "Decided at (UTC)", "Decided by", "Version"];
      rows = data.map((r) => [r.organisation_name, labelOf(DECISION, r.decision as string), r.reason_code ? labelOf(REJECTION_REASONS, r.reason_code as string) : "", r.comment, r.revisit_on, r.decided_at, r.decided_by, r.version_number]);
    } else if (kind === "suppressions") {
      // Staff only: the client's suppression list (opt-outs, hard bounces, complaints), handed to the client on request.
      if (!staff) return null;
      ({ headers, rows } = await suppressionExport(tx, wsId));
    } else return null;
    await tx`select app.log_event(${wsId}::uuid, 'export.csv', 'workspace', ${wsId}::uuid, ${`${user.fullName} exported ${kind} (${rows.length} rows).`}, null, null, false)`;
    return { headers, rows };
  });
  if (!result) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(toCsv(result.headers, result.rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${ws.slug}-${kind}-${date}.csv"`, "Cache-Control": "no-store" },
  });
}
