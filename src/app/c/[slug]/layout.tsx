import Link from "next/link";
import { asUser } from "@/lib/db";
import { listAccessibleWorkspaces } from "@/lib/auth";
import { portal } from "@/server/portal";
import { unreadCount } from "@/server/scope";
import { AppFrame, BellLink, SearchBox, UserMenu, type NavItem } from "@/components/client/shell";
import { Wordmark } from "@/components/brand";
import { ClientWorkspaceSwitcher } from "./switcher";

export default async function ClientLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { user, ws, preview, base } = await portal(slug);
  const [unread, counts, workspaces] = await Promise.all([
    unreadCount(user.id),
    asUser(user.id, async (tx) => {
      if (!preview) await tx`select app.sync_due_notifications()`;
      const [c] = await tx<{ pending: number; drafts: number; outreach: number; conversations: number; opportunities: number; reports: number }[]>`
        select
          (select count(*) from client_prospects where workspace_id = ${ws.id} and approval_status = 'pending_approval')::int as pending,
          (select count(*) from outreach_drafts where workspace_id = ${ws.id} and status = 'submitted')::int as drafts,
          (select count(*) from client_outreach_events where workspace_id = ${ws.id})::int as outreach,
          (select count(*) from responses where workspace_id = ${ws.id})::int as conversations,
          ((select count(*) from opportunities where workspace_id = ${ws.id} and archived_at is null)
            + (select count(*) from meetings where workspace_id = ${ws.id}))::int as opportunities,
          (select count(*) from report_revisions where workspace_id = ${ws.id})::int as reports`;
      return c!;
    }),
    preview ? Promise.resolve([]) : listAccessibleWorkspaces(user.id),
  ]);

  // Modules with nothing in them yet stay out of the sidebar; their pages still exist for direct links.
  const nav: NavItem[] = [
    { href: base, label: "Overview", icon: "overview", exact: true },
    { href: `${base}/review`, label: "Review Centre", icon: "review", count: counts.pending + counts.drafts },
    { href: `${base}/prospects`, label: "All Prospects", icon: "prospects" },
    ...(counts.outreach > 0 ? [{ href: `${base}/outreach`, label: "Outreach Activity", icon: "outreach" as const }] : []),
    ...(counts.outreach + counts.conversations > 0 ? [{ href: `${base}/conversations`, label: "Conversations", icon: "responses" as const }] : []),
    ...(counts.opportunities > 0 ? [{ href: `${base}/opportunities`, label: "Opportunities & Meetings", icon: "meetings" as const }] : []),
    ...(counts.reports > 0 ? [{ href: `${base}/reports`, label: "Progress Reports", icon: "reports" as const }] : []),
    { href: `${base}/campaign`, label: "Campaign Settings", icon: "campaign" },
  ];
  const secondary: NavItem[] = [{ href: `${base}/notifications`, label: "Notifications", icon: "notifications", count: unread }];
  const roleLabel = preview ? "ProdDock staff (preview)" : ws.isReviewer ? "Reviewer" : "View only";

  return (
    <AppFrame
      brand={<Wordmark sub={ws.clientOrgName} />}
      nav={nav}
      secondaryNav={secondary}
      footer={<UserMenu name={user.fullName} role={roleLabel} extra={preview ? [{ href: "/admin", label: "Back to admin" }] : undefined} />}
      topbar={
        <div className="flex items-center gap-2">
          {workspaces.length > 1 ? (
            <ClientWorkspaceSwitcher current={ws.slug} options={workspaces.map((w) => ({ slug: w.slug, name: w.name }))} />
          ) : (
            <span className="truncate text-[13.5px] font-medium text-ink">{ws.name}</span>
          )}
          <div className="hidden flex-1 sm:block">
            <SearchBox action={`${base}/prospects`} placeholder="Search prospects…" />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Link href={`${base}/prospects`} className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-ink-2 hover:bg-paper-2 sm:hidden" aria-label="Search prospects">
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            </Link>
            <BellLink href={`${base}/notifications`} count={unread} />
          </div>
        </div>
      }
      banner={
        <>
          {preview && (
            <div className="no-print border-b border-[#d6d0c4] bg-ink px-3 py-1.5 text-center text-[12.5px] text-white sm:px-5">
              Client view preview: this is what {ws.clientOrgName} sees. Internal notes and comments are hidden and decisions are disabled.{" "}
              <Link href="/admin" className="underline underline-offset-2">Return to admin</Link>
            </div>
          )}
          {ws.isSample && (
            <div className="no-print border-b border-[#ead8ae] bg-caution-soft px-3 py-1.5 text-center text-[12.5px] text-caution sm:px-5">
              Sample workspace: every record here is development demonstration data, not real research, outreach or client decisions.
            </div>
          )}
        </>
      }
    >
      {children}
    </AppFrame>
  );
}
