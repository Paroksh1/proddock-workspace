import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal, portalCampaigns } from "@/server/portal";
import { qs } from "@/server/queries";
import type { Snapshot } from "@/lib/snapshot";
import { contactLabel, primaryContact, location } from "@/lib/snapshot";
import { PageHeader, Section, EmptyState, Notice, TabLinks, buttonClass } from "@/components/ui";
import { VERIFICATION_STATUS, labelOf } from "@/lib/labels";
import { formatDate } from "@/lib/format";
import { ReviewTable, type ReviewRow } from "./review-table";
import { VIEWS, normaliseQueue, queueQuery } from "./queue";

export const metadata: Metadata = { title: "Review Centre" };

type SP = { view?: string; q?: string; category?: string; priority?: string; batch?: string; campaign?: string; sort?: string };

export default async function ReviewCentre({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { user, ws, base, canDecide, preview } = await portal(slug);
  const n = normaliseQueue(sp);
  const { view, sort } = n;
  const campaigns = await portalCampaigns(user.id, ws.id);
  const campaignId = campaigns.some((c) => c.id === n.campaign) ? n.campaign : null;
  const batchId = n.batch;

  const data = await asUser(user.id, async (tx) => {
    const rows = await queueQuery<{ id: string; snapshot: Snapshot; approval_status: string; version_published_at: string; current_version_number: number; batch_title: string | null }>(
      tx, ws.id, { ...sp, campaign: campaignId ?? undefined },
      "cp.id, cp.snapshot, cp.approval_status, cp.version_published_at, cp.current_version_number, b.title as batch_title",
    );
    const [counts] = await tx<Record<string, number>[]>`
      select count(*) filter (where approval_status = 'pending_approval')::int as pending,
             count(*) filter (where approval_status = 'changes_requested')::int as changes,
             count(*) filter (where approval_status = 'on_hold')::int as hold,
             count(*) filter (where approval_status in ('rejected', 'withdrawn'))::int as rejected,
             count(*) filter (where approval_status in ('approved', 'not_required'))::int as approved,
             count(*)::int as "all"
      from client_prospects where workspace_id = ${ws.id} and (${batchId}::uuid is null or batch_id = ${batchId})
        and (${campaignId}::uuid is null or campaign_id = ${campaignId})`;
    const categories = await tx<{ category: string }[]>`
      select distinct category from client_prospects where workspace_id = ${ws.id} and category is not null order by category`;
    const batches = await tx<{ id: string; title: string; total: number; reviewed: number; client_questions: string | null }[]>`
      select b.id, b.title, b.client_questions,
             (select count(*) from client_prospects cp where cp.batch_id = b.id)::int as total,
             (select count(*) from client_prospects cp where cp.batch_id = b.id and cp.approval_status <> 'pending_approval')::int as reviewed
      from batches b where b.workspace_id = ${ws.id} and b.published_at is not null and b.status <> 'archived'
      order by b.published_at desc limit 6`;
    const drafts = await tx<{ id: string; prospect_id: string; organisation_name: string; subject: string | null; recipient_name: string | null }[]>`
      select d.id, d.prospect_id, cp.organisation_name, d.subject, d.recipient_name from outreach_drafts d join client_prospects cp on cp.id = d.prospect_id
      where d.workspace_id = ${ws.id} and d.status = 'submitted' order by d.updated_at`;
    return { rows, counts: counts!, categories, batches, drafts };
  });

  const rows: ReviewRow[] = data.rows.map((r) => {
    const s = r.snapshot;
    const c = primaryContact(s);
    return {
      id: r.id,
      name: s.organisation.name,
      project: s.organisation.project_name,
      opportunity: s.research.opportunity_summary,
      location: location(s.organisation, true),
      category: s.organisation.category,
      contact: contactLabel(c),
      contactVerification: c ? labelOf(VERIFICATION_STATUS, c.verification_status) : null,
      score: s.score?.total ?? null,
      max: s.score?.max ?? null,
      threshold: s.score?.threshold ?? null,
      priority: s.priority,
      reason: s.rationale.primary_reason,
      whyNow: s.research.why_now,
      service: s.research.relevant_service,
      findings: (s.findings ?? []).map((f) => ({ statement: f.statement, basis: f.basis })),
      submitted: r.version_published_at,
      status: r.approval_status,
      batch: r.batch_title,
      revised: r.current_version_number > 1,
    };
  });

  const base_qs = { q: sp.q, category: sp.category, priority: sp.priority, batch: batchId, campaign: campaignId, sort: sp.sort };
  const batch = batchId ? data.batches.find((b) => b.id === batchId) : null;
  const reviewed = data.counts.all - data.counts.pending;
  const filtered = !!(sp.q || sp.category || sp.priority || batchId || campaignId);

  return (
    <>
      <PageHeader
        title="Review Centre"
        description="Research published by ProdDock for your decision. Nothing is approved until you approve it: a high score or simply opening a prospect never counts as approval."
      />
      {!canDecide && (
        <Notice tone="info" className="mb-4">
          {preview ? "Staff preview: decisions are recorded by client reviewers only." : "You have view-only access to this workspace. A reviewer on your team records decisions."}
        </Notice>
      )}

      {data.drafts.length > 0 && (
        <Section title="Email drafts awaiting your approval" className="mb-5 border-[#efcdbf]" bodyClassName="p-0">
          <ul className="divide-y divide-line">
            {data.drafts.map((d) => (
              <li key={d.id}>
                <Link href={`${base}/prospects/${d.prospect_id}#outreach`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 hover:bg-surface-2">
                  <span className="text-[13.5px]"><span className="font-medium">{d.organisation_name}</span>{d.subject && <span className="text-mute"> · {d.subject}</span>}</span>
                  <span className="text-[12.5px] text-mute">Review draft →</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data.batches.length > 0 && (
        <div className="mb-1.5 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold">Latest batches</h2>
          <Link href={`${base}/batches`} className="text-[12.5px] text-mute hover:text-ink">All batches →</Link>
        </div>
      )}
      {data.batches.length > 0 && (
        <div className="mb-5 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {data.batches.slice(0, 3).map((b) => (
            <Link key={b.id} href={`${base}/batches/${b.id}`} className="panel block px-4 py-3 hover:bg-surface-2">
              <p className="truncate text-[13.5px] font-medium">{b.title}</p>
              <p className="tabular mt-0.5 text-[12.5px] text-mute">{b.reviewed} of {b.total} prospects reviewed{b.client_questions ? " · questions for you" : ""}</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper-2">
                <div className="h-full rounded-full bg-pos" style={{ width: `${b.total ? Math.round((b.reviewed / b.total) * 100) : 0}%` }} />
              </div>
            </Link>
          ))}
        </div>
      )}

      <TabLinks
        current={view}
        tabs={Object.entries(VIEWS).map(([k, v]) => ({ key: k, label: v.label, href: `${base}/review${qs(base_qs, { view: k })}`, count: data.counts[k] }))}
      />

      <Section bodyClassName="p-0">
        <form method="get" className="no-print flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
          <input type="hidden" name="view" value={view} />
          {batchId && <input type="hidden" name="batch" value={batchId} />}
          <label className="flex min-w-[200px] flex-1 flex-col gap-1">
            <span className="text-[11.5px] text-mute">Search</span>
            <input name="q" defaultValue={sp.q} placeholder="Organisation, project, city…" className="field h-8 py-0 text-[13px]" />
          </label>
          {campaigns.length > 1 && (
            <Select name="campaign" label="Campaign" value={campaignId ?? ""} options={campaigns.map((c) => ({ value: c.id, label: c.name }))} />
          )}
          <Select name="category" label="Category" value={sp.category} options={data.categories.map((c) => ({ value: c.category, label: c.category }))} />
          <Select name="priority" label="Priority" value={sp.priority} options={[{ value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }]} />
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">Sort</span>
            <select name="sort" defaultValue={sort} className="field h-8 w-auto py-0 text-[13px]">
              <option value="submitted">Oldest first</option>
              <option value="newest">Newest first</option>
              <option value="score">Highest score</option>
              <option value="priority">Priority</option>
              <option value="name">Organisation A–Z</option>
            </select>
          </label>
          <button className={buttonClass("secondary", "sm", "h-8")}>Apply</button>
          {filtered && <Link href={`${base}/review?view=${view}`} className="h-8 px-1 text-[13px] leading-8 text-mute hover:text-ink">Clear</Link>}
        </form>
        {batch && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12.5px]">
            <span>Showing <Link href={`${base}/batches/${batch.id}`} className="font-medium hover:underline">{batch.title}</Link></span>
            <span className="tabular text-mute">{reviewed} of {data.counts.all} prospects reviewed</span>
          </div>
        )}
        {!batch && data.counts.all > 0 && (
          <div className="border-b border-line px-4 py-2 text-[12.5px] text-mute">
            <span className="tabular">{reviewed} of {data.counts.all} prospects reviewed</span>
          </div>
        )}
        {rows.length === 0 ? (
          <div className="px-4">
            <EmptyState title={view === "pending" && !filtered ? "Nothing is waiting for your decision." : "No prospects match."}>
              {view === "pending" && !filtered ? `When ProdDock publishes new research, it will appear here. Last checked ${formatDate(new Date(), ws.timezone)}.` : "Try another view or clear the filters."}
            </EmptyState>
          </div>
        ) : (
          <ReviewTable rows={rows} base={base} canDecide={canDecide} tz={ws.timezone} queue={qs({ ...base_qs, view })} />
        )}
      </Section>
    </>
  );
}

function Select({ name, label, value, options }: { name: string; label: string; value?: string; options: { value: string; label: string }[] }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11.5px] text-mute">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field h-8 w-auto min-w-[120px] py-0 text-[13px]">
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}
