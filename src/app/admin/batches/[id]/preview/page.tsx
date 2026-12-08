import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import type { Snapshot } from "@/lib/snapshot";
import { contactLabel, primaryContact, location } from "@/lib/snapshot";
import { PageHeader, Notice, LinkButton } from "@/components/ui";
import { DossierBody, ScoreBadge, PriorityConfidence } from "@/components/dossier";
import { formatDate } from "@/lib/format";
import { PrintButton } from "@/components/client/print-button";
import { AssuranceSummary } from "@/components/assurance-summary";
import type { Assurance } from "@/lib/research/assurance";

export const metadata = { title: "Client preview" };

export default async function BatchPreview({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const [b] = await tx<{ title: string; research_date: string; summary: string | null; targeting_focus: string | null; observations: string | null; client_questions: string | null; client_notes: string | null; status: string; campaign_name: string; workspace_name: string }[]>`
      select b.title, b.research_date, b.summary, b.targeting_focus, b.observations, b.client_questions, b.client_notes, b.status, c.name as campaign_name, w.name as workspace_name
      from batches b join campaigns c on c.id = b.campaign_id join workspaces w on w.id = b.workspace_id where b.id = ${id}`;
    if (!b) return null;
    const items = await tx<{ id: string; published: boolean; snap: Snapshot; assurance: Assurance | null }[]>`
      select p.id, p.current_version_id is not null as published,
             coalesce(v.snapshot, app.build_prospect_snapshot(p.id)) as snap,
             case when v.id is not null then v.assurance else app.version_assurance(p.id) end as assurance
      from prospects p left join prospect_versions v on v.id = p.current_version_id
      where p.batch_id = ${id} and p.archived_at is null order by p.created_at`;
    return { b, items };
  });
  if (!data) notFound();
  const { b, items } = data;
  return (
    <>
      <PageHeader crumbs={[{ label: "Research Batches", href: "/admin/batches" }, { label: b.title, href: `/admin/batches/${id}` }, { label: "Client preview" }]}
        title={`Client preview: ${b.title}`} actions={<><PrintButton /><LinkButton href={`/admin/batches/${id}`}>Back to batch</LinkButton></>} />
      <Notice tone="info" className="no-print mb-4">
        This is exactly the research the client will see{["draft", "ready"].includes(b.status) ? " when you publish" : ""}: internal notes, QA status and researcher assignments are not part of it.
      </Notice>
      <article className="space-y-5">
        <section className="panel px-5 py-5">
          <p className="eyebrow">{b.workspace_name} · {b.campaign_name}</p>
          <h2 className="mt-1 text-[18px] font-semibold">{b.title}</h2>
          <p className="text-[13px] text-mute">Research date {formatDate(b.research_date)} · {items.length} prospect{items.length === 1 ? "" : "s"}</p>
          {b.summary && <p className="mt-3 whitespace-pre-line text-[14px]">{b.summary}</p>}
          <dl className="mt-3 grid gap-3 text-[13.5px] sm:grid-cols-2">
            {b.targeting_focus && <div><dt className="text-[12px] text-mute">Targeting focus</dt><dd className="whitespace-pre-line">{b.targeting_focus}</dd></div>}
            {b.observations && <div><dt className="text-[12px] text-mute">Key observations</dt><dd className="whitespace-pre-line">{b.observations}</dd></div>}
            {b.client_questions && <div><dt className="text-[12px] text-mute">Questions for you</dt><dd className="whitespace-pre-line">{b.client_questions}</dd></div>}
            {b.client_notes && <div><dt className="text-[12px] text-mute">Notes</dt><dd className="whitespace-pre-line">{b.client_notes}</dd></div>}
          </dl>
          {items.length > 0 && (
            <div className="mt-4 rounded-[6px] border border-line px-4 py-3">
              <p className="eyebrow mb-2">Research assurance</p>
              <AssuranceSummary items={items.map((i) => i.assurance)} />
            </div>
          )}
          <table className="data-table mt-4">
            <thead><tr><th>Organisation</th><th>Project</th><th>Location</th><th>Primary contact</th><th className="text-right">Score</th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <td><a className="font-medium hover:underline" href={`#p-${i.id}`}>{i.snap.organisation.name}</a></td>
                  <td className="text-[12.5px]">{i.snap.organisation.project_name ?? "—"}</td>
                  <td className="text-[12.5px]">{location(i.snap.organisation, true)}</td>
                  <td className="text-[12.5px]">{contactLabel(primaryContact(i.snap))}</td>
                  <td className="text-right"><ScoreBadge total={i.snap.score?.total} max={i.snap.score?.max} threshold={i.snap.score?.threshold} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {items.map((i) => (
          <section key={i.id} id={`p-${i.id}`} className="panel break-before-page px-5 py-5">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-semibold">{i.snap.organisation.name}</h2>
              <PriorityConfidence s={i.snap} />
            </div>
            <DossierBody s={i.snap} />
          </section>
        ))}
      </article>
    </>
  );
}
