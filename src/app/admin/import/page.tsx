import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { sp } from "@/server/queries";
import { formatDateTime, ymdInTz, requestTime } from "@/lib/format";
import { PageHeader, EmptyState, LinkButton, Section, Pill } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import type { TemplateInfo } from "@/lib/research/format";
import { ImportCentre, type CampaignChoice, type DraftBatch } from "./import-centre";

export const metadata: Metadata = { title: "Import research" };

interface RunRow {
  id: string; created_at: Date; filename: string | null; source_kind: string; total_rows: number; imported_rows: number; skipped_rows: number;
  issues: { skipped?: { name: string; reason: string }[]; warnings?: { name: string; messages: string[] }[] };
  author: string | null; campaign_name: string; workspace_name: string; batch_id: string | null; batch_title: string | null;
}

export default async function ImportResearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const user = await requireStaff();
  const scope = await getAdminScope(user);
  const data = await asUser(user.id, async (tx) => {
    const campaigns = await tx<{ id: string; name: string; workspace_id: string; workspace_name: string; status: string; services: string | null; timezone: string; template_id: string | null }[]>`
      select c.id, c.name, c.workspace_id, w.name as workspace_name, c.status, c.settings->>'services' as services, w.timezone, c.scorecard_template_id as template_id
      from campaigns c join workspaces w on w.id = c.workspace_id
      where c.archived_at is null and c.status in ('draft', 'active', 'paused') and w.status = 'active'
        and app.is_workspace_staff(c.workspace_id)
        and (${scope.workspaceId}::uuid is null or c.workspace_id = ${scope.workspaceId})
      order by (c.status = 'active') desc, w.name, c.name`;
    const ids = campaigns.map((c) => c.template_id).filter((x): x is string => !!x);
    const templates = ids.length ? await tx<{ id: string; max_score: number; threshold: number }[]>`select id, max_score, threshold from scorecard_templates where id = any(${ids}::uuid[])` : [];
    const criteria = ids.length ? await tx<{ id: string; template_id: string; label: string; points: number }[]>`select id, template_id, label, points from scorecard_criteria where template_id = any(${ids}::uuid[]) order by sort` : [];
    const batches = await tx<DraftBatch[]>`
      select id, title, campaign_id, research_date::text as research_date from batches
      where status in ('draft', 'ready') and archived_at is null and (${scope.workspaceId}::uuid is null or workspace_id = ${scope.workspaceId})
      order by research_date desc, created_at desc limit 100`;
    const runs = await tx<RunRow[]>`
      select r.id, r.created_at, r.filename, r.source_kind, r.total_rows, r.imported_rows, r.skipped_rows, r.issues,
             p.full_name as author, c.name as campaign_name, w.name as workspace_name, r.batch_id, b.title as batch_title
      from import_runs r join campaigns c on c.id = r.campaign_id join workspaces w on w.id = r.workspace_id
      left join profiles p on p.id = r.created_by left join batches b on b.id = r.batch_id
      where (${scope.workspaceId}::uuid is null or r.workspace_id = ${scope.workspaceId})
      order by r.created_at desc limit 20`;
    return { campaigns, templates, criteria, batches, runs };
  });

  const now = new Date(requestTime());
  const choices: CampaignChoice[] = data.campaigns.map((c) => {
    const t = data.templates.find((x) => x.id === c.template_id);
    const template: TemplateInfo | null = t
      ? { id: t.id, max_score: Number(t.max_score), threshold: Number(t.threshold), criteria: data.criteria.filter((k) => k.template_id === t.id).map((k) => ({ id: k.id, label: k.label, points: Number(k.points) })) }
      : null;
    return { id: c.id, name: c.name, workspaceId: c.workspace_id, workspaceName: c.workspace_name, status: c.status, services: c.services, today: ymdInTz(now, c.timezone), template };
  });
  const requested = sp(q.campaign);

  return (
    <>
      <PageHeader title="Import research" crumbs={[{ label: "Today", href: "/admin" }, { label: "Import research" }]}
        description="Bring in research you have already done: paste Claude's JSON, or upload a file. Everything lands as unpublished drafts in today's batch."
        actions={<LinkButton href="/admin/prospects/new">Quick add one prospect</LinkButton>} />
      <PageHelp
        purpose="turn finished research into draft prospects in one step."
        todo={<>Choose the campaign, paste the external research project&apos;s 2.0 JSON (or upload a JSON, spreadsheet, PDF, Word or text file), check the summary and the rows needing attention, fix anything flagged, and import. Records that fail the campaign&apos;s acceptance check are kept privately for correction; rejected candidates and the QC report are stored privately. Then open the batch to review and publish.</>}
        client="Nothing yet. Imported prospects are drafts; the client sees them only after you publish the batch."
        visibility="draft"
      >
        <dt className="text-mute">Terms</dt>
        <dd><span className="font-medium">Opportunity</span>: the specific project or need (e.g. &quot;Club Elixir racket courts&quot;). <span className="font-medium">Fit score</span>: points against the campaign scorecard, e.g. 7/9. <span className="font-medium">Research confidence</span>: how sure the facts are (high = from the organisation itself). <span className="font-medium">Qualification threshold</span>: the minimum score for priority research.</dd>
      </PageHelp>

      {choices.length === 0 ? (
        <EmptyState title="Create a campaign first." action={<LinkButton href="/admin/campaigns/new" variant="primary">Set up a campaign</LinkButton>} />
      ) : (
        <ImportCentre campaigns={choices} batches={data.batches} initialCampaignId={requested && choices.some((c) => c.id === requested) ? requested : null} />
      )}

      <Section title="Import history" description="Every import, with what was added and skipped. Private to ProdDock." className="mt-8">
        {data.runs.length === 0 ? <p className="text-[13px] text-mute">No imports yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-[12px] text-mute"><tr>
                <th className="py-2 pr-3">When</th><th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Campaign</th><th className="py-2 pr-3">By</th>
                <th className="py-2 pr-3">Imported</th><th className="py-2 pr-3">Skipped</th><th className="py-2">Batch</th>
              </tr></thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                    <td className="py-2 pr-3">{r.filename ?? (r.source_kind === "json" ? "Pasted JSON" : r.source_kind)}</td>
                    <td className="py-2 pr-3">{scope.workspaceId ? r.campaign_name : `${r.workspace_name} · ${r.campaign_name}`}</td>
                    <td className="py-2 pr-3">{r.author ?? "Former user"}</td>
                    <td className="py-2 pr-3"><Pill tone="positive">{r.imported_rows}</Pill></td>
                    <td className="py-2 pr-3">
                      {r.skipped_rows > 0 ? (
                        <details><summary className="cursor-pointer"><Pill tone="caution">{r.skipped_rows}</Pill></summary>
                          <ul className="mt-1 list-disc pl-4 text-[12px] text-mute">{(r.issues.skipped ?? []).map((s, i) => <li key={i}>{s.name}: {s.reason}</li>)}</ul>
                        </details>
                      ) : <span className="text-mute">0</span>}
                      {(r.issues.warnings?.length ?? 0) > 0 && <p className="text-[12px] text-mute">{r.issues.warnings!.length} with warnings</p>}
                    </td>
                    <td className="py-2">{r.batch_id ? <Link className="underline" href={`/admin/batches/${r.batch_id}`}>{r.batch_title}</Link> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
