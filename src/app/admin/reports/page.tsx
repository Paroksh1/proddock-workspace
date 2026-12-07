import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp } from "@/server/queries";
import { PageHeader, Section, EmptyState, Pill, SampleBadge, LinkButton } from "@/components/ui";
import { formatDateTime, ymdInTz } from "@/lib/format";
import { NewReportForm } from "./new-report-form";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId;
  const campRaw = sp(q.campaign);
  const camp = campRaw && /^[0-9a-f-]{36}$/i.test(campRaw) ? campRaw : null;
  const data = await asUser(user.id, async (tx) => ({
    reports: await tx<{ id: string; title: string; kind: string; status: string; current_revision: number; has_unpublished_changes: boolean; campaign_name: string; workspace_name: string; timezone: string; updated_at: string; published_at: string | null; is_sample: boolean }[]>`
      select r.id, r.title, r.kind, r.status, r.current_revision, r.has_unpublished_changes, c.name as campaign_name, w.name as workspace_name, w.timezone, r.updated_at, r.is_sample,
        (select max(published_at) from report_revisions x where x.report_id = r.id) as published_at
      from reports r join campaigns c on c.id = r.campaign_id join workspaces w on w.id = r.workspace_id
      where r.archived_at is null and (${ws}::uuid is null or r.workspace_id = ${ws}) and (${camp}::uuid is null or r.campaign_id = ${camp})
      order by r.period_end desc, r.created_at desc limit 200`,
    campaigns: (await loadCampaignOptions(tx, ws)).filter((c) => c.status === "active" || c.status === "paused"),
  }));
  const tz = data.campaigns[0]?.timezone ?? "UTC";
  return (
    <>
      <PageHeader title="Reports" description="Daily and weekly progress reports. Metrics are captured at publication; revisions keep every earlier version." actions={<><LinkButton href="/admin/reports/today" variant="primary">Today&apos;s update</LinkButton><LinkButton href="/admin/analytics">Analytics</LinkButton></>} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Section bodyClassName="p-0">
          {data.reports.length === 0 ? <div className="px-4"><EmptyState title="No reports yet." /></div> : (
            <table className="data-table">
              <thead><tr><th>Report</th><th>Status</th><th>Published</th></tr></thead>
              <tbody>{data.reports.map((r) => (
                <tr key={r.id}><td><Link href={`/admin/reports/${r.id}`} className="font-medium hover:underline">{r.title}</Link>
                  <span className="block text-[12px] text-mute">{scope.workspaceId ? "" : `${r.workspace_name} · `}{r.campaign_name}</span>{r.is_sample && <SampleBadge />}</td>
                  <td>{r.status === "published" ? <Pill tone="positive">Published{r.current_revision > 1 ? ` · rev ${r.current_revision}` : ""}</Pill> : <Pill tone="muted">Draft</Pill>}
                    {r.status === "published" && r.has_unpublished_changes && <Pill tone="caution" className="ml-1">Unpublished edits</Pill>}</td>
                  <td className="text-[12.5px] text-mute">{r.published_at ? formatDateTime(r.published_at, r.timezone) : "—"}</td></tr>))}</tbody>
            </table>
          )}
        </Section>
        <Section title="Start a report">
          {data.campaigns.length === 0 ? <EmptyState compact title="No active campaigns." /> :
            <NewReportForm campaigns={data.campaigns.map((c) => ({ id: c.id, label: scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}` }))} defaultCampaign={camp ?? data.campaigns[0]!.id} today={ymdInTz(new Date(), tz)} />}
        </Section>
      </div>
    </>
  );
}
