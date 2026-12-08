import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp, qs } from "@/server/queries";
import { PageHeader, Section, EmptyState, Pill, TabLinks, Notice, buttonClass } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import { formatDate } from "@/lib/format";
import {
  READINESS_LABEL, READINESS_TONE, FLAG_LABEL, REJECTION_CATEGORIES, REJECTION_LABEL, PERMANENT_REJECTIONS,
  type Readiness, type ReadinessState, type RejectionCategory,
} from "@/lib/research/verification";
import { BulkVerificationImport } from "./bulk-import";

export const metadata = { title: "Qualification review" };

const NEEDS_STATES: ReadinessState[] = [
  "research_incomplete", "qualification_failed", "contact_unavailable", "verification_incomplete", "verification_failed",
  "reverification_required", "eligibility_review_required", "duplicate_or_excluded", "outreach_blocked",
];

export default async function QualificationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const f = { workspace: sp(q.workspace), campaign: sp(q.campaign), tab: sp(q.tab) ?? "needs", state: sp(q.state), category: sp(q.category) };
  const scope = await getAdminScope(user, f.workspace);
  const ws = scope.workspaceId;
  const campaign = f.campaign && /^[0-9a-f-]{36}$/i.test(f.campaign) ? f.campaign : null;
  const category = f.category && (REJECTION_CATEGORIES as readonly string[]).includes(f.category) ? f.category : null;

  const data = await asUser(user.id, async (tx) => {
    const campaigns = await loadCampaignOptions(tx, ws);
    // Unpublished prospects and prospects still in outreach; readiness is derived on the server.
    const rows = await tx<{ id: string; organisation_name: string; campaign_name: string; workspace_name: string; research_model: string;
      published: boolean; batch_title: string | null; outreach_status: string; readiness: Readiness }[]>`
      select p.id, p.organisation_name, c.name as campaign_name, w.name as workspace_name, p.research_model,
        p.current_version_id is not null as published, b.title as batch_title, p.outreach_status, app.prospect_readiness(p.id) as readiness
      from prospects p join campaigns c on c.id = p.campaign_id join workspaces w on w.id = p.workspace_id left join batches b on b.id = p.batch_id
      where p.archived_at is null and c.archived_at is null
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${campaign}::uuid is null or p.campaign_id = ${campaign})
        and p.outcome not in ('meeting_booked', 'meeting_completed', 'closed_won', 'closed_lost', 'not_interested', 'do_not_contact')
      order by p.updated_at desc limit 500`;
    const candidates = f.tab === "candidates" ? await tx<{ id: string; organisation_name: string; website: string | null; category: RejectionCategory; explanation: string | null;
      research_date: string | null; revisit_on: string | null; future_research_appropriate: boolean | null; campaign_name: string; score: number | null; score_max: number | null;
      verification_outcome: string | null; eligibility_outcome: string | null }[]>`
      select r.id, r.organisation_name, r.website, r.category, r.explanation, r.research_date, r.revisit_on, r.future_research_appropriate,
        c.name as campaign_name, r.score, r.score_max, r.verification_outcome, r.eligibility_outcome
      from research_candidates r join campaigns c on c.id = r.campaign_id
      where (${ws}::uuid is null or r.workspace_id = ${ws}) and (${campaign}::uuid is null or r.campaign_id = ${campaign})
        and (${category}::text is null or r.category = ${category})
      order by r.created_at desc limit 500` : [];
    const [cc] = await tx<{ n: number }[]>`
      select count(*)::int as n from research_candidates
      where (${ws}::uuid is null or workspace_id = ${ws}) and (${campaign}::uuid is null or campaign_id = ${campaign})`;
    return { campaigns, rows, candidates, candidateCount: cc?.n ?? 0 };
  });

  const enforcedRows = data.rows.filter((r) => r.readiness);
  const needs = enforcedRows.filter((r) => NEEDS_STATES.includes(r.readiness.state) && (!r.published || r.readiness.enforced));
  const shownNeeds = f.state ? needs.filter((r) => r.readiness.state === f.state) : needs;
  const legacy = enforcedRows.filter((r) => r.research_model === "legacy" || r.readiness.flags.includes("legacy_record"));
  const byState = NEEDS_STATES.map((s) => [s, needs.filter((r) => r.readiness.state === s).length] as const).filter(([, n]) => n > 0);
  const base = { workspace: f.workspace, campaign: f.campaign };
  const tabs = [
    { key: "needs", label: "Needs information", count: needs.length },
    { key: "legacy", label: "Legacy records", count: legacy.length },
    { key: "candidates", label: "Rejected candidates", count: data.candidateCount },
    { key: "bulk", label: "Bulk verification update" },
  ].map((t) => ({ ...t, href: `/admin/qualification${qs(base, { tab: t.key })}` }));
  const campaignOptions = data.campaigns.map((c) => ({ id: c.id, label: scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}` }));

  return (
    <>
      <PageHeader title="Qualification review" description="Prospects that cannot yet be published or contacted, older records, and the private log of researched candidates that were not accepted." />
      <PageHelp
        purpose="see what is stopping prospects from reaching the client or outreach, and fill the gaps from stored evidence."
        todo="Open a prospect and use its Qualification tab to record an external verification result or an eligibility assessment, or import a CSV of updates here. Nothing is verified by the CRM itself."
        client="Nothing on this page. Rejected candidates and QC data are never shown to the client."
        visibility="private"
      />
      <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
        <input type="hidden" name="tab" value={f.tab} />
        {f.workspace && <input type="hidden" name="workspace" value={f.workspace} />}
        <div><label className="label" htmlFor="qr-campaign">Campaign</label>
          <select id="qr-campaign" name="campaign" defaultValue={campaign ?? ""} className="field min-w-[240px]">
            <option value="">All campaigns</option>
            {campaignOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></div>
        {f.tab === "candidates" && (
          <div><label className="label" htmlFor="qr-cat">Reason</label>
            <select id="qr-cat" name="category" defaultValue={category ?? ""} className="field">
              <option value="">All reasons</option>
              {REJECTION_CATEGORIES.map((c) => <option key={c} value={c}>{REJECTION_LABEL[c]}</option>)}
            </select></div>
        )}
        <button className={buttonClass("secondary", "sm")} type="submit">Filter</button>
      </form>
      <TabLinks tabs={tabs} current={f.tab} />

      {f.tab === "needs" && (
        <Section bodyClassName="p-0">
          {byState.length > 0 && (
            <div className="flex flex-wrap gap-2 border-b border-line px-4 py-2.5 text-[12.5px]">
              <Link className={!f.state ? "font-medium underline" : "text-mute hover:underline"} href={`/admin/qualification${qs(base, { tab: "needs" })}`}>All ({needs.length})</Link>
              {byState.map(([s, n]) => (
                <Link key={s} className={f.state === s ? "font-medium underline" : "text-mute hover:underline"} href={`/admin/qualification${qs(base, { tab: "needs", state: s })}`}>{READINESS_LABEL[s]} ({n})</Link>
              ))}
            </div>
          )}
          {shownNeeds.length === 0 ? <div className="px-4"><EmptyState title="Nothing needs information. Every active prospect in this view passes its campaign's checks, or its campaign has not adopted the policy." /></div> : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Prospect</th><th>Campaign</th><th>Readiness</th><th>What is missing</th></tr></thead>
                <tbody>
                  {shownNeeds.map((r) => (
                    <tr key={r.id}>
                      <td><Link className="font-medium hover:underline" href={`/admin/prospects/${r.id}?tab=qualification`}>{r.organisation_name}</Link>
                        <span className="block text-[12px] text-mute">{r.published ? "Published" : r.batch_title ? `Draft in ${r.batch_title}` : "Private draft (not in a batch)"}</span></td>
                      <td className="text-[12.5px]">{scope.workspaceId ? r.campaign_name : `${r.workspace_name} · ${r.campaign_name}`}</td>
                      <td><Pill tone={READINESS_TONE[r.readiness.state] === "info" ? "muted" : READINESS_TONE[r.readiness.state]}>{READINESS_LABEL[r.readiness.state]}</Pill>
                        {!r.readiness.enforced && <span className="ml-1 text-[11.5px] text-faint">info only</span>}</td>
                      <td className="max-w-[360px] text-[12.5px]">{r.readiness.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {f.tab === "legacy" && (
        <div className="space-y-4">
          <Notice tone="info" title="Older research records">
            Records created before external verification and eligibility records were kept are labelled &quot;Legacy research record&quot;. Their earlier
            verification label is kept for reference but does not count as a documented verification. Published versions and client approvals are unchanged.
            To bring a record up to date, record a verification result and an eligibility assessment for its primary address (or import them in bulk); for
            a published prospect this is a correction the client sees with the next publication.
          </Notice>
          <Section bodyClassName="p-0">
            {legacy.length === 0 ? <div className="px-4"><EmptyState title="No legacy records in this view." /></div> : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>Prospect</th><th>Campaign</th><th>Flags</th><th>Readiness</th></tr></thead>
                  <tbody>
                    {legacy.map((r) => (
                      <tr key={r.id}>
                        <td><Link className="font-medium hover:underline" href={`/admin/prospects/${r.id}?tab=qualification`}>{r.organisation_name}</Link>
                          <span className="block text-[12px] text-mute">{r.published ? "Published" : "Not published"}</span></td>
                        <td className="text-[12.5px]">{r.campaign_name}</td>
                        <td className="text-[12.5px]">{r.readiness.flags.map((x) => FLAG_LABEL[x]).join(" · ") || "—"}</td>
                        <td><Pill tone={READINESS_TONE[r.readiness.state] === "info" ? "muted" : READINESS_TONE[r.readiness.state]}>{READINESS_LABEL[r.readiness.state]}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {f.tab === "candidates" && (
        <Section bodyClassName="p-0" description="Organisations researched and not accepted. Used to avoid re-researching the same company; never shown to the client.">
          {data.candidates.length === 0 ? <div className="px-4"><EmptyState title="No rejected candidates recorded. They are added from the excluded_candidates list of a 2.0 research import." /></div> : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Organisation</th><th>Reason</th><th>Outcomes</th><th>Revisit</th></tr></thead>
                <tbody>
                  {data.candidates.map((c) => (
                    <tr key={c.id}>
                      <td className="min-w-[180px]"><span className="font-medium">{c.organisation_name}</span>
                        <span className="block text-[12px] text-mute">{[c.website, c.campaign_name, c.research_date ? formatDate(c.research_date) : null].filter(Boolean).join(" · ")}</span></td>
                      <td className="max-w-[360px] text-[12.5px]"><Pill tone={PERMANENT_REJECTIONS.includes(c.category) ? "negative" : "muted"}>{REJECTION_LABEL[c.category]}</Pill>
                        {c.explanation && <span className="mt-0.5 block">{c.explanation}</span>}</td>
                      <td className="text-[12px] text-mute">{[c.score != null ? `Score ${c.score}${c.score_max != null ? `/${c.score_max}` : ""}` : null, c.verification_outcome, c.eligibility_outcome].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="text-[12px]">{PERMANENT_REJECTIONS.includes(c.category) ? <span className="text-negative">Do not research again</span>
                        : c.revisit_on ? `From ${formatDate(c.revisit_on)}` : c.future_research_appropriate === false ? "Not appropriate" : c.future_research_appropriate ? "Could be revisited" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {f.tab === "bulk" && (
        <Section title="Bulk verification and eligibility update" description="For contacts already in the CRM. Each row applies only to contacts with exactly that email address in the chosen campaign.">
          <BulkVerificationImport campaigns={campaignOptions} defaultCampaign={campaign} />
        </Section>
      )}
    </>
  );
}
