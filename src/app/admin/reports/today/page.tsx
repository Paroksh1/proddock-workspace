import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { sp } from "@/server/queries";
import { getAdminScope } from "@/server/scope";
import { PageHeader, EmptyState, LinkButton } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { openTodaysReport } from "@/server/actions/reports";

export const metadata = { title: "Today's update" };

/** Entry point for "Publish daily update": choose the campaign, then open or start today's draft. */
export default async function TodaysReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const wanted = sp(q.campaign);
  const ws = (await getAdminScope(user)).workspaceId;
  const campaigns = await asUser(user.id, (tx) => tx<{ id: string; name: string; workspace_name: string; report_id: string | null; report_status: string | null }[]>`
    select c.id, c.name, w.name as workspace_name, r.id as report_id, r.status as report_status
    from campaigns c join workspaces w on w.id = c.workspace_id
    left join lateral (select r.id, r.status from reports r where r.campaign_id = c.id and r.kind = 'daily'
      and (r.period_start at time zone w.timezone)::date = (now() at time zone w.timezone)::date order by r.created_at limit 1) r on true
    where c.status = 'active' and c.archived_at is null and app.is_workspace_staff(c.workspace_id)
      and (${ws}::uuid is null or c.workspace_id = ${ws})
    order by w.name, c.name`);
  const list = wanted ? campaigns.filter((c) => c.id === wanted) : campaigns;
  return (
    <>
      <PageHeader title="Today's progress update" crumbs={[{ label: "Reports", href: "/admin/reports" }, { label: "Today" }]}
        description="One daily update per campaign. Figures and recorded activity are drafted for you from today's records." />
      <PageHelp
        purpose="publish the end-of-day update the client reads."
        todo="Open today's draft, check the recorded activity, add observations, blockers and tomorrow's plan if useful, then publish."
        client="Nothing until you publish. Then the update appears under Reports with today's figures, stored as they were at publication."
        visibility="draft"
      />
      {list.length === 0 ? <EmptyState title="No active campaign." action={<LinkButton href="/admin/campaigns/new" variant="primary">Set up a campaign</LinkButton>} /> : (
        <div className="panel divide-y divide-line">
          {list.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div><p className="text-[14px] font-medium">{c.name}</p><p className="text-[12.5px] text-mute">{c.workspace_name} · {c.report_status === "published" ? "Published today" : c.report_id ? "Draft started" : "Not started"}</p></div>
              <ActionForm action={openTodaysReport}>
                <input type="hidden" name="campaignId" value={c.id} />
                <SubmitButton variant={c.report_status === "published" ? "secondary" : "primary"}>{c.report_id ? "Open today's update" : "Draft today's update"}</SubmitButton>
              </ActionForm>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
