import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { sp } from "@/server/queries";
import { PageHeader, Section, TabLinks, Notice, Status, StatusPill, Pill, LinkButton, EmptyState, SampleBadge } from "@/components/ui";
import { CAMPAIGN_STATUS, EXCLUSION_REASON, MEMBER_ROLE, labelOf } from "@/lib/labels";
import { formatDate, timeAgo } from "@/lib/format";
import { CreateUserForm, MembershipForm, MemberPermissionForm, RemoveMemberButton, ExclusionForm, LiftExclusionButton } from "@/components/client/admin-forms";
import { WorkspaceSettingsForm } from "./workspace-settings";

export const metadata = { title: "Client" };

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ws = await getWorkspaceById(user, id);
  const tab = sp(q.tab) ?? "overview";
  const data = await asUser(user.id, async (tx) => {
    const [w] = await tx<{ website: string | null; country: string | null; created_at: string }[]>`
      select o.website, o.country, w.created_at from workspaces w join client_organisations o on o.id = w.client_org_id where w.id = ${id}`;
    const campaigns = await tx<{ id: string; name: string; status: string; start_date: string | null; prospects: number; owner: string | null }[]>`
      select c.id, c.name, c.status, c.start_date, (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null)::int as prospects, pr.full_name as owner
      from campaigns c left join profiles pr on pr.id = c.assigned_staff_id where c.workspace_id = ${id} order by c.created_at desc`;
    const members = await tx<{ user_id: string; full_name: string; email: string; role: string; can_publish: boolean; can_delete: boolean; is_active: boolean; global_role: string }[]>`
      select m.user_id, p.full_name, p.email, m.role, m.can_publish, m.can_delete, p.is_active, p.global_role
      from workspace_members m join profiles p on p.id = m.user_id where m.workspace_id = ${id} order by m.role, p.full_name`;
    const people = user.isSuperAdmin ? await tx<{ id: string; full_name: string; email: string; global_role: string }[]>`
      select id, full_name, email, global_role from profiles p where is_active and global_role <> 'super_admin'
        and not exists (select 1 from workspace_members m where m.user_id = p.id and m.workspace_id = ${id})
        and (global_role <> 'client' or not exists (select 1 from workspace_members m2 where m2.user_id = p.id))
      order by full_name` : [];
    const exclusions = await tx<{ id: string; organisation: string | null; domain_or_email: string | null; reason: string; scope: string; campaign_name: string | null; notes: string | null; revisit_on: string | null; added_at: string; added_by: string | null; lifted_at: string | null; lift_reason: string | null; level: string; is_suppression: boolean; requested_on: string | null }[]>`
      select e.id, e.organisation, e.domain_or_email, e.reason, e.scope, c.name as campaign_name, e.notes, e.revisit_on, e.added_at, pr.full_name as added_by, e.lifted_at, e.lift_reason, e.level, e.is_suppression, e.requested_on::text
      from exclusions e left join campaigns c on c.id = e.campaign_id left join profiles pr on pr.id = e.added_by
      where e.workspace_id = ${id} order by e.lifted_at nulls first, e.added_at desc`;
    return { w: w!, campaigns, members, people, exclusions };
  });
  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "people", label: "People & access", count: data.members.length },
    { key: "exclusions", label: "Exclusion list", count: data.exclusions.filter((e) => !e.lifted_at).length },
    { key: "settings", label: "Workspace settings" },
  ].map((t) => ({ ...t, href: `/admin/clients/${id}?tab=${t.key}` }));
  return (
    <>
      <PageHeader crumbs={[{ label: "Clients", href: "/admin/clients" }, { label: ws.name }]} title={ws.name}
        description={`${ws.clientOrgName}${data.w.country ? ` · ${data.w.country}` : ""} · time zone ${ws.timezone}`}
        meta={<>{ws.status !== "active" && <Pill tone="muted">Archived</Pill>}{ws.isSample && <SampleBadge />}<Pill tone="muted">Portal: /c/{ws.slug}</Pill></>}
        actions={<><LinkButton href={`/c/${ws.slug}`}>Preview client portal</LinkButton><LinkButton href={`/admin/campaigns/new?workspace=${id}`} variant="primary">New campaign</LinkButton></>} />
      {sp(q.created) && <Notice tone="positive" className="mb-4" title="Workspace created">Next: create a campaign, then add the client&apos;s reviewers under People &amp; access.</Notice>}
      <TabLinks tabs={tabs} current={tab} />

      {tab === "overview" && (
        <Section title="Campaigns" bodyClassName="p-0">
          {data.campaigns.length === 0 ? <div className="px-4"><EmptyState title="No campaigns yet." action={<LinkButton href={`/admin/campaigns/new?workspace=${id}`} variant="primary">Create a campaign</LinkButton>} /></div> : (
            <table className="data-table">
              <thead><tr><th>Campaign</th><th>Status</th><th>Started</th><th>Owner</th><th className="text-right">Prospects</th></tr></thead>
              <tbody>{data.campaigns.map((c) => (
                <tr key={c.id}><td><Link className="font-medium hover:underline" href={`/admin/campaigns/${c.id}`}>{c.name}</Link></td>
                  <td><Status map={CAMPAIGN_STATUS} value={c.status} /></td><td>{formatDate(c.start_date)}</td><td>{c.owner ?? "—"}</td><td className="tabular text-right">{c.prospects}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Section>
      )}

      {tab === "people" && (
        <div className="space-y-4">
          <Section title="Who can access this workspace" bodyClassName="p-0">
            {data.members.length === 0 ? <div className="px-4"><EmptyState title="Nobody has access yet." /></div> : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>Person</th><th>Role</th><th>Permissions</th><th></th></tr></thead>
                  <tbody>{data.members.map((m) => (
                    <tr key={m.user_id}>
                      <td><span className="font-medium">{m.full_name}</span>{!m.is_active && <Pill tone="muted" className="ml-1">Deactivated</Pill>}<span className="block text-[12px] text-mute">{m.email}</span></td>
                      <td><StatusPill map={MEMBER_ROLE} value={m.role} /></td>
                      <td>{user.isSuperAdmin ? <MemberPermissionForm workspaceId={id} userId={m.user_id} role={m.role} canPublish={m.can_publish} canDelete={m.can_delete} /> :
                        <span className="text-[12.5px] text-mute">{m.role === "operations" ? [m.can_publish && "Publish", m.can_delete && "Archive"].filter(Boolean).join(", ") || "Standard" : m.role === "client_reviewer" ? "Approve, reject, comment" : "Read and comment"}</span>}</td>
                      <td className="text-right">{user.isSuperAdmin && <RemoveMemberButton workspaceId={id} userId={m.user_id} name={m.full_name} />}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Section>
          {user.isSuperAdmin ? (
            <>
              {data.people.length > 0 && <Section title="Give an existing account access"><MembershipForm workspaceId={id} people={data.people} /></Section>}
              <Section title="Invite a new person" description="There is no public sign-up. Accounts are created here with a temporary password that must be changed at first sign-in.">
                <CreateUserForm workspaces={[{ id, name: ws.name }]} fixedWorkspaceId={id} />
              </Section>
            </>
          ) : <Notice>Only super admins can change who has access.</Notice>}
        </div>
      )}

      {tab === "exclusions" && (
        <div className="space-y-4">
          <Section title="Add to the exclusion list" description="Matching prospects are flagged during research and outreach is blocked while an exclusion is active.">
            <ExclusionForm workspaceId={id} campaigns={data.campaigns.map((c) => ({ id: c.id, name: c.name }))} />
          </Section>
          <Section bodyClassName="p-0">
            {data.exclusions.length === 0 ? <div className="px-4"><EmptyState title="No exclusions." /></div> : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>Organisation / domain</th><th>Reason</th><th>Scope</th><th>Added</th><th></th></tr></thead>
                  <tbody>{data.exclusions.map((e) => (
                    <tr key={e.id} className={e.lifted_at ? "opacity-60" : undefined}>
                      <td><span className="font-medium">{e.organisation ?? e.domain_or_email}</span>{e.organisation && e.domain_or_email && <span className="block text-[12px] text-mute">{e.domain_or_email}</span>}
                        {e.notes && <span className="block text-[12px] text-mute">{e.notes}</span>}</td>
                      <td><StatusPill map={EXCLUSION_REASON} value={e.reason} />{e.is_suppression && <span className="block text-[12px] font-medium text-negative">Suppression · {e.level === "contact" ? "this address only" : "whole organisation"}{e.requested_on ? ` · requested ${formatDate(e.requested_on)}` : ""}</span>}{e.revisit_on && <span className="block text-[12px] text-mute">Revisit {formatDate(e.revisit_on)}</span>}</td>
                      <td className="text-[12.5px]">{e.scope === "campaign" ? e.campaign_name : "Whole workspace"}</td>
                      <td className="text-[12.5px] text-mute">{timeAgo(e.added_at)}{e.added_by ? ` · ${e.added_by}` : ""}</td>
                      <td className="text-right text-[12.5px]">{e.lifted_at ? <span className="text-mute">Lifted: {e.lift_reason}</span> : (!(e.reason === "opt_out" || e.is_suppression) || user.isSuperAdmin) ? <LiftExclusionButton id={e.id} label={e.organisation ?? e.domain_or_email ?? ""} /> : <span className="text-faint" title="Only a super admin can lift a suppression, with a documented basis.">Suppressed</span>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}

      {tab === "settings" && (
        user.isSuperAdmin ? <div className="panel max-w-2xl px-5 py-5"><WorkspaceSettingsForm ws={{ id, name: ws.name, timezone: ws.timezone, clientExportsEnabled: ws.clientExportsEnabled, status: ws.status }} /></div>
          : <Notice>Only super admins can change workspace settings. Exports for clients are {ws.clientExportsEnabled ? "enabled" : "disabled"}. Time zone: {ws.timezone}.</Notice>
      )}
      <p className="mt-4 text-[12px] text-faint">{labelOf(MEMBER_ROLE, ws.memberRole)} access · workspace created {formatDate(data.w.created_at, ws.timezone)}</p>
    </>
  );
}
