import Link from "next/link";
import { requireStaff, listAccessibleWorkspaces } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { sp, qs } from "@/server/queries";
import { PageHeader, Section, TabLinks, StatusPill, Pill, Notice, EmptyState, Pagination } from "@/components/ui";
import { MEMBER_ROLE } from "@/lib/labels";
import { formatDateTime, timeAgo } from "@/lib/format";
import { CreateUserForm, ResetPasswordButton, ActiveToggle } from "@/components/client/admin-forms";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const tab = sp(q.tab) ?? (user.isSuperAdmin ? "users" : "audit");
  const page = Math.max(1, Number(sp(q.page)) || 1);
  const wsFilter = sp(q.ws);
  const workspaces = await listAccessibleWorkspaces(user.id);
  const data = await asUser(user.id, async (tx) => {
    const users = tab === "users" && user.isSuperAdmin ? await tx<{ id: string; full_name: string; email: string; title: string | null; global_role: string; is_active: boolean; must_change_password: boolean; created_at: string; workspaces: string | null; last_seen: string | null }[]>`
      select p.id, p.full_name, p.email, p.title, p.global_role, p.is_active, p.must_change_password, p.created_at,
        (select string_agg(w.name || ' (' || replace(m.role, '_', ' ') || ')', ', ' order by w.name) from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = p.id) as workspaces,
        (select max(created_at) from audit_events a where a.actor_id = p.id) as last_seen
      from profiles p order by p.is_active desc, (p.global_role = 'client'), p.full_name` : [];
    const wsId = wsFilter && /^[0-9a-f-]{36}$/i.test(wsFilter) ? wsFilter : null;
    const audit = tab === "audit" ? await tx<{ id: string; created_at: string; summary: string; action: string; actor: string | null; workspace_name: string | null; client_visible: boolean; entity_type: string; entity_id: string | null }[]>`
      select a.id, a.created_at, a.summary, a.action, pr.full_name as actor, w.name as workspace_name, a.client_visible, a.entity_type, a.entity_id
      from audit_events a left join profiles pr on pr.id = a.actor_id left join workspaces w on w.id = a.workspace_id
      where (${wsId}::uuid is null or a.workspace_id = ${wsId}) order by a.created_at desc limit 100 offset ${(page - 1) * 100}` : [];
    const [{ n }] = tab === "audit" ? await tx<{ n: number }[]>`select count(*)::int as n from audit_events where (${wsId}::uuid is null or workspace_id = ${wsId})` : [{ n: 0 }];
    return { users, audit, auditTotal: n };
  });
  const tabs = [
    ...(user.isSuperAdmin ? [{ key: "users", label: "Users" }] : []),
    { key: "audit", label: "Audit log" },
    { key: "data", label: "Data & exports" },
  ].map((t) => ({ ...t, href: `/admin/settings?tab=${t.key}` }));
  const entityHref = (t: string, id: string | null) => !id ? null : ({ prospect: `/admin/prospects/${id}`, batch: `/admin/batches/${id}`, campaign: `/admin/campaigns/${id}`, report: `/admin/reports/${id}`, meeting: `/admin/meetings/${id}` } as Record<string, string>)[t] ?? null;
  return (
    <>
      <PageHeader title="Settings" description="Accounts, the audit trail and data handling." />
      <TabLinks current={tab} tabs={tabs} />
      {tab === "users" && user.isSuperAdmin && (
        <div className="space-y-4">
          <Section bodyClassName="p-0">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Person</th><th>Account</th><th>Workspaces</th><th>Last activity</th><th></th></tr></thead>
                <tbody>{data.users.map((u) => (
                  <tr key={u.id} className={u.is_active ? undefined : "opacity-60"}>
                    <td><span className="font-medium">{u.full_name}</span><span className="block text-[12px] text-mute">{u.email}{u.title ? ` · ${u.title}` : ""}</span></td>
                    <td><StatusPill map={MEMBER_ROLE} value={u.global_role} />{!u.is_active && <Pill tone="muted" className="ml-1">Deactivated</Pill>}{u.must_change_password && u.is_active && <Pill tone="caution" className="ml-1">Temporary password</Pill>}</td>
                    <td className="max-w-[260px] text-[12.5px] text-ink-2">{u.workspaces ?? (u.global_role === "super_admin" ? "All workspaces" : "None")}</td>
                    <td className="text-[12.5px] text-mute">{u.last_seen ? timeAgo(u.last_seen) : "—"}</td>
                    <td className="whitespace-nowrap text-right">{u.id !== user.id && <><ResetPasswordButton userId={u.id} name={u.full_name} /><ActiveToggle userId={u.id} active={u.is_active} /></>}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </Section>
          <Section title="Create an account" description="No public registration exists. Give client users access to exactly one workspace.">
            <CreateUserForm workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} />
          </Section>
        </div>
      )}
      {tab === "audit" && (
        <>
          <form method="get" className="mb-3 flex gap-2"><input type="hidden" name="tab" value="audit" />
            <select name="ws" defaultValue={wsFilter ?? ""} className="field w-auto"><option value="">All workspaces</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            <button className="h-8.5 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] font-medium">Filter</button></form>
          <Section bodyClassName="p-0">
            {data.audit.length === 0 ? <div className="px-4"><EmptyState title="No events." /></div> : (
              <table className="data-table">
                <thead><tr><th>When (UTC)</th><th>Event</th><th>Who</th></tr></thead>
                <tbody>{data.audit.map((a) => {
                  const href = entityHref(a.entity_type, a.entity_id);
                  return (
                    <tr key={a.id}><td className="whitespace-nowrap text-[12.5px] text-mute">{formatDateTime(a.created_at, "UTC")}</td>
                      <td className="text-[13px]">{href ? <Link href={href} className="hover:underline">{a.summary}</Link> : a.summary}
                        <span className="block text-[11.5px] text-faint">{a.action}{a.workspace_name ? ` · ${a.workspace_name}` : ""}{a.client_visible ? " · client-visible" : ""}</span></td>
                      <td className="whitespace-nowrap text-[12.5px]">{a.actor ?? "System"}</td></tr>);
                })}</tbody>
              </table>
            )}
          </Section>
          <Pagination page={page} pageSize={100} total={data.auditTotal} hrefFor={(p) => `/admin/settings${qs({ tab: "audit", ws: wsFilter, page: String(p) })}`} />
          <p className="mt-2 text-[12px] text-faint">The audit log is append-only: the database refuses updates and deletions.</p>
        </>
      )}
      {tab === "data" && (
        <div className="space-y-4">
          <Section title="Exports" description="CSV exports respect permissions. Client exports never include internal notes, QA status or researcher assignments.">
            <ul className="space-y-2 text-[13px]">
              {workspaces.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-[180px] font-medium">{w.name}</span>
                  <a className="link" href={`/api/export/prospects?workspace=${w.id}`}>Prospects (CSV)</a>
                  <a className="link" href={`/api/export/outreach?workspace=${w.id}`}>Outreach log (CSV)</a>
                  <a className="link" href={`/api/export/responses?workspace=${w.id}`}>Responses (CSV)</a>
                  <a className="link" href={`/api/export/decisions?workspace=${w.id}`}>Approval decisions (CSV)</a></li>))}
            </ul>
          </Section>
          <Section title="Retention and deletion">
            <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2">
              <li>Records are archived, not deleted. Archived prospects, batches and files keep their history and audit trail.</li>
              <li>Published versions, approval decisions, report revisions and audit events are append-only.</li>
              <li>Deactivating a user blocks sign-in immediately and keeps their past decisions attributed.</li>
              <li>Permanent erasure (for example a data-subject request) is a database operation for a super admin; see the operations guide in the repository.</li>
            </ul>
          </Section>
          <Notice>Attachments are stored in a private bucket and served only through short-lived signed links after a permission check.</Notice>
        </div>
      )}
    </>
  );
}
