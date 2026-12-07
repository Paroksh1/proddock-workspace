import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { sp } from "@/server/queries";
import { PageHeader, EmptyState, LinkButton } from "@/components/ui";
import { loadFormOptions, loadProspectValues } from "../form-data";
import { ProspectForm } from "../prospect-form";
import { emptyValues } from "../form-model";
import { QuickProspectForm } from "@/components/admin/quick-prospect-form";
import { PageHelp } from "@/components/page-help";

export const metadata = { title: "Add prospect" };

export default async function NewProspectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const params = await searchParams;
  const scope = await getAdminScope(user);
  const from = sp(params.from);
  const { opts, copy } = await asUser(user.id, async (tx) => ({
    opts: await loadFormOptions(tx, scope.workspaceId),
    copy: from && /^[0-9a-f-]{36}$/i.test(from) ? await loadProspectValues(tx, from, true) : null,
  }));
  if (opts.campaigns.length === 0) {
    return (
      <>
        <PageHeader title="Add prospect" crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: "Add" }]} />
        <EmptyState title="Create a campaign first." action={<LinkButton href="/admin/campaigns/new" variant="primary">New campaign</LinkButton>}>
          Every prospect belongs to a client campaign. {scope.workspace ? `There is no active campaign in ${scope.workspace.name}.` : ""}
        </EmptyState>
      </>
    );
  }
  const wanted = sp(params.campaign);
  const campaign = opts.campaigns.find((c) => c.id === (copy?.campaignId ?? wanted)) ?? (opts.campaigns.length === 1 ? opts.campaigns[0] : undefined);
  const batch = sp(params.batch);
  if (!copy && sp(params.full) !== "1") {
    return (
      <>
        <PageHeader
          title="Quick add prospect"
          description="The essentials only. Organisation name and campaign are required; everything else can be added now or later."
          crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: "Quick add" }]}
          actions={<LinkButton href="/admin/import">Import many at once</LinkButton>}
        />
        <PageHelp
          purpose="add one researched prospect in under a minute."
          todo="Fill what you have and save. It goes into today's draft batch for this campaign; use Save and add another to keep going."
          client="Nothing until the batch is published. Then the client sees the research fields; the short note stays private."
          visibility="draft"
        />
        <div className="panel max-w-4xl p-5">
          <QuickProspectForm
            campaigns={opts.campaigns.map((c) => ({ id: c.id, name: c.name, workspaceId: c.workspace_id, workspaceName: c.workspace_name, scoreMax: c.template ? Number(c.template.max_score) : null }))}
            batches={opts.batches}
            initialCampaignId={campaign?.id ?? null}
            initial={batch && opts.batches.some((b) => b.id === batch) ? { batch } : undefined}
            advancedHref={`/admin/prospects/new?full=1${campaign ? `&campaign=${campaign.id}` : ""}`}
          />
        </div>
      </>
    );
  }
  const initial = copy ?? emptyValues(campaign, batch && opts.batches.some((b) => b.id === batch && b.campaign_id === campaign?.id) ? batch : "");
  return (
    <>
      <PageHeader
        title={copy ? "Duplicate prospect" : "Add prospect"}
        description={copy ? "A copy of the research with contacts and sources. Notes, batch and review state are not copied. Rename it before saving." : "Fill in what you know. Only the organisation name and campaign are required; save as a draft at any point."}
        crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: copy ? "Duplicate" : "Add" }]}
      />
      <ProspectForm key={`${campaign?.id}:${sp(params.added) ?? ""}`} initial={initial} opts={opts} mode={copy ? "copy" : "new"} meta={{ updatedAt: new Date(0).toISOString(), published: false, batchLocked: false, addedName: sp(params.added) }} />
    </>
  );
}
