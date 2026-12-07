import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { PageHeader, Section, EmptyState, LinkButton, Status, Pill, SampleBadge } from "@/components/ui";
import { CAMPAIGN_STATUS } from "@/lib/labels";
import { formatDate } from "@/lib/format";

export const metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  const user = await requireStaff();
  const scope = await getAdminScope(user);
  const rows = await asUser(user.id, (tx) => tx<{ id: string; name: string; status: string; workspace_name: string; workspace_id: string; start_date: string | null; end_date: string | null; approval_required: boolean; message_approval_required: boolean; owner: string | null; settings_version: number; prospects: number; published: number; approved: number; contacted: number; has_scorecard: boolean; is_sample: boolean }[]>`
    select c.id, c.name, c.status, w.name as workspace_name, w.id as workspace_id, c.start_date, c.end_date, c.approval_required, c.message_approval_required,
      pr.full_name as owner, c.settings_version, c.scorecard_template_id is not null as has_scorecard, c.is_sample,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null)::int as prospects,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.current_version_id is not null)::int as published,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.approval_status = 'approved')::int as approved,
      (select count(distinct e.prospect_id) from outreach_events e where e.campaign_id = c.id and e.kind in ('initial','follow_up'))::int as contacted
    from campaigns c join workspaces w on w.id = c.workspace_id left join profiles pr on pr.id = c.assigned_staff_id
    where (${scope.workspaceId}::uuid is null or c.workspace_id = ${scope.workspaceId})
    order by (c.status = 'active') desc, c.created_at desc`);
  return (
    <>
      <PageHeader title="Campaigns" description="Each campaign holds its operating agreement, scorecard and approval rules. Settings are versioned."
        actions={<LinkButton href="/admin/campaigns/new" variant="primary">New campaign</LinkButton>} />
      <Section bodyClassName="p-0">
        {rows.length === 0 ? <div className="px-4"><EmptyState title="No campaigns yet." action={<LinkButton href="/admin/campaigns/new" variant="primary">Create a campaign</LinkButton>} /></div> : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>Campaign</th><th>Status</th><th>Dates</th><th>Approval</th><th className="text-right">Researched</th><th className="text-right">Published</th><th className="text-right">Approved</th><th className="text-right">Contacted</th></tr></thead>
              <tbody>{rows.map((c) => (
                <tr key={c.id}>
                  <td className="min-w-[220px]"><Link href={`/admin/campaigns/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                    <span className="block text-[12px] text-mute">{c.workspace_name}{c.owner ? ` · ${c.owner}` : ""} · settings v{c.settings_version}</span>
                    <span className="mt-1 flex gap-1">{!c.has_scorecard && <Pill tone="caution">No scorecard</Pill>}{c.is_sample && <SampleBadge />}</span></td>
                  <td><Status map={CAMPAIGN_STATUS} value={c.status} /></td>
                  <td className="whitespace-nowrap text-[12.5px]">{formatDate(c.start_date)}{c.end_date ? ` – ${formatDate(c.end_date)}` : ""}</td>
                  <td className="text-[12.5px]">{c.approval_required ? "Prospects" : "Not required"}{c.message_approval_required ? " + emails" : ""}</td>
                  <td className="tabular text-right">{c.prospects}</td><td className="tabular text-right">{c.published}</td><td className="tabular text-right">{c.approved}</td><td className="tabular text-right">{c.contacted}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
