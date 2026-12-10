import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope, unreadCount } from "@/server/scope";
import { setAdminWorkspace } from "@/server/actions/scope";
import { AppFrame, BellLink, SearchBox, UserMenu, WorkspaceSwitcher, type NavItem } from "@/components/client/shell";
import { Wordmark } from "@/components/brand";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireStaff();
  const scope = await getAdminScope(user);
  const [unread, counts] = await Promise.all([
    unreadCount(user.id),
    asUser(user.id, async (tx) => {
      await tx`select app.sync_due_notifications()`;
      const [c] = await tx<{ approvals: number; ready: number; responses: number }[]>`
        select
          (select count(*) from prospects where archived_at is null and approval_status in ('changes_requested')
             and (${scope.workspaceId}::uuid is null or workspace_id = ${scope.workspaceId}))::int as approvals,
          (select count(*) from prospects where archived_at is null and outreach_status = 'ready' and not do_not_contact
             and (${scope.workspaceId}::uuid is null or workspace_id = ${scope.workspaceId}))::int as ready,
          (select count(*) from responses where recorded_at > now() - interval '24 hours'
             and (${scope.workspaceId}::uuid is null or workspace_id = ${scope.workspaceId}))::int as responses`;
      return c!;
    }),
  ]);
  const nav: NavItem[] = [
    { href: "/admin", label: "Today", icon: "today", exact: true },
    { href: "/admin/import", label: "Import Research", icon: "import" },
    { href: "/admin/clients", label: "Clients", icon: "clients" },
    { href: "/admin/campaigns", label: "Campaigns", icon: "campaigns" },
    { href: "/admin/prospects", label: "Prospects", icon: "prospects" },
    { href: "/admin/batches", label: "Research Batches", icon: "batches" },
    { href: "/admin/qualification", label: "Qualification Review", icon: "qualification" },
    { href: "/admin/approvals", label: "Client Approvals", icon: "approvals", count: counts.approvals },
    { href: "/admin/outreach", label: "Outreach Desk", icon: "outreach", count: counts.ready },
    { href: "/admin/responses", label: "Responses", icon: "responses", count: counts.responses },
    { href: "/admin/meetings", label: "Meetings & Opportunities", icon: "meetings" },
    { href: "/admin/reports", label: "Reports", icon: "reports" },
  ];
  const secondary: NavItem[] = [
    { href: "/admin/headquarters", label: "Task overview", icon: "hq" },
    { href: "/admin/compliance", label: "Compliance", icon: "compliance" },
    { href: "/admin/notifications", label: "Notifications", icon: "notifications", count: unread },
    { href: "/admin/settings", label: "Settings", icon: "settings" },
  ];
  const previewLinks = scope.workspace
    ? [{ href: `/c/${scope.workspace.slug}`, label: `Preview ${scope.workspace.name} portal` }]
    : scope.workspaces.slice(0, 3).map((w) => ({ href: `/c/${w.slug}`, label: `Preview ${w.name} portal` }));
  return (
    <AppFrame
      brand={
        <div className="flex items-center justify-between gap-2">
          <Wordmark sub="ProdDock team" />
          <span className="rounded-[4px] bg-ink px-1.5 py-[1px] text-[10.5px] font-semibold uppercase tracking-wide text-white">Admin</span>
        </div>
      }
      nav={nav}
      secondaryNav={secondary}
      footer={<UserMenu name={user.fullName} role={user.isSuperAdmin ? "Super admin" : "Operations"} extra={previewLinks} />}
      topbar={
        <div className="flex items-center gap-2">
          <WorkspaceSwitcher
            current={scope.workspaceId ?? "all"}
            allLabel="All clients"
            options={scope.workspaces.map((w) => ({ value: w.id, label: w.name }))}
            onSelect={setAdminWorkspace}
          />
          <div className="hidden flex-1 sm:block">
            <SearchBox action="/admin/search" placeholder="Search prospects, contacts, batches…" />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <a href="/admin/search" className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-ink-2 hover:bg-paper-2 sm:hidden" aria-label="Search">
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            </a>
            <BellLink href="/admin/notifications" count={unread} />
          </div>
        </div>
      }
    >
      {children}
    </AppFrame>
  );
}
