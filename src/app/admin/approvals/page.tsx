import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp, qs } from "@/server/queries";
import { PageHelp } from "@/components/page-help";
import { PageHeader, Section, EmptyState, TabLinks, StatusPill, Pill, LinkButton, SampleBadge } from "@/components/ui";
import { DECISION, REJECTION_REASONS, labelOf } from "@/lib/labels";
import { formatDate, formatDateTime, timeAgo } from "@/lib/format";

export const metadata = { title: "Client approvals" };

const VIEWS = {
  pending: { label: "Pending", status: "pending_approval" },
  changes: { label: "Changes requested", status: "changes_requested" },
  hold: { label: "On hold", status: "on_hold" },
  rejected: { label: "Rejected", status: "rejected" },
  approved: { label: "Approved", status: "approved" },
  feedback: { label: "Client comments", status: null },
} as const;

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const view = (sp(q.view) ?? "pending") as keyof typeof VIEWS;
  const v = VIEWS[view] ?? VIEWS.pending;
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId;
  const campRaw = sp(q.campaign);
  const camp = campRaw && /^[0-9a-f-]{36}$/i.test(campRaw) ? campRaw : null;

  const data = await asUser(user.id, async (tx) => {
    const counts = await tx<{ approval_status: string; n: number }[]>`
      select approval_status, count(*)::int as n from prospects
      where archived_at is null and current_version_id is not null and (${ws}::uuid is null or workspace_id = ${ws}) and (${camp}::uuid is null or campaign_id = ${camp})
      group by approval_status`;
    const rows = v.status ? await tx<{ id: string; organisation_name: string; project_name: string | null; workspace_name: string; campaign_name: string; batch_title: string | null; batch_id: string | null; last_published_at: string; current_version_number: number; hold_revisit_on: string | null; has_unpublished_changes: boolean; is_sample: boolean; timezone: string; d_decision: string | null; d_reason: string | null; d_comment: string | null; d_at: string | null; d_by: string | null }[]>`
      select p.id, p.organisation_name, p.project_name, w.name as workspace_name, c.name as campaign_name, b.title as batch_title, b.id as batch_id,
             p.last_published_at, p.current_version_number, p.hold_revisit_on, p.has_unpublished_changes, p.is_sample, w.timezone,
             d.decision as d_decision, d.reason_code as d_reason, d.comment as d_comment, d.decided_at as d_at, pr.full_name as d_by
      from prospects p join workspaces w on w.id = p.workspace_id join campaigns c on c.id = p.campaign_id left join batches b on b.id = p.batch_id
      left join lateral (select * from approval_decisions x where x.prospect_id = p.id order by x.decided_at desc limit 1) d on true
      left join profiles pr on pr.id = d.decided_by
      where p.archived_at is null and p.current_version_id is not null and p.approval_status = ${v.status}
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by ${view === "pending" ? tx`p.last_published_at asc` : view === "hold" ? tx`p.hold_revisit_on asc nulls last` : tx`d.decided_at desc nulls last`}
      limit 300` : [];
    const threads = view === "feedback" ? await tx<{ id: string; target_type: string; target_id: string; body: string; created_at: string; author: string; workspace_name: string; target_name: string | null; last_body: string; last_at: string; last_staff: boolean; replies: number; timezone: string }[]>`
      select cm.id, cm.target_type, cm.target_id, cm.body, cm.created_at, a.full_name as author, w.name as workspace_name, w.timezone,
        case cm.target_type when 'prospect' then (select organisation_name from prospects where id = cm.target_id)
          when 'batch' then (select title from batches where id = cm.target_id) when 'campaign' then (select name from campaigns where id = cm.target_id)
          when 'report' then (select title from reports where id = cm.target_id) when 'meeting' then (select title from meetings where id = cm.target_id) end as target_name,
        coalesce(l.body, cm.body) as last_body, coalesce(l.created_at, cm.created_at) as last_at, coalesce(l.author_is_staff, cm.author_is_staff) as last_staff,
        (select count(*) from comments r where r.parent_id = cm.id)::int as replies
      from comments cm join workspaces w on w.id = cm.workspace_id join profiles a on a.id = cm.author_id
      left join lateral (select body, created_at, author_is_staff from comments r where r.parent_id = cm.id order by created_at desc limit 1) l on true
      where cm.parent_id is null and cm.resolved_at is null and cm.visibility = 'shared' and (${ws}::uuid is null or cm.workspace_id = ${ws})
        and (cm.author_is_staff = false or exists (select 1 from comments r where r.parent_id = cm.id and not r.author_is_staff))
      order by coalesce(l.author_is_staff, cm.author_is_staff) asc, coalesce(l.created_at, cm.created_at) desc limit 200` : [];
    const campaigns = await loadCampaignOptions(tx, ws);
    return { counts: Object.fromEntries(counts.map((c) => [c.approval_status, c.n])) as Record<string, number>, rows, threads, campaigns };
  });
  const base = { workspace: sp(q.workspace), campaign: camp ?? undefined };
  const hrefFor = (t: { target_type: string; target_id: string }) =>
    ({ prospect: `/admin/prospects/${t.target_id}?tab=discussion`, batch: `/admin/batches/${t.target_id}?tab=feedback`, campaign: `/admin/campaigns/${t.target_id}?tab=discussion`, report: `/admin/reports/${t.target_id}#discussion`, meeting: `/admin/meetings/${t.target_id}#discussion` })[t.target_type] ?? "#";

  return (
    <>
      <PageHeader title="Client approvals" description="Where each published prospect stands with the client, and the feedback that needs a response." />
      <PageHelp
        purpose="see each published prospect's status with the client and answer their feedback."
        todo="Start with Changes requested: fix the prospect, then publish a revision so the client can decide again."
        client="The client makes these decisions in their portal. Your replies to comments are visible to them."
        visibility="published"
      />
      <form method="get" className="mb-3 flex flex-wrap gap-2">
        <input type="hidden" name="view" value={view} />
        <select name="campaign" defaultValue={camp ?? ""} className="field w-auto">
          <option value="">All campaigns</option>
          {data.campaigns.map((c) => <option key={c.id} value={c.id}>{scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}`}</option>)}
        </select>
        <button className="h-8.5 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] font-medium">Filter</button>
      </form>
      <TabLinks current={view} tabs={Object.entries(VIEWS).map(([k, x]) => ({ key: k, label: x.label, href: `/admin/approvals${qs(base, { view: k })}`, count: x.status ? data.counts[x.status] ?? 0 : undefined }))} />

      {view === "feedback" ? (
        <Section bodyClassName="p-0">
          {data.threads.length === 0 ? <div className="px-4"><EmptyState title="No open client discussions." /></div> : (
            <ul className="divide-y divide-line">
              {data.threads.map((t) => (
                <li key={t.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <Link href={hrefFor(t)} className="font-medium hover:underline">{t.target_name ?? t.target_type}</Link>
                    <Pill tone="muted">{t.target_type}</Pill>
                    {!scope.workspaceId && <span className="text-mute">{t.workspace_name}</span>}
                    {t.last_staff ? <Pill tone="positive">ProdDock replied</Pill> : <Pill tone="accent">Awaiting ProdDock reply</Pill>}
                    <span className="ml-auto text-[12px] text-faint">{timeAgo(t.last_at)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">{t.author}: {t.body}</p>
                  {t.replies > 0 && <p className="mt-0.5 line-clamp-1 text-[12.5px] text-mute">Latest: {t.last_body}</p>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : (
        <Section bodyClassName="p-0">
          {data.rows.length === 0 ? <div className="px-4"><EmptyState title={`Nothing ${v.label.toLowerCase()}.`} /></div> : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Prospect</th><th>Batch</th><th>{view === "pending" ? "Waiting since" : "Latest decision"}</th><th>Client feedback</th><th></th></tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="min-w-[200px]"><Link href={`/admin/prospects/${r.id}?tab=history`} className="font-medium hover:underline">{r.organisation_name}</Link>
                        <span className="block text-[12px] text-mute">{scope.workspaceId ? "" : `${r.workspace_name} · `}{r.campaign_name} · v{r.current_version_number}</span>
                        {r.is_sample && <SampleBadge />}</td>
                      <td className="text-[12.5px]">{r.batch_id ? <Link className="hover:underline" href={`/admin/batches/${r.batch_id}`}>{r.batch_title}</Link> : "—"}</td>
                      <td className="whitespace-nowrap text-[12.5px]">
                        {view === "pending" ? <>{formatDate(r.last_published_at, r.timezone)}<span className="block text-faint">{timeAgo(r.last_published_at)}</span></> :
                          r.d_decision ? <><StatusPill map={DECISION} value={r.d_decision} /><span className="block text-mute">{formatDateTime(r.d_at, r.timezone)}{r.d_by ? ` · ${r.d_by}` : ""}</span></> : "—"}
                        {view === "hold" && r.hold_revisit_on && <span className="block text-caution">Revisit {formatDate(r.hold_revisit_on)}</span>}
                      </td>
                      <td className="max-w-[360px] text-[12.5px] text-ink-2">
                        {r.d_reason && <span className="block">Reason: {labelOf(REJECTION_REASONS, r.d_reason)}</span>}
                        {r.d_comment ? <span className="line-clamp-3 whitespace-pre-line">“{r.d_comment}”</span> : view !== "pending" && <span className="text-faint">No comment</span>}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {view === "changes" && (r.has_unpublished_changes ? <LinkButton size="sm" variant="accent" href={`/admin/prospects/${r.id}`}>Publish revision</LinkButton> : <LinkButton size="sm" href={`/admin/prospects/${r.id}/edit`}>Revise research</LinkButton>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}
    </>
  );
}
