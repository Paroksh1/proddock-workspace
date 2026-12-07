import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadStaff, sp, qs } from "@/server/queries";
import { PageHeader, Section, EmptyState, TabLinks, StatusPill, Pill } from "@/components/ui";
import { MEETING_STATUS, OPPORTUNITY_STAGE } from "@/lib/labels";
import { formatDateTime, formatDate, toLocalInput, requestTime } from "@/lib/format";
import { MeetingForm, OpportunityForm, EditOpportunity } from "./forms";
import { loadMeetingProspects } from "./load";

export const metadata = { title: "Meetings & opportunities" };

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const tab = sp(q.tab) === "opportunities" ? "opportunities" : "meetings";
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId;
  const pRaw = sp(q.prospect);
  const prospect = pRaw && /^[0-9a-f-]{36}$/i.test(pRaw) ? pRaw : null;
  const data = await asUser(user.id, async (tx) => ({
    meetings: await tx<{ id: string; title: string; starts_at: string; timezone: string; status: string; organisation_name: string; prospect_id: string; contact_name: string | null; location: string | null; workspace_name: string }[]>`
      select m.id, m.title, m.starts_at, m.timezone, m.status, p.organisation_name, p.id as prospect_id, m.contact_name, m.location, w.name as workspace_name
      from meetings m join prospects p on p.id = m.prospect_id join workspaces w on w.id = m.workspace_id
      where (${ws}::uuid is null or m.workspace_id = ${ws}) and (${prospect}::uuid is null or m.prospect_id = ${prospect})
      order by (m.starts_at >= now() and m.status not in ('cancelled','completed','no_show')) desc, case when m.starts_at >= now() then m.starts_at end asc, m.starts_at desc limit 200`,
    opps: await tx<{ id: string; prospect_id: string; organisation_name: string; workspace_name: string; contact_name: string | null; description: string; relevant_service: string | null; qualification_notes: string | null; stage: string; next_action: string | null; owner_id: string | null; owner: string | null; estimated_value: number | null; value_currency: string | null; client_involvement_required: boolean; last_activity_at: string; qualified_at: string | null }[]>`
      select o.id, o.prospect_id, p.organisation_name, w.name as workspace_name, o.contact_name, o.description, o.relevant_service, o.qualification_notes, o.stage, o.next_action,
             o.owner_id, pr.full_name as owner, o.estimated_value, o.value_currency, o.client_involvement_required, o.last_activity_at, o.qualified_at
      from opportunities o join prospects p on p.id = o.prospect_id join workspaces w on w.id = o.workspace_id left join profiles pr on pr.id = o.owner_id
      where o.archived_at is null and (${ws}::uuid is null or o.workspace_id = ${ws}) and (${prospect}::uuid is null or o.prospect_id = ${prospect})
      order by o.last_activity_at desc limit 200`,
    prospects: await loadMeetingProspects(tx, ws),
    staff: await loadStaff(tx, ws),
  }));
  const tz = data.prospects[0]?.timezone ?? "UTC";
  const base = { workspace: sp(q.workspace), prospect: prospect ?? undefined };
  return (
    <>
      <PageHeader title="Meetings & opportunities" description="Opportunities and meetings that came from outreach. Recorded manually; nothing is synced with a calendar or CRM." />
      <TabLinks current={tab} tabs={[
        { key: "meetings", label: "Meetings", count: data.meetings.length, href: `/admin/meetings${qs(base)}` },
        { key: "opportunities", label: "Opportunities", count: data.opps.length, href: `/admin/meetings${qs(base, { tab: "opportunities" })}` },
      ]} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0">
          {tab === "meetings" ? (
            <Section bodyClassName="p-0">
              {data.meetings.length === 0 ? <div className="px-4"><EmptyState title="No meetings recorded." /></div> : (
                <table className="data-table">
                  <thead><tr><th>Meeting</th><th>When</th><th>Status</th></tr></thead>
                  <tbody>{data.meetings.map((m) => (
                    <tr key={m.id}><td><Link href={`/admin/meetings/${m.id}`} className="font-medium hover:underline">{m.title}</Link>
                      <span className="block text-[12px] text-mute">{scope.workspaceId ? "" : `${m.workspace_name} · `}{m.organisation_name}{m.contact_name ? ` · ${m.contact_name}` : ""}</span></td>
                      <td className="whitespace-nowrap text-[12.5px]">{formatDateTime(m.starts_at, m.timezone)}<span className="block text-faint">{m.timezone}</span></td>
                      <td><StatusPill map={MEETING_STATUS} value={m.status} /></td></tr>))}</tbody>
                </table>
              )}
            </Section>
          ) : (
            <Section bodyClassName="p-0">
              {data.opps.length === 0 ? <div className="px-4"><EmptyState title="No opportunities recorded." /></div> : (
                <ul className="divide-y divide-line">{data.opps.map((o) => (
                  <li key={o.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <Link href={`/admin/outreach/${o.prospect_id}`} className="font-medium hover:underline">{o.organisation_name}</Link>
                      <StatusPill map={OPPORTUNITY_STAGE} value={o.stage} />
                      {o.client_involvement_required && <Pill tone="accent">Client involvement</Pill>}
                      <span className="ml-auto"><EditOpportunity prospects={data.prospects} staff={data.staff} initial={{ id: o.id, prospectId: o.prospect_id, contactName: o.contact_name ?? "", description: o.description, relevantService: o.relevant_service ?? "", qualificationNotes: o.qualification_notes ?? "", stage: o.stage, nextAction: o.next_action ?? "", ownerId: o.owner_id ?? "", estimatedValue: o.estimated_value === null ? "" : String(o.estimated_value), valueCurrency: o.value_currency ?? "", clientInvolvement: o.client_involvement_required }} /></span>
                    </div>
                    <p className="mt-1 text-[13.5px]">{o.description}</p>
                    <p className="mt-0.5 text-[12.5px] text-mute">{[o.contact_name, o.relevant_service, o.owner && `Owner: ${o.owner}`, o.estimated_value !== null && `${o.value_currency ?? ""} ${o.estimated_value.toLocaleString("en-IN")}`.trim(), o.qualified_at && `Qualified ${formatDate(o.qualified_at)}`].filter(Boolean).join(" · ")}</p>
                    {o.next_action && <p className="text-[12.5px] text-ink-2">Next: {o.next_action}</p>}
                  </li>))}</ul>
              )}
            </Section>
          )}
        </div>
        <Section title={tab === "meetings" ? "Add a meeting" : "Add an opportunity"}>
          {data.prospects.length === 0 ? <EmptyState compact title="No contacted prospects yet." /> : tab === "meetings" ?
            <MeetingForm prospects={data.prospects} initial={{ prospectId: prospect ?? "", opportunityId: "", title: "", contactName: "", startsAt: toLocalInput(new Date(requestTime() + 86400000), tz).slice(0, 11) + "11:00", timezone: "", location: "", status: "proposed", participants: "", objective: "", prepNotes: "", outcome: "", nextAction: "" }} /> :
            <OpportunityForm prospects={data.prospects} staff={data.staff} initial={{ prospectId: prospect ?? "", contactName: "", description: "", relevantService: "", qualificationNotes: "", stage: "identified", nextAction: "", ownerId: user.id, estimatedValue: "", valueCurrency: "", clientInvolvement: false }} />}
        </Section>
      </div>
    </>
  );
}
