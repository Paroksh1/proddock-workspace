import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asUser } from "@/lib/db";
import { portal } from "@/server/portal";
import { PageHeader, Section, EmptyState, Notice, Status, StatusPill, LinkButton } from "@/components/ui";
import { ConversationTimeline, type TimelineEntry } from "@/components/conversation";
import { PrintButton } from "@/components/client/print-button";
import { OUTREACH_STATUS, OUTCOME } from "@/lib/labels";
import { formatLongDate } from "@/lib/format";

export const metadata: Metadata = { title: "Conversation" };

export default async function Conversation({ params }: { params: Promise<{ slug: string; prospectId: string }> }) {
  const { slug, prospectId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(prospectId)) notFound();
  const { user, ws, base } = await portal(slug);
  const data = await asUser(user.id, async (tx) => {
    const [p] = await tx<{ id: string; organisation_name: string; outreach_status: string; outcome: string; next_follow_up_on: string | null; do_not_contact: boolean }[]>`
      select id, organisation_name, outreach_status, outcome, next_follow_up_on, do_not_contact from client_prospects where id = ${prospectId} and workspace_id = ${ws.id}`;
    if (!p) return null;
    const out = await tx<Extract<TimelineEntry, { type: "out" }>[]>`
      select 'out' as type, id, occurred_at as at, kind, follow_up_number, recipient_name, recipient_email, sender_email, subject, body
      from client_outreach_events where prospect_id = ${prospectId} and kind in ('initial', 'follow_up', 'delivery_failed')`;
    const inn = await tx<Extract<TimelineEntry, { type: "in" }>[]>`
      select 'in' as type, id, received_at as at, category, contact_name, subject, content, interpretation, recommended_action, recorded_at
      from responses where prospect_id = ${prospectId}`;
    return { p, entries: [...out, ...inn] as TimelineEntry[] };
  });
  if (!data) notFound();
  const { p, entries } = data;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Conversations", href: `${base}/conversations` }, { label: p.organisation_name }]}
        title={`Conversation with ${p.organisation_name}`}
        meta={<><Status map={OUTREACH_STATUS} value={p.outreach_status} />{p.outcome !== "not_established" && <StatusPill map={OUTCOME} value={p.outcome} />}</>}
        actions={<><PrintButton /><LinkButton href={`${base}/prospects/${p.id}`}>Prospect dossier</LinkButton></>}
      />
      <Notice tone="info" className="mb-4">Recorded communication history, entered manually by ProdDock. It is not a live inbox, and nothing here is sent from this workspace.</Notice>
      <Section>
        {entries.length === 0 ? (
          <EmptyState title="Nothing recorded yet." />
        ) : (
          <ConversationTimeline entries={entries} tz={ws.timezone} orgName={p.organisation_name} />
        )}
        {p.next_follow_up_on && !p.do_not_contact && (
          <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-mute">Next planned follow-up: {formatLongDate(p.next_follow_up_on)}. ProdDock sends it manually.</p>
        )}
        {p.do_not_contact && <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-neg">Marked do not contact. No further outreach will be made.</p>}
      </Section>
      <p className="mt-3 text-[12.5px] text-mute"><Link href={`${base}/prospects/${p.id}#discussion`} className="link">Discuss this prospect with ProdDock</Link></p>
    </>
  );
}
