import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { asUser } from "@/lib/db";
import { portal, sharedComments } from "@/server/portal";
import { qs } from "@/server/queries";
import type { Snapshot } from "@/lib/snapshot";
import { PageHeader, Section, Status, StatusPill, Pill, Notice, EmptyState, buttonClass, cx } from "@/components/ui";
import { DossierBody, ScoreBadge, PriorityConfidence } from "@/components/dossier";
import { CommentThreads } from "@/components/client/comments";
import { PrintButton } from "@/components/client/print-button";
import { APPROVAL_STATUS, OUTREACH_STATUS, OUTCOME, DECISION, REJECTION_REASONS, OUTREACH_KIND, RESPONSE_CATEGORY, labelOf } from "@/lib/labels";
import { formatDate, formatDateTime, formatLongDate } from "@/lib/format";
import { DecisionPanel } from "./review/decision";
import { DraftDecision } from "./prospects/draft-decision";
import { queueQuery, VIEWS, normaliseQueue, type QueueParams } from "./review/queue";

type SP = QueueParams & { version?: string };

export async function ClientDossier({ slug, id, sp, mode }: { slug: string; id: string; sp: SP; mode: "review" | "prospects" }) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, ws, base, canDecide, preview } = await portal(slug);
  const tz = ws.timezone;
  const data = await asUser(user.id, async (tx) => {
    const [p] = await tx<{ id: string; snapshot: Snapshot; approval_status: string; outreach_status: string; outcome: string; do_not_contact: boolean;
      hold_revisit_on: string | null; current_version_number: number; version_published_at: string; version_kind: string; first_published_at: string;
      next_follow_up_on: string | null; batch_id: string | null; is_sample: boolean; campaign_id: string }[]>`
      select id, snapshot, approval_status, outreach_status, outcome, do_not_contact, hold_revisit_on, current_version_number, version_published_at,
             version_kind, first_published_at, next_follow_up_on, batch_id, is_sample, campaign_id
      from client_prospects where id = ${id} and workspace_id = ${ws.id}`;
    if (!p) return null;
    const versions = await tx<{ version_number: number; kind: string; material_change: boolean; change_summary: string | null; published_at: string; snapshot?: Snapshot }[]>`
      select version_number, kind, material_change, change_summary, published_at from prospect_versions where prospect_id = ${id} order by version_number desc`;
    const wanted = Number(sp.version);
    let shown: { version_number: number; snapshot: Snapshot; published_at: string } | null = null;
    if (wanted && wanted !== p.current_version_number) {
      const [v] = await tx<{ version_number: number; snapshot: Snapshot; published_at: string }[]>`
        select version_number, snapshot, published_at from prospect_versions where prospect_id = ${id} and version_number = ${wanted}`;
      shown = v ?? null;
    }
    const decisions = await tx<{ id: string; decision: string; reason_code: string | null; comment: string | null; revisit_on: string | null; decided_at: string; name: string | null; is_staff: boolean | null; version_number: number | null }[]>`
      select d.id, d.decision, d.reason_code, d.comment, d.revisit_on, d.decided_at, pr.full_name as name,
             pr.global_role <> 'client' as is_staff, v.version_number
      from approval_decisions d left join profiles pr on pr.id = d.decided_by left join prospect_versions v on v.id = d.version_id
      where d.prospect_id = ${id} order by d.decided_at desc`;
    const drafts = await tx<{ id: string; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string; version: number; status: string; client_feedback: string | null; decided_at: string | null }[]>`
      select id, recipient_name, recipient_email, sender_email, subject, body, version, status, client_feedback, decided_at
      from outreach_drafts where prospect_id = ${id} and status in ('submitted', 'approved', 'changes_requested', 'used') order by version desc`;
    const events = await tx<{ id: string; kind: string; follow_up_number: number | null; recipient_name: string | null; subject: string | null; occurred_at: string; next_follow_up_on: string | null }[]>`
      select id, kind, follow_up_number, recipient_name, subject, occurred_at, next_follow_up_on from client_outreach_events
      where prospect_id = ${id} order by occurred_at desc`;
    const [resp] = await tx<{ n: number; last_category: string | null }[]>`
      select count(*)::int as n, (array_agg(category order by received_at desc))[1] as last_category from responses where prospect_id = ${id}`;
    const batch = p.batch_id ? (await tx<{ id: string; title: string }[]>`select id, title from batches where id = ${p.batch_id}`)[0] ?? null : null;
    const threads = await sharedComments(tx, "prospect", id);
    let nav: { prev: string | null; next: string | null; pos: number; total: number } | null = null;
    if (mode === "review") {
      const ids = (await queueQuery<{ id: string }>(tx, ws.id, sp, "cp.id", 1000)).map((r) => r.id);
      const i = ids.indexOf(id);
      nav = { prev: i > 0 ? ids[i - 1]! : null, next: i >= 0 && i < ids.length - 1 ? ids[i + 1]! : null, pos: i + 1, total: ids.length };
    }
    return { p, versions, shown, decisions, drafts, events, resp: resp!, batch, threads, nav };
  });
  if (!data) notFound();
  const { p, versions, shown, decisions, drafts, events, resp, batch, threads, nav } = data;
  const s = shown?.snapshot ?? p.snapshot;
  const n = normaliseQueue(sp);
  const queueQs = qs({ view: n.view, q: n.q, category: n.category, priority: n.priority, batch: n.batch, campaign: n.campaign, sort: sp.sort });
  const listHref = mode === "review" ? `${base}/review${queueQs}` : `${base}/prospects`;
  const nextHref = nav?.next ? `${base}/review/${nav.next}${queueQs}` : null;
  const lastChange = versions[0];
  const self = `${base}/${mode === "review" ? "review" : "prospects"}/${p.id}`;
  const versionHref = (v: number | null) =>
    mode === "review" ? `${self}${qs({ view: n.view, q: n.q, category: n.category, priority: n.priority, batch: n.batch, campaign: n.campaign, sort: sp.sort, version: v ? String(v) : null })}` : `${self}${v ? `?version=${v}` : ""}`;

  return (
    <>
      <PageHeader
        crumbs={[
          mode === "review" ? { label: "Review Centre", href: listHref } : { label: "All Prospects", href: listHref },
          ...(batch ? [{ label: batch.title, href: `${base}/batches/${batch.id}` }] : []),
          { label: s.organisation.name },
        ]}
        title={s.organisation.name}
        description={s.organisation.project_name ?? undefined}
        meta={
          <>
            <Status map={APPROVAL_STATUS} value={p.approval_status} />
            <Status map={OUTREACH_STATUS} value={p.outreach_status} />
            {p.outcome !== "not_established" && <StatusPill map={OUTCOME} value={p.outcome} />}
            {p.do_not_contact && <Pill tone="negative">Do not contact</Pill>}
            <PriorityConfidence s={s} />
            {p.is_sample && <Pill tone="caution">Sample data</Pill>}
          </>
        }
        actions={
          <>
            {nav && (
              <span className="inline-flex items-center gap-1">
                <span className="tabular mr-1 text-[12.5px] text-mute">{nav.pos > 0 ? `${nav.pos} of ${nav.total}` : VIEWS[n.view]?.label}</span>
                {nav.prev ? <Link href={`${base}/review/${nav.prev}${queueQs}`} className={buttonClass("secondary", "sm")} aria-label="Previous prospect"><ChevronLeft className="h-4 w-4" /></Link> : <span className={buttonClass("secondary", "sm", "opacity-40")} aria-hidden><ChevronLeft className="h-4 w-4" /></span>}
                {nav.next ? <Link href={nextHref!} className={buttonClass("secondary", "sm")} aria-label="Next prospect"><ChevronRight className="h-4 w-4" /></Link> : <span className={buttonClass("secondary", "sm", "opacity-40")} aria-hidden><ChevronRight className="h-4 w-4" /></span>}
              </span>
            )}
            <PrintButton />
          </>
        }
      />

      {shown && (
        <Notice tone="caution" className="mb-4" title={`You are viewing version ${shown.version_number}, published ${formatDateTime(shown.published_at, tz)}.`}>
          The current version is {p.current_version_number}. <Link href={versionHref(null)} className="underline">View the current version</Link>.
        </Notice>
      )}
      {!shown && p.current_version_number > 1 && lastChange?.change_summary && (
        <Notice tone="info" className="mb-4" title={lastChange.kind === "minor_correction" ? "Minor correction" : "Revised research"}>
          {lastChange.change_summary}
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <DossierBody s={s} attachmentHref={(aid) => `/api/attachments/${aid}`} />

          <Section title="Outreach" id="outreach" description="Emails are sent by ProdDock from its own mail client and recorded here manually.">
            {drafts.length === 0 && events.length === 0 ? (
              <EmptyState compact title="No outreach yet.">
                {p.approval_status === "approved" || p.approval_status === "not_required" ? "ProdDock will record outreach here once it has been sent." : "Outreach starts only after you approve this prospect."}
              </EmptyState>
            ) : (
              <div className="space-y-4">
                {drafts.map((d) => (
                  <article key={d.id} className={cx("rounded-[8px] border px-4 py-3", d.status === "submitted" ? "border-[#efcdbf] bg-accent-soft/30" : "border-line")}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[12.5px] text-mute">Proposed email · version {d.version}</p>
                      <Pill tone={d.status === "submitted" ? "accent" : d.status === "approved" || d.status === "used" ? "positive" : "caution"}>
                        {{ submitted: "Awaiting your approval", approved: "Approved", changes_requested: "Changes requested", used: "Approved and used" }[d.status] ?? d.status}
                      </Pill>
                    </div>
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[90px_1fr]">
                      <dt className="text-mute">To</dt><dd>{[d.recipient_name, d.recipient_email && `<${d.recipient_email}>`].filter(Boolean).join(" ") || "—"}</dd>
                      {d.sender_email && <><dt className="text-mute">From</dt><dd>{d.sender_email}</dd></>}
                      <dt className="text-mute">Subject</dt><dd className="font-medium">{d.subject ?? "—"}</dd>
                    </dl>
                    <p className="mt-2 whitespace-pre-line rounded-[6px] bg-surface px-3 py-2.5 text-[13.5px] leading-relaxed">{d.body}</p>
                    {d.client_feedback && <p className="mt-2 text-[13px]"><span className="text-mute">Your feedback: </span>{d.client_feedback}</p>}
                    {d.status === "submitted" && canDecide && <DraftDecision draftId={d.id} />}
                    {d.status === "submitted" && !canDecide && <p className="mt-2 text-[12.5px] text-mute">A client reviewer will approve or comment on this draft.</p>}
                  </article>
                ))}
                {events.length > 0 && (
                  <div>
                    <h3 className="mb-1.5 text-[13px] font-semibold">Recorded activity</h3>
                    <ol className="space-y-1.5">
                      {events.map((e) => (
                        <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                          <span className="tabular w-[132px] shrink-0 text-[12.5px] text-mute">{formatDateTime(e.occurred_at, tz)}</span>
                          <span className="font-medium">{labelOf(OUTREACH_KIND, e.kind)}{e.kind === "follow_up" && e.follow_up_number ? ` ${e.follow_up_number}` : ""}</span>
                          {e.recipient_name && <span className="text-mute">to {e.recipient_name}</span>}
                          {e.subject && <span className="truncate text-mute">· {e.subject}</span>}
                        </li>
                      ))}
                    </ol>
                    {p.next_follow_up_on && <p className="mt-2 text-[12.5px] text-mute">Next planned follow-up: {formatLongDate(p.next_follow_up_on)} (planned by ProdDock, sent manually).</p>}
                  </div>
                )}
                {(events.length > 0 || resp.n > 0) && (
                  <Link href={`${base}/conversations/${p.id}`} className="link inline-block text-[13px]">
                    Read the full conversation{resp.n > 0 ? ` (${resp.n} ${resp.n === 1 ? "reply" : "replies"}, latest: ${labelOf(RESPONSE_CATEGORY, resp.last_category)})` : ""} →
                  </Link>
                )}
              </div>
            )}
          </Section>

          <Section title="Discussion" description="Shared with ProdDock. Internal ProdDock notes are never shown here.">
            <CommentThreads threads={threads} workspaceId={ws.id} targetType="prospect" targetId={p.id} tz={tz} viewerIsStaff={false} canComment={canDecide} emptyText={canDecide ? "No comments yet. Ask ProdDock a question or leave feedback." : "No comments yet."} />
          </Section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-16 lg:self-start">
          <Section title="Your decision">
            <div className="mb-3 flex items-center justify-between gap-2">
              <Status map={APPROVAL_STATUS} value={p.approval_status} />
              {s.score && <ScoreBadge total={s.score.total} max={s.score.max} threshold={s.score.threshold} />}
            </div>
            {p.approval_status === "on_hold" && p.hold_revisit_on && <p className="mb-2 text-[12.5px] text-mute">Revisit on {formatLongDate(p.hold_revisit_on)}.</p>}
            {shown ? (
              <p className="text-[13px] text-mute">Decisions apply to the current version.</p>
            ) : canDecide ? (
              <DecisionPanel prospectId={p.id} name={s.organisation.name} status={p.approval_status} nextHref={mode === "review" ? nextHref : null} />
            ) : (
              <p className="text-[13px] text-mute">{preview ? "Staff preview: decisions are disabled." : "View-only access: a reviewer on your team records decisions."}</p>
            )}
            {p.approval_status === "changes_requested" && <p className="mt-2 text-[12.5px] text-mute">ProdDock is revising this research. You will be notified when the revised version is ready.</p>}
          </Section>

          <Section title="Decision history" bodyClassName="p-0">
            {decisions.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No decisions yet." /></div>
            ) : (
              <ol className="divide-y divide-line">
                {decisions.map((d) => (
                  <li key={d.id} className="px-4 py-2.5 text-[13px]">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <StatusPill map={DECISION} value={d.decision} />
                      {d.version_number && <span className="text-[12px] text-faint">v{d.version_number}</span>}
                    </p>
                    <p className="mt-1 text-[12px] text-mute">{d.is_staff === false ? d.name ?? "Client" : d.name ? `${d.name} · ProdDock` : "ProdDock"} · {formatDateTime(d.decided_at, tz)}</p>
                    {d.reason_code && <p className="mt-1">Reason: {labelOf(REJECTION_REASONS, d.reason_code)}</p>}
                    {d.revisit_on && <p className="mt-1">Revisit {formatDate(d.revisit_on)}</p>}
                    {d.comment && <p className="mt-1 whitespace-pre-line text-ink-2">{d.comment}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title="Versions" bodyClassName="p-0">
            <ol className="divide-y divide-line">
              {versions.map((v) => {
                const current = v.version_number === p.current_version_number;
                const active = (shown?.version_number ?? p.current_version_number) === v.version_number;
                return (
                  <li key={v.version_number} className={cx("px-4 py-2 text-[13px]", active && "bg-surface-2")}>
                    <div className="flex items-center justify-between gap-2">
                      <Link href={versionHref(current ? null : v.version_number)} className="font-medium hover:underline">
                        Version {v.version_number}{current && " (current)"}
                      </Link>
                      <span className="text-[12px] text-mute">{formatDate(v.published_at, tz)}</span>
                    </div>
                    <p className="text-[12px] text-mute">
                      {v.kind === "initial" ? "First published" : v.kind === "minor_correction" ? "Minor correction" : v.material_change ? "Revision: needs renewed approval" : "Revision"}
                    </p>
                    {v.change_summary && <p className="mt-0.5 text-[12.5px] text-ink-2">{v.change_summary}</p>}
                  </li>
                );
              })}
            </ol>
          </Section>
        </aside>
      </div>
    </>
  );
}
