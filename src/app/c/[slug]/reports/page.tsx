import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal, portalCampaigns } from "@/server/portal";
import { PageHeader, Section, EmptyState, Pill, TabLinks } from "@/components/ui";
import { formatDateTime, formatLongDate } from "@/lib/format";

export const metadata: Metadata = { title: "Progress Reports" };

export default async function Reports({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ kind?: string; campaign?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const kind = sp.kind === "daily" || sp.kind === "weekly" ? sp.kind : null;
  const { user, ws, base } = await portal(slug);
  const campaigns = await portalCampaigns(user.id, ws.id);
  const campaign = campaigns.some((c) => c.id === sp.campaign) ? sp.campaign! : null;
  const rows = await asUser(user.id, (tx) => tx<{ report_id: string; title: string; kind: string; revision: number; period_start: string; published_at: string; first_published_at: string; campaign_name: string; decisions: string | null }[]>`
    select distinct on (x.report_id) x.report_id, x.title, x.kind, x.revision, x.period_start, x.published_at, c.name as campaign_name,
           min(x.published_at) over (partition by x.report_id) as first_published_at, x.sections->>'decisions_needed' as decisions
    from report_revisions x join campaigns c on c.id = x.campaign_id
    where x.workspace_id = ${ws.id} and (${kind}::text is null or x.kind = ${kind}) and (${campaign}::uuid is null or x.campaign_id = ${campaign})
    order by x.report_id, x.revision desc`);
  rows.sort((a, b) => new Date(b.period_start).getTime() - new Date(a.period_start).getTime());
  const href = (k: string | null) => `${base}/reports${k ? `?kind=${k}` : ""}`;
  return (
    <>
      <PageHeader title="Progress Reports" description="Daily and weekly updates published by ProdDock. Figures in each report are a snapshot taken when it was published." />
      <TabLinks current={kind ?? "all"} tabs={[{ key: "all", label: "All", href: href(null) }, { key: "daily", label: "Daily", href: href("daily") }, { key: "weekly", label: "Weekly", href: href("weekly") }]} />
      <Section bodyClassName="p-0">
        {rows.length === 0 ? (
          <div className="px-4"><EmptyState title="No reports published yet." /></div>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.report_id}>
                <Link href={`${base}/reports/${r.report_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{r.title}</span>
                    <span className="block text-[12.5px] text-mute">
                      {r.kind === "weekly" ? "Weekly" : "Daily"} · {formatLongDate(r.period_start, ws.timezone)}{campaigns.length > 1 ? ` · ${r.campaign_name}` : ""} · published {formatDateTime(r.first_published_at, ws.timezone)}
                    </span>
                  </span>
                  {r.decisions && <Pill tone="accent">Decisions requested</Pill>}
                  {r.revision > 1 && <Pill tone="caution">Revised (r{r.revision})</Pill>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
