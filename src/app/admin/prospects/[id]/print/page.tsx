import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import type { Snapshot } from "@/lib/snapshot";
import { PageHeader } from "@/components/ui";
import { DossierBody, PriorityConfidence } from "@/components/dossier";
import { PrintButton } from "@/components/client/print-button";
import { formatDate } from "@/lib/format";

export default async function PrintProspect({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const [r] = await tx<{ snap: Snapshot; campaign: string; updated_at: string }[]>`
      select app.build_prospect_snapshot(p.id) as snap, c.name as campaign, p.updated_at from prospects p join campaigns c on c.id = p.campaign_id where p.id = ${id}`;
    return r ?? null;
  });
  if (!data) notFound();
  return (
    <>
      <PageHeader crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: data.snap.organisation.name, href: `/admin/prospects/${id}` }, { label: "Print" }]}
        title={data.snap.organisation.name} description={`${data.campaign} · working copy as of ${formatDate(data.updated_at)}`} actions={<PrintButton />} meta={<PriorityConfidence s={data.snap} />} />
      <article className="panel px-6 py-6"><DossierBody s={data.snap} /></article>
    </>
  );
}
