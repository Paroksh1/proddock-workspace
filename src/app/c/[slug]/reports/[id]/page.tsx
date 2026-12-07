import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { asUser } from "@/lib/db";
import { portal, sharedComments } from "@/server/portal";
import { PageHeader, Section, Notice, buttonClass, cx } from "@/components/ui";
import { ReportView, type RevisionData } from "@/components/report-view";
import { CommentThreads } from "@/components/client/comments";
import { PrintButton } from "@/components/client/print-button";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Progress report" };

export default async function Report({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ rev?: string }> }) {
  const { slug, id } = await params;
  const { rev } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, ws, base, canDecide } = await portal(slug);
  const data = await asUser(user.id, async (tx) => {
    const revisions = await tx<(RevisionData & { published_by_name: string | null })[]>`
      select x.title, x.revision, x.kind, x.period_start, x.period_end, x.cutoff_at, x.sections, x.metrics, x.revision_note, x.published_at, pr.full_name as published_by_name
      from report_revisions x left join profiles pr on pr.id = x.published_by
      where x.report_id = ${id} and x.workspace_id = ${ws.id} order by x.revision desc`;
    if (revisions.length === 0) return null;
    const threads = await sharedComments(tx, "report", id);
    return { revisions, threads };
  });
  if (!data) notFound();
  const latest = data.revisions[0]!;
  const r = data.revisions.find((x) => x.revision === Number(rev)) ?? latest;
  const old = r.revision !== latest.revision;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Progress Reports", href: `${base}/reports` }, { label: r.title }]}
        title={r.title}
        actions={
          <>
            <PrintButton />
            <a href={`/api/reports/${id}/pdf?rev=${r.revision}`} className={buttonClass("secondary")} download>
              <Download aria-hidden className="h-4 w-4" /> Download PDF
            </a>
          </>
        }
      />
      {old && (
        <Notice tone="caution" className="mb-4" title={`You are reading revision ${r.revision}.`}>
          A newer revision was published {formatDateTime(latest.published_at, ws.timezone)}. <Link href={`${base}/reports/${id}`} className="underline">Read the latest</Link>.
        </Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="panel min-w-0 px-5 py-5 print:border-0 print:p-0">
          <ReportView r={r} tz={ws.timezone} />
        </div>
        <div className="no-print space-y-4 lg:sticky lg:top-16 lg:self-start">
          {data.revisions.length > 1 && (
            <Section title="Revisions" bodyClassName="p-0">
              <ol className="divide-y divide-line">
                {data.revisions.map((x) => (
                  <li key={x.revision}>
                    <Link href={`${base}/reports/${id}${x.revision === latest.revision ? "" : `?rev=${x.revision}`}`} className={cx("block px-4 py-2 text-[13px] hover:bg-surface-2", x.revision === r.revision && "bg-surface-2")}>
                      <span className="font-medium">Revision {x.revision}{x.revision === latest.revision && " (latest)"}</span>
                      <span className="block text-[12px] text-mute">{formatDateTime(x.published_at, ws.timezone)}</span>
                      {x.revision_note && <span className="block text-[12px] text-ink-2">{x.revision_note}</span>}
                    </Link>
                  </li>
                ))}
              </ol>
            </Section>
          )}
          <Section title="Comments on this report">
            <CommentThreads threads={data.threads} workspaceId={ws.id} targetType="report" targetId={id} tz={ws.timezone} viewerIsStaff={false} canComment={canDecide} emptyText="No comments yet." />
          </Section>
        </div>
      </div>
    </>
  );
}
