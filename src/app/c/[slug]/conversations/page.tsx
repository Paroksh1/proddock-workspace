import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal } from "@/server/portal";
import { PageHeader, Section, EmptyState, StatusPill, Notice, TabLinks } from "@/components/ui";
import { RESPONSE_CATEGORY } from "@/lib/labels";
import { formatDateTime, timeAgo } from "@/lib/format";
import { ExportLinks } from "../export-links";

export const metadata: Metadata = { title: "Conversations" };

export default async function Conversations({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string }> }) {
  const { slug } = await params;
  const { view: v } = await searchParams;
  const view = v === "all" ? "all" : "replied";
  const ctx = await portal(slug);
  const { user, ws, base } = ctx;
  const data = await asUser(user.id, async (tx) => {
    const rows = await tx<{ id: string; organisation_name: string; sent: number; replies: number; last_category: string | null; last_reply_at: string | null; last_at: string; attention: boolean }[]>`
      with o as (select prospect_id, count(*) filter (where kind in ('initial', 'follow_up'))::int as sent, max(occurred_at) as last_out
                 from client_outreach_events where workspace_id = ${ws.id} group by prospect_id),
           r as (select prospect_id, count(*)::int as replies, max(received_at) as last_in,
                        (array_agg(category order by received_at desc))[1] as last_category, bool_or(client_attention_required) as attention
                 from responses where workspace_id = ${ws.id} group by prospect_id)
      select cp.id, cp.organisation_name, coalesce(o.sent, 0) as sent, coalesce(r.replies, 0) as replies, r.last_category, r.last_in as last_reply_at,
             greatest(o.last_out, r.last_in) as last_at, coalesce(r.attention, false) as attention
      from client_prospects cp left join o on o.prospect_id = cp.id left join r on r.prospect_id = cp.id
      where cp.workspace_id = ${ws.id} and (o.prospect_id is not null or r.prospect_id is not null)
      order by greatest(o.last_out, r.last_in) desc`;
    return rows;
  });
  const replied = data.filter((r) => r.replies > 0);
  const rows = view === "all" ? data : replied;
  return (
    <>
      <PageHeader title="Conversations" description="Correspondence with prospects, as recorded by ProdDock." actions={<ExportLinks ctx={ctx} kinds={["responses"]} />} />
      <Notice tone="info" className="mb-4">This is a recorded communication history. ProdDock sends emails from its own mail client and copies replies in by hand; it is not a connected inbox.</Notice>
      <TabLinks current={view} tabs={[{ key: "replied", label: "With replies", href: `${base}/conversations`, count: replied.length }, { key: "all", label: "All contacted", href: `${base}/conversations?view=all`, count: data.length }]} />
      <Section bodyClassName="p-0">
        {rows.length === 0 ? (
          <div className="px-4"><EmptyState title={view === "replied" ? "No replies have been recorded yet." : "No outreach has been recorded yet."} /></div>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/conversations/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{r.organisation_name}</span>
                    <span className="block text-[12.5px] text-mute">
                      {r.sent} {r.sent === 1 ? "email" : "emails"} sent · {r.replies} {r.replies === 1 ? "reply" : "replies"}
                      {r.last_reply_at && <> · last reply {formatDateTime(r.last_reply_at, ws.timezone)}</>}
                    </span>
                  </span>
                  {r.attention && <span className="text-[12px] font-medium text-accent-ink">Needs your input</span>}
                  {r.last_category ? <StatusPill map={RESPONSE_CATEGORY} value={r.last_category} /> : <span className="text-[12.5px] text-faint">No reply yet</span>}
                  <span className="w-20 text-right text-[12px] text-mute">{timeAgo(r.last_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
