import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp } from "@/server/queries";
import { PageHeader, EmptyState, LinkButton } from "@/components/ui";
import { ymdInTz } from "@/lib/format";
import { BatchForm } from "../batch-form";

export const metadata = { title: "New batch" };

export default async function NewBatchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const scope = await getAdminScope(user);
  const { campaigns, published } = await asUser(user.id, async (tx) => ({
    campaigns: (await loadCampaignOptions(tx, scope.workspaceId)).filter((c) => c.status !== "completed"),
    published: await tx<{ id: string; title: string; campaign_id: string }[]>`
      select id, title, campaign_id from batches where published_at is not null and status <> 'archived'
        and (${scope.workspaceId}::uuid is null or workspace_id = ${scope.workspaceId}) order by research_date desc limit 100`,
  }));
  const wanted = sp(q.campaign);
  const campaign = campaigns.find((c) => c.id === wanted) ?? (campaigns.length === 1 ? campaigns[0] : undefined);
  const supplement = sp(q.supplement);
  const sup = published.find((b) => b.id === supplement);
  return (
    <>
      <PageHeader title={sup ? "New supplement batch" : "New research batch"} crumbs={[{ label: "Research Batches", href: "/admin/batches" }, { label: "New" }]}
        description="A batch groups the prospects researched for a day. It stays private until you publish it." />
      {campaigns.length === 0 ? (
        <EmptyState title="Create a campaign first." action={<LinkButton href="/admin/campaigns/new" variant="primary">New campaign</LinkButton>} />
      ) : (
        <div className="panel max-w-3xl px-5 py-5">
          <BatchForm
            campaigns={campaigns.map((c) => ({ id: c.id, label: scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}` }))}
            published_batches={published}
            initial={{
              campaignId: sup?.campaign_id ?? campaign?.id ?? "",
              title: sup ? `${sup.title} — supplement` : "",
              researchDate: ymdInTz(new Date(), campaign?.timezone ?? campaigns[0]?.timezone ?? "UTC"),
              kind: sup ? "supplement" : "daily",
              supplementOf: sup?.id ?? "",
              summary: "", targetingFocus: "", observations: "", clientQuestions: "", clientNotes: "",
            }}
          />
        </div>
      )}
    </>
  );
}
