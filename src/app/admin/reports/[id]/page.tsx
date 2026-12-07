import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { loadComments, sp } from "@/server/queries";
import { PageHeader, Section, Pill, LinkButton, TabLinks, EmptyState } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { ReportView, type RevisionData } from "@/components/report-view";
import { formatDateTime, requestTime } from "@/lib/format";
import { ReportEditor } from "./report-editor";

export const metadata = { title: "Report" };

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const [r] = await tx<{ id: string; workspace_id: string; campaign_id: string; title: string; kind: string; status: string; period_start: string; period_end: string; sections: Record<string, string | null>; current_revision: number; has_unpublished_changes: boolean; lock_version: number; campaign_name: string }[]>`
      select r.*, c.name as campaign_name from reports r join campaigns c on c.id = r.campaign_id where r.id = ${id}`;
    if (!r) return null;
    const revisions = await tx<(RevisionData & { id: string })[]>`
      select x.id, x.title, x.revision, x.kind, x.period_start, x.period_end, x.cutoff_at, x.sections, x.metrics, x.revision_note, x.published_at, pr.full_name as published_by_name
      from report_revisions x left join profiles pr on pr.id = x.published_by where x.report_id = ${id} order by x.revision desc`;
    const cutoff = new Date(Math.min(requestTime(), new Date(r.period_end).getTime())).toISOString();
    const [live] = await tx<{ m: Record<string, number | { num: number; den: number }> }[]>`
      select app.campaign_metrics(${r.workspace_id}::uuid, ${r.campaign_id}::uuid, ${new Date(r.period_start).toISOString()}::timestamptz, ${cutoff}::timestamptz, '{}'::jsonb) as m`;
    return { r, revisions, live: live!.m, comments: await loadComments(tx, "report", id) };
  });
  if (!data) notFound();
  const { r } = data;
  const ws = await getWorkspaceById(user, r.workspace_id);
  const tab = sp(q.tab) ?? "edit";
  const viewRev = Number(sp(q.rev)) || data.revisions[0]?.revision;
  const shown = data.revisions.find((x) => x.revision === viewRev);
  return (
    <>
      <PageHeader crumbs={[{ label: "Reports", href: "/admin/reports" }, { label: r.title }]} title={r.title} description={`${ws.name} · ${r.campaign_name}`}
        meta={<>{r.status === "published" ? <Pill tone="positive">Published · revision {r.current_revision}</Pill> : <Pill tone="muted">Draft</Pill>}{r.has_unpublished_changes && r.status === "published" && <Pill tone="caution">Unpublished edits</Pill>}</>}
        actions={r.current_revision > 0 ? <><LinkButton href={`/api/reports/${id}/pdf`}>Download PDF</LinkButton><LinkButton href={`/c/${ws.slug}/reports/${id}`}>Client view</LinkButton></> : undefined} />
      <TabLinks current={tab} tabs={[
        { key: "edit", label: "Edit draft", href: `/admin/reports/${id}` },
        { key: "published", label: "Published versions", count: data.revisions.length, href: `/admin/reports/${id}?tab=published` },
        { key: "discussion", label: "Discussion", count: data.comments.filter((t) => !t.root.resolved_at).length, href: `/admin/reports/${id}?tab=discussion` },
      ]} />
      {tab === "edit" && <ReportEditor report={{ id, kind: r.kind, title: r.title, lockVersion: r.lock_version, sections: r.sections ?? {}, currentRevision: r.current_revision, hasChanges: r.has_unpublished_changes }} live={data.live} canPublish={ws.canPublish} />}
      {tab === "published" && (data.revisions.length === 0 ? <EmptyState title="Not published yet." /> : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_240px]">
          <div className="panel px-5 py-5">{shown && <ReportView r={shown} tz={ws.timezone} />}</div>
          <Section title="Revisions"><ul className="space-y-1.5 text-[13px]">{data.revisions.map((x) => (
            <li key={x.id}><a className={x.revision === viewRev ? "font-semibold" : "link"} href={`/admin/reports/${id}?tab=published&rev=${x.revision}`}>Revision {x.revision}</a>
              <span className="block text-[12px] text-mute">{formatDateTime(x.published_at, ws.timezone)}</span>
              <a className="link text-[12px]" href={`/api/reports/${id}/pdf?rev=${x.revision}`}>PDF</a></li>))}</ul></Section>
        </div>
      ))}
      {tab === "discussion" && <Section title="Discussion"><CommentThreads threads={data.comments} workspaceId={r.workspace_id} targetType="report" targetId={id} tz={ws.timezone} viewerIsStaff canComment /></Section>}
    </>
  );
}
