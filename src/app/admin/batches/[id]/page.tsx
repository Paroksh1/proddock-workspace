import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { loadComments, sp } from "@/server/queries";
import { PageHeader, Section, StatusPill, LinkButton, Notice, SampleBadge, EmptyState, TabLinks } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { BATCH_STATUS, DECISION, REJECTION_REASONS, labelOf } from "@/lib/labels";
import { formatDate, formatDateTime } from "@/lib/format";
import { BatchForm } from "../batch-form";
import { PageHelp } from "@/components/page-help";
import { BatchActions, AddToBatch } from "./batch-actions";
import { BatchReviewTable, type BatchRow } from "./batch-review";
import { ISSUE_LABEL } from "@/lib/batch-issues";

function countIssues(rows: BatchRow[]) {
  const out: Record<string, number> = {};
  for (const r of rows) for (const i of r.issues) out[i] = (out[i] ?? 0) + 1;
  return out;
}

export const metadata = { title: "Batch" };

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab = sp(q.tab) ?? "prospects";
  const data = await asUser(user.id, async (tx) => {
    const [b] = await tx<Record<string, never>[]>`
      select b.*, c.name as campaign_name, c.approval_required, w.name as workspace_name, w.slug, pb.full_name as published_by_name, s.title as supplement_title
      from batches b join campaigns c on c.id = b.campaign_id join workspaces w on w.id = b.workspace_id
      left join profiles pb on pb.id = b.published_by left join batches s on s.id = b.supplement_of where b.id = ${id}`;
    if (!b) return null;
    const prospects = await tx<BatchRow[]>`
      select p.id, p.organisation_name, p.project_name, p.research_status, p.approval_status, p.score_total, p.score_max, p.score_threshold,
        p.current_version_id, p.has_unpublished_changes,
        (select coalesce(pc.full_name, pc.job_title) from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact,
        array_remove(array[
          case when p.research_status in ('draft','in_progress') then 'draft' end,
          case when not exists (select 1 from prospect_contacts pc where pc.prospect_id = p.id) then 'no_contact' end,
          case when p.relevance is null and p.opportunity_summary is null then 'no_reason' end,
          case when not exists (select 1 from prospect_evidence e where e.prospect_id = p.id) then 'no_sources' end,
          case when exists (select 1 from prospect_contacts pc where pc.prospect_id = p.id and pc.email is not null
                              and pc.verification_status not in ('verified_externally', 'role_based')) then 'unverified_email' end,
          case when exists (select 1 from prospects o where o.workspace_id = p.workspace_id and o.id <> p.id and o.archived_at is null
                              and (o.normalized_name = p.normalized_name
                                   or (p.website is not null and app.domain_of(o.website) = app.domain_of(p.website)))) then 'duplicate' end,
          case when exists (select 1 from app.matching_exclusions(p.workspace_id, p.campaign_id, p.organisation_name, p.website,
                              array(select pc.email from prospect_contacts pc where pc.prospect_id = p.id and pc.email is not null))) then 'excluded' end,
          case when p.score_threshold is not null and p.score_total is not null and p.score_total < p.score_threshold then 'below_threshold' end,
          case when exists (select 1 from prospect_internal i where i.prospect_id = p.id and (i.qa_status = 'needs_work' or nullif(trim(i.info_required), '') is not null)) then 'concerns' end
        ], null) as issues
      from prospects p where p.batch_id = ${id} and p.archived_at is null order by p.created_at`;
    const [tpl] = await tx<{ max_score: number | null }[]>`
      select t.max_score from campaigns c left join scorecard_templates t on t.id = c.scorecard_template_id where c.id = ${b.campaign_id}`;
    const available = await tx<{ id: string; organisation_name: string; research_status: string }[]>`
      select id, organisation_name, research_status from prospects
      where campaign_id = ${b.campaign_id} and batch_id is null and archived_at is null and current_version_id is null order by updated_at desc limit 200`;
    const decisions = await tx<{ id: string; organisation_name: string; decision: string; reason_code: string | null; comment: string | null; decided_at: string; by: string | null; prospect_id: string }[]>`
      select d.id, p.organisation_name, d.decision, d.reason_code, d.comment, d.decided_at, pr.full_name as by, d.prospect_id
      from approval_decisions d join prospects p on p.id = d.prospect_id left join profiles pr on pr.id = d.decided_by
      where p.batch_id = ${id} and d.decision not in ('submitted', 'not_required') order by d.decided_at desc`;
    const comments = await loadComments(tx, "batch", id);
    return { b, prospects, available, decisions, comments, scoreMax: tpl?.max_score == null ? null : Number(tpl.max_score) };
  });
  if (!data) notFound();
  const { b } = data;
  const ws = await getWorkspaceById(user, b.workspace_id);
  const draft = ["draft", "ready"].includes(b.status);
  const decided = data.prospects.filter((p) => p.current_version_id && p.approval_status !== "pending_approval").length;
  const publishable = data.prospects.filter((p) => !p.current_version_id);
  const blocking = publishable.filter((p) => ["draft", "in_progress"].includes(p.research_status)).length;
  const issueCounts = countIssues(publishable);

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Research Batches", href: "/admin/batches" }, { label: b.title }]}
        title={b.title}
        description={`${b.workspace_name} · ${b.campaign_name} · research date ${formatDate(b.research_date)}${b.supplement_title ? ` · supplement to ${b.supplement_title}` : ""}`}
        meta={<><StatusPill map={BATCH_STATUS} value={b.status} />{b.is_sample && <SampleBadge />}
          {b.published_at && <span className="text-[12.5px] text-mute">Published {formatDateTime(b.published_at, ws.timezone)}{b.published_by_name ? ` by ${b.published_by_name}` : ""}</span>}
          {b.first_viewed_at && <span className="text-[12.5px] text-mute">· first opened by the client {formatDateTime(b.first_viewed_at, ws.timezone)}</span>}</>}
        actions={
          <>
            <LinkButton href={`/admin/batches/${id}/preview`}>{draft ? "Preview client view" : "View as client"}</LinkButton>
            {!draft && b.status !== "archived" && <LinkButton href={`/admin/batches/new?supplement=${id}`}>Add supplement</LinkButton>}
            {draft && <LinkButton href={`/admin/prospects/new?campaign=${b.campaign_id}&batch=${id}`} variant="primary">Add prospect</LinkButton>}
          </>
        }
      />
      {draft && (
        <PageHelp
          purpose="check this batch, fix anything flagged, then publish it to the client in one step."
          todo="Work through the flags in the Check column (Edit fixes most of them in place). Drafts must be marked ready. Then press Publish."
          client="Nothing until you publish. Then every prospect here appears in the client's Research Batches with one grouped notification. Internal notes never appear."
          visibility="draft"
        />
      )}
      {draft && publishable.length > 0 && Object.keys(issueCounts).length > 0 && (
        <Notice tone={blocking > 0 ? "caution" : "info"} className="mb-4" title="Before publishing">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(issueCounts).map(([k, n]) => <li key={k}>{n} × {(ISSUE_LABEL[k]?.label ?? k).toLowerCase()}{k === "draft" ? " (blocks publishing)" : ""}</li>)}
          </ul>
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <TabLinks current={tab} tabs={[
            { key: "prospects", label: "Prospects", count: data.prospects.length, href: `/admin/batches/${id}` },
            { key: "feedback", label: "Client feedback", count: data.decisions.length + data.comments.filter((t) => !t.root.resolved_at).length, href: `/admin/batches/${id}?tab=feedback` },
            { key: "details", label: "Details", href: `/admin/batches/${id}?tab=details` },
          ]} />
          {tab === "prospects" && (
            <Section bodyClassName="p-0">
              {data.prospects.length === 0 ? (
                <div className="px-4"><EmptyState title="No prospects in this batch yet." /></div>
              ) : (
                <BatchReviewTable rows={data.prospects} draft={draft}
                  campaign={{ id: b.campaign_id, name: b.campaign_name, workspaceId: b.workspace_id, workspaceName: b.workspace_name, scoreMax: data.scoreMax }} />
              )}
              {draft && data.available.length > 0 && <div className="border-t border-line px-4 py-3"><AddToBatch batchId={id} available={data.available} /></div>}
            </Section>
          )}
          {tab === "feedback" && (
            <div className="space-y-4">
              <Section title="Decisions on this batch">
                {data.decisions.length === 0 ? <EmptyState compact title="No client decisions yet." /> : (
                  <ol className="space-y-2 text-[13px]">
                    {data.decisions.map((d) => (
                      <li key={d.id}>
                        <span className="font-medium"><Link href={`/admin/prospects/${d.prospect_id}?tab=history`} className="hover:underline">{d.organisation_name}</Link></span>{" "}
                        <StatusPill map={DECISION} value={d.decision} /> <span className="text-mute">{formatDateTime(d.decided_at, ws.timezone)}{d.by ? ` · ${d.by}` : ""}</span>
                        {d.reason_code && <span className="block text-ink-2">Reason: {labelOf(REJECTION_REASONS, d.reason_code)}</span>}
                        {d.comment && <span className="block whitespace-pre-line text-ink-2">“{d.comment}”</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              <Section title="Batch discussion">
                <CommentThreads threads={data.comments} workspaceId={b.workspace_id} targetType="batch" targetId={id} tz={ws.timezone} viewerIsStaff canComment />
              </Section>
            </div>
          )}
          {tab === "details" && (
            <div className="panel px-5 py-5">
              <BatchForm published={!draft} published_batches={[]} campaigns={[{ id: b.campaign_id, label: b.campaign_name }]}
                initial={{ id, lockVersion: b.lock_version, campaignId: b.campaign_id, title: b.title, researchDate: b.research_date, kind: b.kind, supplementOf: b.supplement_of ?? "",
                  summary: b.summary ?? "", targetingFocus: b.targeting_focus ?? "", observations: b.observations ?? "", clientQuestions: b.client_questions ?? "", clientNotes: b.client_notes ?? "" }} />
            </div>
          )}
        </div>
        <aside className="space-y-4">
          <Section title="Review progress">
            <p className="tabular text-[22px] font-semibold">{decided}/{data.prospects.filter((p) => p.current_version_id).length || data.prospects.length}</p>
            <p className="text-[12.5px] text-mute">{b.published_at ? "prospects decided by the client" : "Not published yet"}</p>
            {b.approval_required ? null : <p className="mt-2 text-[12px] text-faint">This campaign does not require approval; the client can still comment or hold.</p>}
          </Section>
          <BatchActions id={id} status={b.status} canPublish={ws.canPublish} canDelete={ws.canDelete} publishableCount={publishable.length} blocking={blocking}
            flagged={publishable.filter((p) => p.issues.some((i) => i !== "draft")).length} />
          {(b.summary || b.client_questions) && (
            <Section title="Shown to the client">
              {b.summary && <p className="whitespace-pre-line text-[13px]">{b.summary}</p>}
              {b.client_questions && <p className="mt-2 whitespace-pre-line text-[13px] text-mute">Questions: {b.client_questions}</p>}
            </Section>
          )}
        </aside>
      </div>
    </>
  );
}
