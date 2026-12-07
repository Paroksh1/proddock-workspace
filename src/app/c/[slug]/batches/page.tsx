import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal } from "@/server/portal";
import { PageHeader, Section, EmptyState, StatusPill } from "@/components/ui";
import { BATCH_STATUS } from "@/lib/labels";
import { formatLongDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Research batches" };

export default async function ClientBatches({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { user, ws, base } = await portal(slug);
  const rows = await asUser(user.id, (tx) => tx<{ id: string; title: string; kind: string; research_date: string; published_at: string; status: string; campaign_name: string; total: number; reviewed: number; summary: string | null }[]>`
    select b.id, b.title, b.kind, b.research_date, b.published_at, b.status, c.name as campaign_name, b.summary,
           (select count(*) from client_prospects cp where cp.batch_id = b.id)::int as total,
           (select count(*) from client_prospects cp where cp.batch_id = b.id and cp.approval_status <> 'pending_approval')::int as reviewed
    from batches b join campaigns c on c.id = b.campaign_id
    where b.workspace_id = ${ws.id} and b.published_at is not null and b.status <> 'archived'
    order by b.published_at desc`);
  return (
    <>
      <PageHeader crumbs={[{ label: "Review Centre", href: `${base}/review` }, { label: "Research batches" }]} title="Research batches" description="Each batch is a set of prospects ProdDock researched and published together." />
      <Section bodyClassName="p-0">
        {rows.length === 0 ? (
          <div className="px-4"><EmptyState title="No batches have been published yet." /></div>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((b) => (
              <li key={b.id}>
                <Link href={`${base}/batches/${b.id}`} className="block px-4 py-3 hover:bg-surface-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{b.title}{b.kind === "supplement" && <span className="ml-1.5 text-[12px] font-normal text-mute">(supplement)</span>}</span>
                    <StatusPill map={BATCH_STATUS} value={b.status} />
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-mute">{b.campaign_name} · research date {formatLongDate(b.research_date)} · published {formatDateTime(b.published_at, ws.timezone)}</p>
                  {b.summary && <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">{b.summary}</p>}
                  <div className="mt-2 flex items-center gap-3">
                    <div className="h-1.5 w-40 overflow-hidden rounded-full bg-paper-2"><div className="h-full rounded-full bg-pos" style={{ width: `${b.total ? Math.round((b.reviewed / b.total) * 100) : 0}%` }} /></div>
                    <span className="tabular text-[12.5px] text-mute">{b.reviewed} of {b.total} reviewed</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
