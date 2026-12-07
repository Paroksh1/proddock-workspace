import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadStaff, sp, qs } from "@/server/queries";
import { PageHeader, Section, EmptyState, StatusPill, Pill } from "@/components/ui";
import { RESPONSE_CATEGORY, options } from "@/lib/labels";
import { formatDateTime, toLocalInput } from "@/lib/format";
import { ResponseForm } from "./response-form";

export const metadata = { title: "Responses" };

export default async function ResponsesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId;
  const cat = sp(q.category);
  const pRaw = sp(q.prospect);
  const prospect = pRaw && /^[0-9a-f-]{36}$/i.test(pRaw) ? pRaw : null;
  const data = await asUser(user.id, async (tx) => {
    const rows = await tx<{ id: string; prospect_id: string; organisation_name: string; workspace_name: string; timezone: string; contact_name: string | null; received_at: string; recorded_at: string; subject: string | null; content: string; category: string; interpretation: string | null; recommended_action: string | null; follow_up_required: boolean; client_attention_required: boolean; assignee: string | null; by: string | null }[]>`
      select r.id, r.prospect_id, p.organisation_name, w.name as workspace_name, w.timezone, r.contact_name, r.received_at, r.recorded_at, r.subject, r.content, r.category,
             r.interpretation, r.recommended_action, r.follow_up_required, r.client_attention_required, a.full_name as assignee, b.full_name as by
      from responses r join prospects p on p.id = r.prospect_id join workspaces w on w.id = r.workspace_id
      left join profiles a on a.id = r.assigned_to left join profiles b on b.id = r.recorded_by
      where (${ws}::uuid is null or r.workspace_id = ${ws}) and (${cat ?? null}::text is null or r.category = ${cat ?? null})
        and (${prospect}::uuid is null or r.prospect_id = ${prospect})
      order by r.received_at desc limit 200`;
    const prospects = await tx<{ id: string; label: string; timezone: string; contacts: { id: string; name: string }[] }[]>`
      select p.id, w.name || ' · ' || p.organisation_name as label, w.timezone,
        coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(c.full_name, c.job_title)) order by c.is_primary desc, c.sort) from prospect_contacts c where c.prospect_id = p.id), '[]'::jsonb) as contacts
      from prospects p join workspaces w on w.id = p.workspace_id
      where p.archived_at is null and p.current_version_id is not null and (${ws}::uuid is null or p.workspace_id = ${ws})
        and (exists (select 1 from outreach_events e where e.prospect_id = p.id) or p.id = ${prospect}::uuid)
      order by w.name, p.organisation_name`;
    const staff = await loadStaff(tx, ws);
    return { rows, prospects, staff };
  });
  const tz = data.prospects.find((p) => p.id === prospect)?.timezone ?? data.prospects[0]?.timezone ?? "UTC";
  return (
    <>
      <PageHeader title="Responses" description="Replies received in the external mailbox, recorded here with ProdDock's interpretation. This is a recorded history, not an inbox." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          <form method="get" className="mb-3 flex flex-wrap gap-2">
            {prospect && <input type="hidden" name="prospect" value={prospect} />}
            <select name="category" defaultValue={cat ?? ""} className="field w-auto"><option value="">All categories</option>{options(RESPONSE_CATEGORY).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <button className="h-8.5 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] font-medium">Filter</button>
            {(cat || prospect) && <Link href={`/admin/responses${qs({ workspace: sp(q.workspace) })}`} className="link self-center text-[13px]">Clear</Link>}
          </form>
          <Section bodyClassName="p-0">
            {data.rows.length === 0 ? <div className="px-4"><EmptyState title="No responses recorded." /></div> : (
              <ul className="divide-y divide-line">{data.rows.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <Link href={`/admin/outreach/${r.prospect_id}`} className="font-medium hover:underline">{r.organisation_name}</Link>
                    <StatusPill map={RESPONSE_CATEGORY} value={r.category} />
                    {r.client_attention_required && <Pill tone="accent">Client attention</Pill>}
                    {r.follow_up_required && <Pill tone="caution">Follow-up required</Pill>}
                    <span className="ml-auto text-[12px] text-mute">{formatDateTime(r.received_at, r.timezone)}</span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-mute">{scope.workspaceId ? "" : `${r.workspace_name} · `}{r.contact_name ?? "Contact"}{r.subject ? ` · ${r.subject}` : ""}</p>
                  <p className="mt-1 line-clamp-3 whitespace-pre-line text-[13.5px]">{r.content}</p>
                  {r.interpretation && <p className="mt-1 text-[12.5px] text-ink-2">Interpretation: {r.interpretation}</p>}
                  {r.recommended_action && <p className="text-[12.5px] text-ink-2">Next: {r.recommended_action}{r.assignee ? ` (${r.assignee})` : ""}</p>}
                  <p className="mt-1 text-[11.5px] text-faint">Recorded {formatDateTime(r.recorded_at, r.timezone)}{r.by ? ` by ${r.by}` : ""}</p>
                </li>))}</ul>
            )}
          </Section>
        </div>
        <Section title="Record a response" description="Enter the time it was received in the mailbox.">
          {data.prospects.length === 0 ? <EmptyState compact title="No contacted prospects yet." /> :
            <ResponseForm prospects={data.prospects} staff={data.staff} defaultProspect={prospect ?? ""} now={toLocalInput(new Date(), tz)} tz={tz} />}
        </Section>
      </div>
    </>
  );
}
