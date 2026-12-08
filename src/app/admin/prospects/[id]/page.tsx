import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { loadComments, sp } from "@/server/queries";
import type { Snapshot } from "@/lib/snapshot";
import { PageHeader, Section, Status, StatusPill, Pill, LinkButton, TabLinks, DefinitionList, Notice, SampleBadge, EmptyState } from "@/components/ui";
import { DossierBody, ScoreBadge, PriorityConfidence } from "@/components/dossier";
import { CommentThreads } from "@/components/client/comments";
import {
  RESEARCH_STATUS, APPROVAL_STATUS, OUTREACH_STATUS, OUTCOME, DECISION, REJECTION_REASONS, OUTREACH_KIND, RESPONSE_CATEGORY,
  QA_STATUS, BATCH_STATUS, labelOf,
} from "@/lib/labels";
import { formatDate, formatDateTime, safeUrl } from "@/lib/format";
import { ProspectActions } from "./prospect-actions";
import { AttachmentPanel } from "./attachments";
import { VerificationForm, EligibilityForm, QualificationFields } from "./qualification-forms";
import { READINESS_LABEL, READINESS_TONE, FLAG_LABEL, VERIFICATION_LABEL, ELIGIBILITY_LABEL, type Readiness, type VerificationStatus, type EligibilityStatus } from "@/lib/research/verification";

export const metadata = { title: "Prospect" };

