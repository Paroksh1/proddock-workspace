import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { loadComments } from "@/server/queries";
import { PageHeader, Section, StatusPill, LinkButton } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { MEETING_STATUS } from "@/lib/labels";
import { formatDateTime, toLocalInput } from "@/lib/format";
import { MeetingForm } from "../forms";
import { loadMeetingProspects } from "../load";

export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const [m] = await tx<{ id: string; workspace_id: string; prospect_id: string; opportunity_id: string | null; title: string; contact_name: string | null; starts_at: string; timezone: string; location: string | null; status: string; participants: string | null; objective: string | null; prep_notes: string | null; outcome: string | null; next_action: string | null; organisation_name: string; confirmed_at: string | null; completed_at: string | null }[]>`
      select m.*, p.organisation_name from meetings m join prospects p on p.id = m.prospect_id where m.id = ${id}`;
    if (!m) return null;
    return { m, prospects: await loadMeetingProspects(tx, m.workspace_id), comments: await loadComments(tx, "meeting", id) };
  });
  if (!data) notFound();
  const { m } = data;
  const ws = await getWorkspaceById(user, m.workspace_id);
  return (
    <>
      <PageHeader crumbs={[{ label: "Meetings & Opportunities", href: "/admin/meetings" }, { label: m.title }]} title={m.title}
        description={`${m.organisation_name} · ${formatDateTime(m.starts_at, m.timezone)} (${m.timezone})`}
        meta={<><StatusPill map={MEETING_STATUS} value={m.status} />{m.confirmed_at && <span className="text-[12.5px] text-mute">Confirmed {formatDateTime(m.confirmed_at, ws.timezone)}</span>}</>}
        actions={<LinkButton href={`/admin/outreach/${m.prospect_id}`}>Prospect outreach</LinkButton>} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="panel px-5 py-5">
          <MeetingForm prospects={data.prospects} initial={{ id, prospectId: m.prospect_id, opportunityId: m.opportunity_id ?? "", title: m.title, contactName: m.contact_name ?? "", startsAt: toLocalInput(m.starts_at, m.timezone), timezone: m.timezone, location: m.location ?? "", status: m.status, participants: m.participants ?? "", objective: m.objective ?? "", prepNotes: m.prep_notes ?? "", outcome: m.outcome ?? "", nextAction: m.next_action ?? "" }} />
        </div>
        <Section title="Discussion"><CommentThreads threads={data.comments} workspaceId={m.workspace_id} targetType="meeting" targetId={id} tz={ws.timezone} viewerIsStaff canComment /></Section>
      </div>
    </>
  );
}
