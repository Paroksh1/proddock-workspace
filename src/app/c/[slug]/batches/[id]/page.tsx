import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asUser } from "@/lib/db";
import { portal, sharedComments } from "@/server/portal";
import { markBatchViewed } from "@/server/actions/batches";
import { PageHeader, Section, EmptyState, Status, StatusPill, DefinitionList, LinkButton } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { PrintButton } from "@/components/client/print-button";
import { ScoreBadge } from "@/components/dossier";
import type { Snapshot } from "@/lib/snapshot";
import { contactLabel, primaryContact, location } from "@/lib/snapshot";
import { APPROVAL_STATUS, BATCH_STATUS, OUTREACH_STATUS } from "@/lib/labels";
import { formatLongDate, formatDateTime } from "@/lib/format";
import { AssuranceSummary } from "@/components/assurance-summary";
import type { Assurance } from "@/lib/research/assurance";
import { FileText } from "lucide-react";

export const metadata: Metadata = { title: "Research batch" };

export default async function ClientBatch({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, ws, base, canDecide, preview } = await portal(slug);
  const data = await asUser(user.id, async (tx) => {
    const [b] = await tx<{ id: string; title: string; kind: string; research_date: string; published_at: string | null; status: string; summary: string | null; targeting_focus: string | null;
      observations: string | null; client_questions: string | null; client_notes: string | null; campaign_name: string; supplement_title: string | null }[]>`
      select b.id, b.title, b.kind, b.research_date, b.published_at, b.status, b.summary, b.targeting_focus, b.observations, b.client_questions, b.client_notes,
             c.name as campaign_name, s.title as supplement_title
      from batches b join campaigns c on c.id = b.campaign_id left join batches s on s.id = b.supplement_of
      where b.id = ${id} and b.workspace_id = ${ws.id} and b.published_at is not null`;
    if (!b) return null;
    const items = await tx<{ id: string; snapshot: Snapshot; approval_status: string; outreach_status: string; assurance: Assurance | null }[]>`
      select id, snapshot, approval_status, outreach_status, assurance from client_prospects where batch_id = ${id} order by organisation_name`;
    const threads = await sharedComments(tx, "batch", id);
    // RLS returns only client-facing research documents that ProdDock shared on a published batch.
    const documents = await tx<{ id: string; filename: string }[]>`
      select id, filename from attachments where batch_id = ${id} and prospect_id is null and client_visible and archived_at is null order by created_at`;
    return { b, items, threads, documents };
  });
  // RLS hides draft/ready batches from clients, so an unpublished batch is simply not found.
  if (!data) notFound();
  if (!preview) await markBatchViewed(id);
  const { b, items, threads, documents } = data;
  const reviewed = items.filter((i) => i.approval_status !== "pending_approval").length;
  const pending = items.length - reviewed;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Review Centre", href: `${base}/review` }, { label: "Batches", href: `${base}/batches` }, { label: b.title }]}
        title={b.title}
        description={`${b.campaign_name} · research date ${formatLongDate(b.research_date)}${b.published_at ? ` · published ${formatDateTime(b.published_at, ws.timezone)}` : ""}`}
        meta={<><StatusPill map={BATCH_STATUS} value={b.status} />{b.supplement_title && <span className="text-[12.5px] text-mute">Supplement to {b.supplement_title}</span>}</>}
        actions={
          <>
            <PrintButton />
            {pending > 0 && canDecide && <LinkButton href={`${base}/review?batch=${b.id}`} variant="primary">Review {pending} pending</LinkButton>}
            <LinkButton href={`${base}/review?batch=${b.id}&view=all`}>Open in Review Centre</LinkButton>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Section title="Batch summary">
            <DefinitionList
              cols={1}
              items={[
                { label: "Summary", value: b.summary },
                { label: "Targeting focus", value: b.targeting_focus },
                { label: "Key observations", value: b.observations },
                { label: "Notes", value: b.client_notes },
              ]}
            />
          </Section>
          {items.length > 0 && (
            <Section title="Research assurance" description="What was checked before these prospects were sent to you.">
              <AssuranceSummary items={items.map((i) => i.assurance)} />
              {documents.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {documents.map((d) => (
                    <li key={d.id}><a className="link inline-flex items-center gap-1.5 text-[13.5px]" href={`/api/attachments/${d.id}`}><FileText aria-hidden className="h-3.5 w-3.5" /> {d.filename}</a></li>
                  ))}
                </ul>
              )}
            </Section>
          )}
          {b.client_questions && (
            <Section title="Questions from ProdDock" className="border-[#efcdbf]" description="Answer in the batch feedback below.">
              <p className="whitespace-pre-line text-[14px]">{b.client_questions}</p>
            </Section>
          )}
          <Section title={`Prospects (${items.length})`} description={`${reviewed} of ${items.length} prospects reviewed`} bodyClassName="p-0">
            <div className="px-4 pb-1 pt-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-paper-2" role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={reviewed}>
                <div className="h-full rounded-full bg-pos" style={{ width: `${items.length ? Math.round((reviewed / items.length) * 100) : 0}%` }} />
              </div>
            </div>
            {items.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No prospects in this batch." /></div>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((i) => (
                  <li key={i.id}>
                    <Link href={`${base}/review/${i.id}?batch=${b.id}&view=all`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{i.snapshot.organisation.name}</span>
                        <span className="block truncate text-[12.5px] text-mute">{location(i.snapshot.organisation, true)} · {contactLabel(primaryContact(i.snapshot))}</span>
                      </span>
                      <ScoreBadge total={i.snapshot.score?.total} max={i.snapshot.score?.max} threshold={i.snapshot.score?.threshold} />
                      <Status map={APPROVAL_STATUS} value={i.approval_status} />
                      <span className="hidden sm:inline"><Status map={OUTREACH_STATUS} value={i.outreach_status} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
        <Section title="Batch feedback" description="General feedback on this batch, shared with ProdDock." className="lg:self-start">
          <CommentThreads threads={threads} workspaceId={ws.id} targetType="batch" targetId={b.id} tz={ws.timezone} viewerIsStaff={false} canComment={canDecide} emptyText="No feedback on this batch yet." />
        </Section>
      </div>
    </>
  );
}