export default async function ProspectDossier({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab = sp(q.tab) ?? "research";

  const data = await asUser(user.id, async (tx) => {
    const [p] = await tx<Record<string, never>[]>`
      select p.*, c.name as campaign_name, c.approval_required, c.message_approval_required, w.name as workspace_name, w.slug, w.timezone,
             b.title as batch_title, b.status as batch_status, cu.full_name as created_by_name, up.full_name as updated_by_name
      from prospects p join campaigns c on c.id = p.campaign_id join workspaces w on w.id = p.workspace_id
      left join batches b on b.id = p.batch_id left join profiles cu on cu.id = p.created_by left join profiles up on up.id = p.updated_by
      where p.id = ${id}`;
    if (!p) return null;
    const [{ snap }] = await tx<{ snap: Snapshot }[]>`select app.build_prospect_snapshot(${id}::uuid) as snap`;
    const [block] = await tx<{ prepare: string | null; ready: string | null }[]>`
      select app.outreach_block_reason(p, 'prepare') as prepare, app.outreach_block_reason(p, 'ready') as ready from prospects p where p.id = ${id}`;
    const [internal] = await tx<Record<string, never>[]>`
      select i.*, r.full_name as researcher_name from prospect_internal i left join profiles r on r.id = i.assigned_researcher_id where i.prospect_id = ${id}`;
    const versions = await tx<{ id: string; version_number: number; kind: string; material_change: boolean; change_summary: string | null; published_at: string; by: string | null }[]>`
      select v.id, v.version_number, v.kind, v.material_change, v.change_summary, v.published_at, pr.full_name as by
      from prospect_versions v left join profiles pr on pr.id = v.published_by where v.prospect_id = ${id} order by v.version_number desc`;
    const decisions = await tx<{ id: string; decision: string; reason_code: string | null; comment: string | null; revisit_on: string | null; decided_at: string; by: string | null; version_number: number | null; previous_status: string | null; new_status: string | null }[]>`
      select d.id, d.decision, d.reason_code, d.comment, d.revisit_on, d.decided_at, pr.full_name as by, v.version_number, d.previous_status, d.new_status
      from approval_decisions d left join profiles pr on pr.id = d.decided_by left join prospect_versions v on v.id = d.version_id
      where d.prospect_id = ${id} order by d.decided_at desc`;
    const scores = await tx<{ id: string; total: number | null; max_score: number | null; breakdown_established: boolean; is_current: boolean; created_at: string; by: string | null; template_version: number | null }[]>`
      select s.id, s.total, s.max_score, s.breakdown_established, s.is_current, s.created_at, pr.full_name as by, s.template_version
      from score_assessments s left join profiles pr on pr.id = s.created_by where s.prospect_id = ${id} order by s.created_at desc`;
    const events = await tx<{ id: string; kind: string; follow_up_number: number | null; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string | null; occurred_at: string; recorded_at: string; by: string | null; internal_notes: string | null; is_exception: boolean; exception_reason: string | null; next_follow_up_on: string | null }[]>`
      select e.id, e.kind, e.follow_up_number, e.recipient_name, e.recipient_email, e.sender_email, e.subject, e.body, e.occurred_at, e.recorded_at,
             pr.full_name as by, e.internal_notes, e.is_exception, e.exception_reason, e.next_follow_up_on
      from outreach_events e left join profiles pr on pr.id = e.recorded_by where e.prospect_id = ${id} order by e.occurred_at desc`;
    const responses = await tx<{ id: string; received_at: string; contact_name: string | null; subject: string | null; content: string; category: string; interpretation: string | null; recommended_action: string | null; by: string | null; recorded_at: string }[]>`
      select r.id, r.received_at, r.contact_name, r.subject, r.content, r.category, r.interpretation, r.recommended_action, pr.full_name as by, r.recorded_at
      from responses r left join profiles pr on pr.id = r.recorded_by where r.prospect_id = ${id} order by r.received_at desc`;
    const drafts = await tx<{ id: string; version: number; status: string; subject: string | null; client_feedback: string | null; updated_at: string }[]>`
      select id, version, status, subject, client_feedback, updated_at from outreach_drafts where prospect_id = ${id} order by version desc limit 5`;
    const opportunities = await tx<{ id: string; description: string; stage: string }[]>`select id, description, stage from opportunities where prospect_id = ${id} and archived_at is null`;
    const meetings = await tx<{ id: string; title: string; starts_at: string; status: string }[]>`select id, title, starts_at, status from meetings where prospect_id = ${id} order by starts_at desc`;
    const audit = await tx<{ id: string; summary: string; created_at: string; actor: string | null; client_visible: boolean }[]>`
      select a.id, a.summary, a.created_at, pr.full_name as actor, a.client_visible from audit_events a left join profiles pr on pr.id = a.actor_id
      where a.entity_id = ${id} order by a.created_at desc limit 100`;
    const attachments = await tx<{ id: string; filename: string; size_bytes: number | null; client_visible: boolean; created_at: string }[]>`
      select id, filename, size_bytes, client_visible, created_at from attachments where prospect_id = ${id} and archived_at is null order by created_at`;
    const comments = await loadComments(tx, "prospect", id);
    const [{ readiness }] = await tx<{ readiness: Readiness }[]>`select app.prospect_readiness(${id}::uuid) as readiness`;
    const qContacts = await tx<{ id: string; full_name: string | null; job_title: string | null; email: string | null; is_primary: boolean; email_type: string | null;
      email_publication: string | null; email_source_url: string | null; email_discovery_method: string | null; role_status: string | null; role_checked_on: string | null }[]>`
      select id, full_name, job_title, email, is_primary, email_type, email_publication, email_source_url, email_discovery_method, role_status, role_checked_on
      from prospect_contacts where prospect_id = ${id} order by is_primary desc, sort, created_at`;
    const verifications = await tx<{ id: string; email: string; provider: string | null; provider_result: string | null; status: string; verified_at: string | null;
      origin: string; is_illustrative: boolean; recorded_at: string; by: string | null; provider_reference: string | null; evidence: string | null }[]>`
      select v.id, v.email, v.provider, v.provider_result, v.status, v.verified_at, v.origin, v.is_illustrative, v.recorded_at, pr.full_name as by, v.provider_reference, v.evidence
      from email_verifications v left join profiles pr on pr.id = v.recorded_by where v.prospect_id = ${id} order by v.verified_at desc nulls last, v.recorded_at desc`;
    const assessments = await tx<{ id: string; email: string; status: string; recipient_jurisdiction: string | null; framework: string | null; basis: string | null;
      explanation: string | null; assessed_on: string | null; assessed_by: string | null; unresolved_concerns: string | null; review_by: string | null;
      human_review_required: boolean; visibility: string; origin: string; is_illustrative: boolean; recorded_at: string }[]>`
      select id, email, status, recipient_jurisdiction, framework, basis, explanation, assessed_on, assessed_by, unresolved_concerns, review_by,
        human_review_required, visibility, origin, is_illustrative, recorded_at
      from eligibility_assessments where prospect_id = ${id} order by assessed_on desc nulls last, recorded_at desc`;
    return { p, snap, readiness, qContacts, verifications, assessments, block, internal, versions, decisions, scores, events, responses, drafts, opportunities, meetings, audit, attachments, comments };
  });
  if (!data) notFound();
  const { p, snap } = data;
  const ws = await getWorkspaceById(user, p.workspace_id);
  const tz = ws.timezone;
  const published = !!p.current_version_id;
  const openThreads = data.comments.filter((t) => !t.root.resolved_at).length;

  const tabs = [
    { key: "research", label: "Research" },
    { key: "qualification", label: "Qualification" },
    { key: "outreach", label: "Outreach", count: data.events.length },
    { key: "conversation", label: "Conversation", count: data.responses.length },
    { key: "discussion", label: "Discussion", count: openThreads },
    { key: "history", label: "History" },
    { key: "internal", label: "Internal" },
  ].map((t) => ({ ...t, href: `/admin/prospects/${id}?tab=${t.key}` }));

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: p.workspace_name, href: `/admin/clients/${p.workspace_id}` }, { label: p.organisation_name }]}
        title={p.organisation_name}
        description={[p.project_name, [p.city, p.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || undefined}
        meta={
          <>
            <ScoreBadge total={p.score_total} max={p.score_max} threshold={p.score_threshold} />
            <PriorityConfidence s={{ priority: p.priority, confidence: p.confidence }} />
            {p.do_not_contact && <Pill tone="negative">Do not contact</Pill>}
            {p.archived_at && <Pill tone="muted">Archived</Pill>}
            {p.is_sample && <SampleBadge />}
          </>
        }
        actions={
          <>
            <LinkButton href={`/admin/prospects/${id}/print`} variant="ghost">Print</LinkButton>
            <LinkButton href={`/admin/prospects/new?from=${id}`} variant="ghost">Duplicate</LinkButton>
            {!p.archived_at && <LinkButton href={`/admin/prospects/${id}/edit`} variant="primary">Edit research</LinkButton>}
          </>
        }
      />
      {sp(q.saved) && <Notice tone="positive" className="mb-4">Saved.</Notice>}
      {published && p.has_unpublished_changes && (
        <Notice tone="caution" className="mb-4" title="Unpublished changes">
          ProdDock&apos;s working copy differs from what the client sees (version {p.current_version_number}).
          {p.pending_material_change ? " The changes are material, so publishing will send the prospect back for client approval." : " The changes are minor and can be published as a correction."}
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <TabLinks tabs={tabs} current={tab} />
          {tab === "research" && (
            <div className="panel px-5 py-5">
              <p className="mb-4 text-[12px] text-faint">
                Working copy. {published ? `The client sees version ${p.current_version_number}, published ${formatDateTime(p.last_published_at, tz)}.` : "Not yet published to the client."}
              </p>
              <DossierBody s={snap} attachmentHref={(aid) => `/api/attachments/${aid}`} />
            </div>
          )}

          {tab === "qualification" && (
            <div className="space-y-4">
              <Section title="Readiness" description={data.readiness?.enforced ? "Derived from the stored records against the campaign's qualification and outreach policy." : "This campaign has not adopted the qualification policy: shown for information, not enforced."}>
                {data.readiness && (
                  <div className="text-[13px]">
                    <p className="flex flex-wrap items-center gap-2">
                      <Pill tone={READINESS_TONE[data.readiness.state] === "info" ? "muted" : READINESS_TONE[data.readiness.state]}>{READINESS_LABEL[data.readiness.state]}</Pill>
                      <span className="text-mute">Client publication: {data.readiness.publish_ok ? "allowed" : "blocked"} · Outreach: {data.readiness.outreach_ok ? "allowed" : "blocked"}</span>
                      {data.readiness.threshold != null && <span className="text-mute">· threshold {data.readiness.threshold}</span>}
                    </p>
                    {data.readiness.reason && <p className="mt-1">{data.readiness.reason}</p>}
                    {data.readiness.email && <p className="mt-1 text-mute">Checked address: {data.readiness.email}</p>}
                    {data.readiness.flags.length > 0 && <p className="mt-1 text-faint">{data.readiness.flags.map((f) => FLAG_LABEL[f]).join(" · ")}</p>}
                  </div>
                )}
              </Section>
              <Section title="Commercial qualification">
                <QualificationFields prospectId={id} match={p.target_profile_match} reasoning={p.qualification_reasoning} />
              </Section>
              <Section title="Contacts and addresses">
                {data.qContacts.length === 0 ? <EmptyState compact title="No contacts recorded." /> : (
                  <ul className="space-y-3 text-[13px]">
                    {data.qContacts.map((c) => {
                      const vs = data.verifications.filter((v) => c.email && v.email.toLowerCase() === c.email.toLowerCase());
                      const es = data.assessments.filter((a) => c.email && a.email.toLowerCase() === c.email.toLowerCase());
                      const bounced = vs.some((v) => v.origin === "delivery_failure");
                      return (
                        <li key={c.id} className="rounded-[6px] border border-line px-3 py-2.5">
                          <p className="font-medium">{[c.full_name, c.job_title].filter(Boolean).join(", ") || "Unnamed contact"}{c.is_primary ? " (primary)" : ""}
                            {bounced && <Pill tone="negative" className="ml-2">Hard bounce recorded</Pill>}</p>
                          <p className="text-mute">{c.email ?? "No email"}{c.email_type ? ` · ${c.email_type === "role_based" ? "role-based" : "named"}` : ""}
                            {c.email_publication ? ` · ${c.email_publication.replace("_", " ")}` : ""}{c.email_discovery_method ? ` · found by ${c.email_discovery_method}` : ""}
                            {c.role_status ? ` · role ${c.role_status.replace(/_/g, " ")}${c.role_checked_on ? ` (${formatDate(c.role_checked_on)})` : ""}` : ""}</p>
                          {safeUrl(c.email_source_url) && <p className="text-[12px]"><a className="link" href={safeUrl(c.email_source_url)!} target="_blank" rel="noreferrer noopener">Where the address is published</a></p>}
                          <p className="mt-2 text-[12px] font-medium text-mute">External verification history</p>
                          {vs.length === 0 ? <p className="text-[12.5px] text-faint">No external verification recorded.</p> : (
                            <ul className="space-y-0.5 text-[12.5px]">
                              {vs.map((v) => (
                                <li key={v.id}>
                                  <Pill tone={v.status === "valid" ? "positive" : ["invalid", "spam_trap", "abuse", "disposable"].includes(v.status) ? "negative" : "caution"}>{VERIFICATION_LABEL[v.status as VerificationStatus] ?? v.status}</Pill>{" "}
                                  {v.provider ?? <span className="text-negative">provider missing</span>} reported &quot;{v.provider_result ?? "—"}&quot; {v.verified_at ? `on ${formatDateTime(v.verified_at, tz)}` : <span className="text-negative">(no check date)</span>}
                                  <span className="text-faint"> · {v.origin === "delivery_failure" ? "from a delivery failure" : v.origin}{v.by ? ` by ${v.by}` : ""}{v.provider_reference ? ` · ref ${v.provider_reference}` : ""}</span>
                                  {v.is_illustrative && <Pill tone="muted" className="ml-1">Illustrative</Pill>}
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="mt-2 text-[12px] font-medium text-mute">Outreach eligibility assessments</p>
                          {es.length === 0 ? <p className="text-[12.5px] text-faint">No eligibility assessment recorded.</p> : (
                            <ul className="space-y-1 text-[12.5px]">
                              {es.map((a) => (
                                <li key={a.id}>
                                  <Pill tone={a.status === "eligible" ? "positive" : ["ineligible", "suppressed"].includes(a.status) ? "negative" : "caution"}>{ELIGIBILITY_LABEL[a.status as EligibilityStatus] ?? a.status}</Pill>{" "}
                                  {[a.recipient_jurisdiction, a.framework].filter(Boolean).join(" · ")}{a.assessed_on ? ` · assessed ${formatDate(a.assessed_on)}` : ""}{a.assessed_by ? ` by ${a.assessed_by}` : ""}
                                  {a.basis && <span className="block text-mute">Basis: {a.basis}</span>}
                                  {a.explanation && <span className="block text-mute">{a.explanation}{a.visibility === "client" ? " (shown to the client)" : ""}</span>}
                                  {a.unresolved_concerns && <span className="block text-caution">Unresolved: {a.unresolved_concerns}</span>}
                                  {a.review_by && <span className="block text-faint">Review by {formatDate(a.review_by)}</span>}
                                  {a.is_illustrative && <Pill tone="muted">Illustrative</Pill>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {!p.archived_at && (
                  <div className="mt-4 space-y-3 border-t border-line pt-3">
                    <VerificationForm prospectId={id} contacts={data.qContacts.filter((c) => c.email).map((c) => ({ id: c.id, label: `${c.email}${c.full_name ? ` (${c.full_name})` : ""}` }))} />
                    <EligibilityForm prospectId={id} defaultJurisdiction={p.country} contacts={data.qContacts.filter((c) => c.email).map((c) => ({ id: c.id, label: `${c.email}${c.full_name ? ` (${c.full_name})` : ""}` }))} />
                  </div>
                )}
              </Section>
            </div>
          )}

          {tab === "outreach" && (
            <div className="space-y-4">
              {(data.block.ready || data.block.prepare) && (
                <Notice tone="caution" title="Outreach is blocked">{data.block.prepare ?? data.block.ready}</Notice>
              )}
              <Section title="Recorded outreach" description="A record of activity carried out outside this platform. Event time is when it happened; recorded time is when it was entered."
                actions={<LinkButton size="sm" href={`/admin/outreach/${id}`}>Open in Outreach Desk</LinkButton>}>
                {data.events.length === 0 ? (
                  <EmptyState compact title="Nothing recorded yet." />
                ) : (
                  <ol className="space-y-3">
                    {data.events.map((e) => (
                      <li key={e.id} className="rounded-[6px] border border-line px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                          <StatusPill map={OUTREACH_KIND} value={e.kind} />
                          {e.follow_up_number && <span className="text-mute">#{e.follow_up_number}</span>}
                          <span className="font-medium">{formatDateTime(e.occurred_at, tz)}</span>
                          <span className="text-[12px] text-faint">recorded {formatDateTime(e.recorded_at, tz)}{e.by ? ` by ${e.by}` : ""}</span>
                          {e.is_exception && <Pill tone="negative" title={e.exception_reason ?? undefined}>Exception</Pill>}
                        </div>
                        {(e.recipient_email || e.subject) && (
                          <p className="mt-1 text-[13px] text-ink-2">{[e.recipient_name, e.recipient_email].filter(Boolean).join(" · ")}{e.subject ? ` — ${e.subject}` : ""}</p>
                        )}
                        {e.is_exception && <p className="mt-1 text-[12.5px] text-neg">Reason: {e.exception_reason}</p>}
                        {e.internal_notes && <p className="mt-1 text-[12.5px] text-caution">Internal: {e.internal_notes}</p>}
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              {data.drafts.length > 0 && (
                <Section title="Email drafts">
                  <ul className="space-y-1.5 text-[13px]">
                    {data.drafts.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-center gap-2">
                        <span className="tabular text-mute">v{d.version}</span>
                        <span>{d.subject ?? "(no subject)"}</span>
                        <Pill tone={d.status === "approved" ? "positive" : d.status === "changes_requested" ? "caution" : "muted"}>{d.status.replace(/_/g, " ")}</Pill>
                        {d.client_feedback && <span className="text-mute">“{d.client_feedback}”</span>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
          )}

          {tab === "conversation" && (
            <Section title="Conversation" description="Responses as recorded by ProdDock. This is a recorded history, not a live mailbox."
              actions={<LinkButton size="sm" href={`/admin/responses?prospect=${id}`}>Record a response</LinkButton>}>
              {data.responses.length === 0 ? (
                <EmptyState compact title="No responses recorded." />
              ) : (
                <ol className="space-y-3">
                  {data.responses.map((r) => (
                    <li key={r.id} className="rounded-[6px] border border-line px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <StatusPill map={RESPONSE_CATEGORY} value={r.category} />
                        <span className="font-medium">{r.contact_name ?? "Contact"}</span>
                        <span className="text-mute">{formatDateTime(r.received_at, tz)}</span>
                      </div>
                      {r.subject && <p className="mt-1 text-[13px] font-medium">{r.subject}</p>}
                      <p className="mt-1 whitespace-pre-line text-[13.5px]">{r.content}</p>
                      {r.interpretation && <p className="mt-1.5 text-[12.5px] text-mute">ProdDock interpretation: {r.interpretation}</p>}
                      {r.recommended_action && <p className="text-[12.5px] text-mute">Recommended action: {r.recommended_action}</p>}
                      <p className="mt-1 text-[11.5px] text-faint">Recorded {formatDateTime(r.recorded_at, tz)}{r.by ? ` by ${r.by}` : ""}</p>
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          )}

          {tab === "discussion" && (
            <Section title="Discussion" description="Shared comments are visible to the client. Internal comments are ProdDock-only.">
              <CommentThreads threads={data.comments} workspaceId={p.workspace_id} targetType="prospect" targetId={id} tz={tz} viewerIsStaff canComment />
            </Section>
          )}

          {tab === "history" && (
            <div className="space-y-4">
              <Section title="Published versions">
                {data.versions.length === 0 ? (
                  <EmptyState compact title="Not published yet." />
                ) : (
                  <ol className="space-y-2 text-[13px]">
                    {data.versions.map((v) => (
                      <li key={v.id} className="flex flex-wrap items-baseline gap-2">
                        <span className="tabular font-medium">Version {v.version_number}</span>
                        <Pill tone={v.kind === "initial" ? "neutral" : v.material_change ? "caution" : "muted"}>
                          {v.kind === "initial" ? "Initial" : v.kind === "revision" ? (v.material_change ? "Material revision" : "Revision") : "Minor correction"}
                        </Pill>
                        <span className="text-mute">{formatDateTime(v.published_at, tz)}{v.by ? ` · ${v.by}` : ""}</span>
                        {v.change_summary && <span className="basis-full text-ink-2">{v.change_summary}</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              <Section title="Approval decisions">
                {data.decisions.length === 0 ? (
                  <EmptyState compact title="No decisions yet." />
                ) : (
                  <ol className="space-y-2.5 text-[13px]">
                    {data.decisions.map((d) => (
                      <li key={d.id}>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill map={DECISION} value={d.decision} />
                          {d.version_number && <span className="text-mute">on version {d.version_number}</span>}
                          <span className="text-mute">{formatDateTime(d.decided_at, tz)}{d.by ? ` · ${d.by}` : ""}</span>
                        </div>
                        {d.reason_code && <p className="mt-0.5 text-ink-2">Reason: {labelOf(REJECTION_REASONS, d.reason_code)}</p>}
                        {d.comment && <p className="mt-0.5 whitespace-pre-line text-ink-2">“{d.comment}”</p>}
                        {d.revisit_on && <p className="text-mute">Revisit on {formatDate(d.revisit_on)}</p>}
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              <Section title="Score history">
                {data.scores.length === 0 ? (
                  <EmptyState compact title="Never scored." />
                ) : (
                  <ul className="space-y-1 text-[13px]">
                    {data.scores.map((s) => (
                      <li key={s.id} className="flex flex-wrap gap-2">
                        <span className="tabular font-medium">{s.total ?? "—"}{s.max_score ? `/${s.max_score}` : ""}</span>
                        {!s.breakdown_established && <Pill tone="muted">Overall only</Pill>}
                        {s.is_current && <Pill tone="positive">Current</Pill>}
                        <span className="text-mute">{formatDateTime(s.created_at, tz)}{s.by ? ` · ${s.by}` : ""}{s.template_version ? ` · scorecard v${s.template_version}` : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Activity log" description="Includes internal events. Items marked “client-visible” also appear in the client's activity feed.">
                <ol className="space-y-1.5 text-[13px]">
                  {data.audit.map((a) => (
                    <li key={a.id} className="flex flex-wrap gap-x-2">
                      <span className="tabular w-[132px] shrink-0 text-mute">{formatDateTime(a.created_at, tz)}</span>
                      <span className="min-w-0 flex-1">{a.summary}</span>
                      <span className="text-[12px] text-faint">{a.actor ?? "System"}{a.client_visible ? " · client-visible" : ""}</span>
                    </li>
                  ))}
                </ol>
              </Section>
            </div>
          )}

          {tab === "internal" && (
            <Section title="Internal operations" description="Never shown to the client, in the portal, in exports or in any client API response.">
              <DefinitionList
                items={[
                  { label: "Assigned researcher", value: data.internal?.researcher_name ?? "Unassigned" },
                  { label: "Research completed", value: data.internal?.research_completed_on ? formatDate(data.internal.research_completed_on) : null },
                  { label: "Quality assurance", value: labelOf(QA_STATUS, data.internal?.qa_status ?? "not_reviewed") },
                  { label: "Internal priority", value: data.internal?.internal_priority ?? null },
                  { label: "Internal notes", value: data.internal?.internal_notes ?? null, wide: true },
                  { label: "Information still required", value: data.internal?.info_required ?? null, wide: true },
                  { label: "Created", value: `${formatDateTime(p.created_at, tz)}${p.created_by_name ? ` by ${p.created_by_name}` : ""}` },
                  { label: "Last updated", value: `${formatDateTime(p.updated_at, tz)}${p.updated_by_name ? ` by ${p.updated_by_name}` : ""}` },
                ]}
              />
            </Section>
          )}
        </div>

        <aside className="space-y-4">
          <Section title="Status">
            <dl className="space-y-2 text-[13px]">
              <div className="flex justify-between gap-2"><dt className="text-mute">Research</dt><dd><Status map={RESEARCH_STATUS} value={p.research_status} /></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-mute">Approval</dt><dd><Status map={APPROVAL_STATUS} value={p.approval_status} /></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-mute">Outreach</dt><dd><Status map={OUTREACH_STATUS} value={p.outreach_status} /></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-mute">Outcome</dt><dd><Status map={OUTCOME} value={p.outcome} /></dd></div>
              {p.hold_revisit_on && <div className="flex justify-between gap-2"><dt className="text-mute">Hold revisit</dt><dd>{formatDate(p.hold_revisit_on)}</dd></div>}
              {p.next_follow_up_on && <div className="flex justify-between gap-2"><dt className="text-mute">Next follow-up</dt><dd>{formatDate(p.next_follow_up_on)}</dd></div>}
            </dl>
          </Section>
          <Section title="Placement">
            <dl className="space-y-2 text-[13px]">
              <div><dt className="text-mute">Campaign</dt><dd><Link className="link" href={`/admin/campaigns/${p.campaign_id}`}>{p.campaign_name}</Link></dd></div>
              <div>
                <dt className="text-mute">Batch</dt>
                <dd>{p.batch_id ? <><Link className="link" href={`/admin/batches/${p.batch_id}`}>{p.batch_title}</Link> <Status map={BATCH_STATUS} value={p.batch_status} /></> : "Not in a batch"}</dd>
              </div>
              <div><dt className="text-mute">Client view</dt><dd>{published ? <>Version {p.current_version_number} · <Link className="link" href={`/c/${p.slug}/prospects/${id}`}>open as client sees it</Link></> : "Not published"}</dd></div>
              <div><dt className="text-mute">Approval</dt><dd>{p.approval_required ? "Required before outreach" : "Not required by campaign"}{p.message_approval_required ? "; email approval required" : ""}</dd></div>
            </dl>
          </Section>
          <ProspectActions
            id={id}
            published={published}
            hasChanges={!!p.has_unpublished_changes}
            material={!!p.pending_material_change}
            canPublish={ws.canPublish}
            canDelete={ws.canDelete}
            archived={!!p.archived_at}
          />
          {(data.opportunities.length > 0 || data.meetings.length > 0) && (
            <Section title="Opportunities & meetings">
              <ul className="space-y-1.5 text-[13px]">
                {data.opportunities.map((o) => <li key={o.id}><Link className="link" href={`/admin/meetings?tab=opportunities&prospect=${id}`}>{o.description}</Link> <span className="text-mute">· {o.stage.replace(/_/g, " ")}</span></li>)}
                {data.meetings.map((m) => <li key={m.id}><Link className="link" href={`/admin/meetings/${m.id}`}>{m.title}</Link> <span className="text-mute">· {formatDateTime(m.starts_at, tz)} · {m.status.replace(/_/g, " ")}</span></li>)}
              </ul>
            </Section>
          )}
          <AttachmentPanel prospectId={id} workspaceId={p.workspace_id} items={data.attachments} tz={tz} />
        </aside>
      </div>
    </>
  );
}
