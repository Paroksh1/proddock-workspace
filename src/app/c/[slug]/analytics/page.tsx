import type { Metadata } from "next";
import { portal, portalCampaigns } from "@/server/portal";
import { PageHeader } from "@/components/ui";
import { AnalyticsView, type AnalyticsSP } from "@/components/analytics-view";

export const metadata: Metadata = { title: "Analytics" };

export default async function ClientAnalytics({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<AnalyticsSP> }) {
  const { slug } = await params;
  const { user, ws, base } = await portal(slug);
  const campaigns = await portalCampaigns(user.id, ws.id);
  return (
    <>
      <PageHeader crumbs={[{ label: "Overview", href: base }, { label: "Analytics" }]} title="Analytics" description="Campaign results counted from recorded activity." />
      <AnalyticsView userId={user.id} ws={ws} campaigns={campaigns} sp={await searchParams} path={`${base}/analytics`} />
    </>
  );
}
