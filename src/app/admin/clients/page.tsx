import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { PageHelp } from "@/components/page-help";
import { PageHeader, Section, EmptyState, LinkButton, Pill, SampleBadge } from "@/components/ui";
import { timeAgo } from "@/lib/format";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const user = await requireStaff();
  const rows = await asUser(user.id, (tx) => tx<{ id: string; name: string; slug: string; status: string; org: string; is_sample: boolean; timezone: string; campaigns: number; prospects: number; pending: number; members: number; last_activity: string | null }[]>`
    select w.id, w.name, w.slug, w.status, o.name as org, w.is_sample, w.timezone,
      (select count(*) from campaigns c where c.workspace_id = w.id and c.status = 'active')::int as campaigns,
      (select count(*) from prospects p where p.workspace_id = w.id and p.archived_at is null)::int as prospects,
      (select count(*) from prospects p where p.workspace_id = w.id and p.archived_at is null and p.approval_status = 'pending_approval')::int as pending,
      (select count(*) from workspace_members m join profiles pr on pr.id = m.user_id where m.workspace_id = w.id and pr.global_role = 'client' and pr.is_active)::int as members,
      (select max(created_at) from audit_events a where a.workspace_id = w.id) as last_activity
    from workspaces w join client_organisations o on o.id = w.client_org_id order by w.status, w.name`);
  return (
    <>
      <PageHeader title="Clients" description="Each client has an isolated workspace. Client users only ever see their own workspace."
        actions={user.isSuperAdmin ? <LinkButton href="/admin/clients/new" variant="primary">New client</LinkButton> : undefined} />
      <PageHelp
        purpose="one workspace per client, kept separate from every other client."
        todo="New client creates the workspace. Open a client to add their logins (reviewer can approve, viewer can only read)."
        client="Clients only ever see their own workspace and published material."
        visibility="private"
      />
      <Section bodyClassName="p-0">
        {rows.length === 0 ? <div className="px-4"><EmptyState title="No clients yet." action={user.isSuperAdmin ? <LinkButton href="/admin/clients/new" variant="primary">Add the first client</LinkButton> : undefined} /></div> : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th>Client</th><th className="text-right">Active campaigns</th><th className="text-right">Prospects</th><th className="text-right">Pending approval</th><th className="text-right">Client users</th><th>Last activity</th></tr></thead>
              <tbody>
                {rows.map((w) => (
                  <tr key={w.id}>
                    <td><Link href={`/admin/clients/${w.id}`} className="font-medium hover:underline">{w.name}</Link>
                      <span className="block text-[12px] text-mute">{w.org} · /c/{w.slug} · {w.timezone}</span>
                      <span className="mt-1 flex gap-1">{w.status !== "active" && <Pill tone="muted">Archived</Pill>}{w.is_sample && <SampleBadge />}</span></td>
                    <td className="tabular text-right">{w.campaigns}</td>
                    <td className="tabular text-right">{w.prospects}</td>
                    <td className="tabular text-right">{w.pending}</td>
                    <td className="tabular text-right">{w.members}</td>
                    <td className="text-[12.5px] text-mute">{w.last_activity ? timeAgo(w.last_activity) : "—"}</td>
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
