import type { Metadata } from "next";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { getWorkspaceById } from "@/lib/auth";
import { PageHeader, Section, EmptyState } from "@/components/ui";
import { AnalyticsView, type AnalyticsSP } from "@/components/analytics-view";

export const metadata: Metadata = { title: "Analytics" };

export default async function AdminAnalytics({ searchParams }: { searchParams: Promise<AnalyticsSP> }) {
  const user = await requireStaff();
  const scope = await getAdminScope(user);
  const sp = await searchParams;
  if (!scope.workspace) {
    return (
      <>
        <PageHeader crumbs={[{ label: "Reports", href: "/admin/reports" }, { label: "Analytics" }]} title="Analytics" />
        <Section><EmptyState title="Choose a client workspace first.">Use the workspace switcher at the top of the page. Analytics are always calculated for one client at a time.</EmptyState></Section>
      </>
    );
  }
  const ws = await getWorkspaceById(user, scope.workspace.id);
  const campaigns = await asUser(user.id, (tx) => tx<{ id: string; name: string; start_date: string | null }[]>`
    select id, name, start_date from campaigns where workspace_id = ${ws.id} and archived_at is null
    order by case status when 'active' then 0 when 'paused' then 1 else 2 end, start_date desc nulls last`);
  return (
    <>
      <PageHeader crumbs={[{ label: "Reports", href: "/admin/reports" }, { label: "Analytics" }]} title={`Analytics: ${ws.name}`} description="The same calculations the client sees, from stored records only." />
      <AnalyticsView userId={user.id} ws={{ id: ws.id, timezone: ws.timezone }} campaigns={campaigns} sp={sp} path="/admin/analytics" />
    </>
  );
}
