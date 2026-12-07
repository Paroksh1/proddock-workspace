import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { PageHeader, Section, Status, StatusPill, Notice, Pill, LinkButton, EmptyState } from "@/components/ui";
import { OUTREACH_STATUS, APPROVAL_STATUS, OUTCOME, OUTREACH_KIND, VERIFICATION_STATUS, RESPONSE_CATEGORY } from "@/lib/labels";
import { formatDate, formatDateTime, toLocalInput } from "@/lib/format";
import { DraftEditor, RecordEventForm, FollowUpForm, CopyButton } from "./outreach-forms";

export const metadata = { title: "Outreach" };

export default async function OutreachProspect({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const [p] = await tx<{ id: string; workspace_id: string; organisation_name: string; project_name: string | null; outreach_status: string; approval_status: string; outcome: string; next_follow_up_on: string | null; next_action: string | null; do_not_contact: boolean; campaign_name: string; message_approval_required: boolean; settings: Record<string, unknown>; current_version_id: string | null; opening_approach: string | null; personalisation_angle: string | null; primary_reason: string | null }[]>`
      select p.id, p.workspace_id, p.organisation_name, p.project_name, p.outreach_status, p.approval_status, p.outcome, p.next_follow_up_on, p.next_action, p.do_not_contact,
        c.name as campaign_name, c.message_approval_required, c.settings, p.current_version_id, p.opening_approach, p.personalisation_angle, p.primary_reason
      from prospects p join campaigns c on c.id = p.campaign_id where p.id = ${id}`;
    if (!p) return null;
    const [block] = await tx<{ prepare: string | null; ready: string | null }[]>`
      select app.outreach_block_reason(x, 'prepare') as prepare, app.outreach_block_reason(x, 'ready') as ready from prospects x where x.id = ${id}`;
    const contacts = await tx<{ id: string; full_name: string | null; job_title: string | null; email: string | null; verification_status: string; is_primary: boolean }[]>`
      select id, full_name, job_title, email, verification_status, is_primary from prospect_contacts where prospect_id = ${id} order by is_primary desc, sort`;
    const drafts = await tx<{ id: string; version: number; status: string; contact_id: string | null; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string; client_feedback: string | null; updated_at: string }[]>`
      select id, version, status, contact_id, recipient_name, recipient_email, sender_email, subject, body, client_feedback, updated_at from outreach_drafts where prospect_id = ${id} order by version desc`;
    const events = await tx<{ id: string; kind: string; follow_up_number: number | null; recipient_email: string | null; subject: string | null; occurred_at: string; recorded_at: string; by: string | null; internal_notes: string | null; is_exception: boolean; exception_reason: string | null }[]>`
      select e.id, e.kind, e.follow_up_number, e.recipient_email, e.subject, e.occurred_at, e.recorded_at, pr.full_name as by, e.internal_notes, e.is_exception, e.exception_reason
      from outreach_events e left join profiles pr on pr.id = e.recorded_by where e.prospect_id = ${id} order by e.occurred_at desc`;
    const responses = await tx<{ id: string; received_at: string; category: string; contact_name: string | null; content: string }[]>`
      select id, received_at, category, contact_name, content from responses where prospect_id = ${id} order by received_at desc`;
    return { p, block, contacts, drafts, events, responses };
  });
  if (!data) notFound();
  const { p } = data;
  const ws = await getWorkspaceById(user, p.workspace_id);
  const current = data.drafts.find((d) => ["draft", "submitted", "approved", "changes_requested"].includes(d.status)) ?? null;
  const senderDefault = typeof p.settings?.sender_email === "string" ? (p.settings.sender_email as string) : "";
  return (
    <>
      <PageHeader crumbs={[{ label: "Outreach Desk", href: "/admin/outreach" }, { label: p.organisation_name }]} title={p.organisation_name}
        description={`${ws.name} · ${p.campaign_name}${p.project_name ? ` · ${p.project_name}` : ""}`}
        meta={<><StatusPill map={OUTREACH_STATUS} value={p.outreach_status} /><StatusPill map={APPROVAL_STATUS} value={p.approval_status} />{p.outcome !== "not_established" && <StatusPill map={OUTCOME} value={p.outcome} />}{p.do_not_contact && <Pill tone="negative">Do not contact</Pill>}</>}
        actions={<><LinkButton href={`/admin/prospects/${id}`}>Research dossier</LinkButton><LinkButton href={`/admin/responses?prospect=${id}`}>Record a reply</LinkButton></>} />
      {(data.block.prepare || data.block.ready) && (
        <Notice tone="caution" className="mb-4" title="Outreach is blocked">
          {data.block.prepare ?? data.block.ready} Recording a send requires a documented exception, which is visible to the client.
        </Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <Section title="Email draft" description={p.message_approval_required ? "This campaign requires the client to approve the email before outreach." : "Prepare the message here and copy it into the sending mailbox."}>
            {(p.opening_approach || p.personalisation_angle) && (
              <div className="mb-3 rounded-[6px] bg-surface-2 px-3 py-2 text-[12.5px] text-ink-2">
                {p.primary_reason && <p><span className="text-mute">Reason:</span> {p.primary_reason}</p>}
                {p.opening_approach && <p><span className="text-mute">Opening:</span> {p.opening_approach}</p>}
                {p.personalisation_angle && <p><span className="text-mute">Personalisation:</span> {p.personalisation_angle}</p>}
              </div>
            )}
            {current?.client_feedback && <Notice tone="caution" className="mb-3" title="Client feedback on the last version">{current.client_feedback}</Notice>}
            <DraftEditor prospectId={id} contacts={data.contacts} current={current} senderDefault={senderDefault} messageApproval={p.message_approval_required} blocked={data.block.prepare} />
          </Section>
          <Section title="Record what happened" description="Use the actual time the email was sent from the external mailbox.">
            <RecordEventForm prospectId={id} tz={ws.timezone} now={toLocalInput(new Date(), ws.timezone)} contacts={data.contacts} draft={current} senderDefault={senderDefault} blocked={data.block.ready} />
          </Section>
        </div>
        <aside className="space-y-4">
          <Section title="Contacts">
            {data.contacts.length === 0 ? <EmptyState compact title="No contacts recorded." /> : (
              <ul className="space-y-2.5 text-[13px]">{data.contacts.map((c) => (
                <li key={c.id}>
                  <span className="font-medium">{c.full_name ?? c.job_title}</span>{c.is_primary && <Pill tone="accent" className="ml-1">Primary</Pill>}
                  {c.full_name && c.job_title && <span className="block text-mute">{c.job_title}</span>}
                  {c.email ? <span className="mt-0.5 flex items-center gap-1.5 break-all">{c.email} <CopyButton text={c.email} label="Copy email" /></span> : <span className="block text-faint">No email</span>}
                  <span className="mt-0.5 block"><Status map={VERIFICATION_STATUS} value={c.verification_status} /></span>
                </li>))}</ul>
            )}
          </Section>
          <Section title="Next follow-up">
            <FollowUpForm prospectId={id} date={p.next_follow_up_on ?? ""} nextAction={p.next_action ?? ""} />
          </Section>
          <Section title="Timeline">
            {data.events.length + data.responses.length === 0 ? <EmptyState compact title="No outreach recorded." /> : (
              <ol className="space-y-2.5 text-[12.5px]">
                {[...data.events.map((e) => ({ at: e.occurred_at, node: (
                  <><StatusPill map={OUTREACH_KIND} value={e.kind} />{e.follow_up_number ? ` #${e.follow_up_number}` : ""}{e.is_exception && <Pill tone="negative" className="ml-1">Exception</Pill>}
                    <span className="block text-ink-2">{formatDateTime(e.occurred_at, ws.timezone)}{e.recipient_email ? ` → ${e.recipient_email}` : ""}</span>
                    <span className="block text-faint">recorded {formatDateTime(e.recorded_at, ws.timezone)}{e.by ? ` by ${e.by}` : ""}</span>
                    {e.exception_reason && <span className="block text-neg">{e.exception_reason}</span>}
                    {e.internal_notes && <span className="block text-caution">{e.internal_notes}</span>}</>) , key: e.id })),
                  ...data.responses.map((r) => ({ at: r.received_at, key: r.id, node: (
                  <><StatusPill map={RESPONSE_CATEGORY} value={r.category} /><span className="block text-ink-2">{formatDateTime(r.received_at, ws.timezone)} · {r.contact_name ?? "Reply"}</span>
                    <span className="line-clamp-2 block text-mute">{r.content}</span></>) }))]
                  .sort((a, b) => (a.at < b.at ? 1 : -1)).map((x) => <li key={x.key}>{x.node}</li>)}
              </ol>
            )}
            {p.next_follow_up_on && <p className="mt-3 text-[12px] text-mute">Next follow-up {formatDate(p.next_follow_up_on)}</p>}
            <p className="mt-2"><Link href={`/admin/prospects/${id}?tab=outreach`} className="link text-[12.5px]">Full outreach record</Link></p>
          </Section>
        </aside>
      </div>
    </>
  );
}
