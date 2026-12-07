import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal, sharedComments } from "@/server/portal";
import { PageHeader, Section, EmptyState, StatusPill, Pill, DefinitionList, TabLinks } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { OPPORTUNITY_STAGE, MEETING_STATUS } from "@/lib/labels";
import { formatDateTime, formatDate, requestTime } from "@/lib/format";

export const metadata: Metadata = { title: "Opportunities & Meetings" };

export default async function Opportunities({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ meetings?: string }> }) {
  const { slug } = await params;
  const { meetings: mv } = await searchParams;
  const meetingView = mv === "past" ? "past" : "upcoming";
  const { user, ws, base, canDecide } = await portal(slug);
  const tz = ws.timezone;
  const data = await asUser(user.id, async (tx) => {
    const opps = await tx<{ id: string; prospect_id: string; organisation_name: string; contact_name: string | null; description: string; relevant_service: string | null;
      qualification_notes: string | null; stage: string; qualified_at: string | null; next_action: string | null; owner_name: string | null; estimated_value: number | null;
      value_currency: string | null; client_involvement_required: boolean; last_activity_at: string }[]>`
      select o.id, o.prospect_id, cp.organisation_name, o.contact_name, o.description, o.relevant_service, o.qualification_notes, o.stage, o.qualified_at,
             o.next_action, pr.full_name as owner_name, o.estimated_value, o.value_currency, o.client_involvement_required, o.last_activity_at
      from opportunities o join client_prospects cp on cp.id = o.prospect_id left join profiles pr on pr.id = o.owner_id
      where o.workspace_id = ${ws.id} and o.archived_at is null
      order by case when o.stage in ('won', 'lost') then 1 else 0 end, o.last_activity_at desc`;
    const meetings = await tx<{ id: string; prospect_id: string; organisation_name: string; title: string; contact_name: string | null; starts_at: string; timezone: string;
      location: string | null; status: string; participants: string | null; objective: string | null; prep_notes: string | null; outcome: string | null; next_action: string | null }[]>`
      select m.id, m.prospect_id, cp.organisation_name, m.title, m.contact_name, m.starts_at, m.timezone, m.location, m.status, m.participants, m.objective,
             m.prep_notes, m.outcome, m.next_action
      from meetings m join client_prospects cp on cp.id = m.prospect_id
      where m.workspace_id = ${ws.id}
      order by m.starts_at ${meetingView === "past" ? tx`desc` : tx`asc`}`;
    const now = requestTime();
    const shown = meetings.filter((m) =>
      meetingView === "past"
        ? new Date(m.starts_at).getTime() < now || ["completed", "cancelled", "no_show"].includes(m.status)
        : new Date(m.starts_at).getTime() >= now - 2 * 3600e3 && !["completed", "cancelled", "no_show"].includes(m.status),
    );
    const threads = Object.fromEntries(await Promise.all(shown.map(async (m) => [m.id, await sharedComments(tx, "meeting", m.id)] as const)));
    return { opps, meetings, shown, threads };
  });
  const upcomingCount = data.meetings.length - data.meetings.filter((m) => new Date(m.starts_at).getTime() < requestTime() || ["completed", "cancelled", "no_show"].includes(m.status)).length;

  return (
    <>
      <PageHeader title="Opportunities & Meetings" description="Qualified interest and meetings arranged by ProdDock. Meetings are recorded manually; no calendar is connected." />
      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Opportunities" bodyClassName="p-0">
          {data.opps.length === 0 ? (
            <div className="px-4"><EmptyState title="No opportunities yet." >Opportunities appear when a prospect shows qualified interest.</EmptyState></div>
          ) : (
            <ul className="divide-y divide-line">
              {data.opps.map((o) => (
                <li key={o.id} id={`opportunity-${o.id}`} className="scroll-mt-16 px-4 py-3 target:bg-accent-soft/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`${base}/prospects/${o.prospect_id}`} className="font-medium hover:underline">{o.organisation_name}</Link>
                    <span className="flex items-center gap-1.5">
                      {o.client_involvement_required && <Pill tone="accent">Your involvement needed</Pill>}
                      <StatusPill map={OPPORTUNITY_STAGE} value={o.stage} />
                    </span>
                  </div>
                  <p className="mt-1 text-[13.5px]">{o.description}</p>
                  <div className="mt-2">
                    <DefinitionList
                      items={[
                        { label: "Contact", value: o.contact_name },
                        { label: "Relevant service", value: o.relevant_service },
                        { label: "Qualified", value: o.qualified_at ? formatDate(o.qualified_at, tz) : null },
                        { label: "Estimated value", value: o.estimated_value !== null ? `${o.value_currency ?? ""} ${Number(o.estimated_value).toLocaleString("en-GB")}`.trim() : null },
                        { label: "Next action", value: o.next_action, wide: true },
                        { label: "Qualification notes", value: o.qualification_notes, wide: true },
                        { label: "ProdDock owner", value: o.owner_name },
                      ]}
                    />
                  </div>
                  <p className="mt-2 text-[12px] text-faint">Last activity {formatDateTime(o.last_activity_at, tz)} · <Link href={`${base}/conversations/${o.prospect_id}`} className="hover:underline">conversation</Link></p>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Meetings" bodyClassName="p-0">
          <div className="px-4 pt-2">
            <TabLinks current={meetingView} tabs={[{ key: "upcoming", label: "Upcoming", href: `${base}/opportunities`, count: upcomingCount }, { key: "past", label: "Past and cancelled", href: `${base}/opportunities?meetings=past` }]} />
          </div>
          {data.shown.length === 0 ? (
            <div className="px-4"><EmptyState compact title={meetingView === "upcoming" ? "No upcoming meetings." : "No past meetings."} /></div>
          ) : (
            <ul className="divide-y divide-line">
              {data.shown.map((m) => (
                <li key={m.id} id={`meeting-${m.id}`} className="scroll-mt-16 px-4 py-3 target:bg-accent-soft/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{m.title}</span>
                    <StatusPill map={MEETING_STATUS} value={m.status} />
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-mute">
                    <Link href={`${base}/prospects/${m.prospect_id}`} className="hover:underline">{m.organisation_name}</Link> · {formatDateTime(m.starts_at, tz)} ({tz.replace(/_/g, " ")})
                    {m.timezone !== tz && <> · {formatDateTime(m.starts_at, m.timezone)} {m.timezone.replace(/_/g, " ")}</>}
                  </p>
                  <div className="mt-2">
                    <DefinitionList
                      items={[
                        { label: "With", value: m.contact_name },
                        { label: "Where", value: m.location },
                        { label: "Participants", value: m.participants, wide: true },
                        { label: "Objective", value: m.objective, wide: true },
                        { label: "Preparation notes", value: m.prep_notes, wide: true },
                        { label: "Outcome", value: m.outcome, wide: true },
                        { label: "Next action", value: m.next_action, wide: true },
                      ]}
                    />
                  </div>
                  <details className="mt-2" open={data.threads[m.id]!.length > 0}>
                    <summary className="cursor-pointer text-[12.5px] text-mute hover:text-ink">Discussion ({data.threads[m.id]!.length})</summary>
                    <div className="mt-2">
                      <CommentThreads threads={data.threads[m.id]!} workspaceId={ws.id} targetType="meeting" targetId={m.id} anchorId={`discussion-${m.id}`} tz={tz} viewerIsStaff={false} canComment={canDecide} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
