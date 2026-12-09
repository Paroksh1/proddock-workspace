import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp, qs } from "@/server/queries";
import { PageHeader, Section, EmptyState, TabLinks } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import { OutreachTable, type OutreachRow } from "./outreach-table";

export const metadata = { title: "Outreach Desk" };

const VIEWS: Record<string, { label: string; where: string }> = {
  ready: { label: "Ready", where: "approval_ok and p.outreach_status in ('not_contacted','ready') and app.outreach_block_reason(p, 'ready') is null" },
  blocked: { label: "Approved but blocked", where: "approval_ok and p.outreach_status in ('not_contacted','ready','message_prepared') and app.outreach_block_reason(p, 'ready') is not null" },
  prep: { label: "Message prepared", where: "p.outreach_status = 'message_prepared'" },
  scheduled: { label: "Scheduled", where: "p.outreach_status = 'scheduled'" },
  initial: { label: "Initial sent", where: "p.outreach_status = 'initial_sent'" },
  followups: { label: "Follow-ups due", where: "p.next_follow_up_on <= today and p.outreach_status in ('initial_sent','follow_up_pending','awaiting_response')" },
  awaiting: { label: "Awaiting response", where: "p.outreach_status in ('awaiting_response','follow_up_pending')" },
  replied: { label: "Replied", where: "(p.outreach_status = 'response_received' or p.follow_up_review_required)" },
  paused: { label: "Paused / failed", where: "p.outreach_status in ('paused','delivery_failed')" },
  completed: { label: "Completed", where: "p.outreach_status = 'completed'" },
};

export default async function OutreachDesk({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const view = VIEWS[sp(q.view) ?? "ready"] ? (sp(q.view) ?? "ready") : "ready";
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId;
  const campRaw = sp(q.campaign);
  const camp = campRaw && /^[0-9a-f-]{36}$/i.test(campRaw) ? campRaw : null;
  const data = await asUser(user.id, async (tx) => {
    const baseSql = `
      from prospects p join campaigns c on c.id = p.campaign_id join workspaces w on w.id = p.workspace_id
      cross join lateral (select (now() at time zone w.timezone)::date as today,
        (p.approval_status = 'approved' or (p.approval_status = 'not_required' and not c.approval_required)) as approval_ok) z
      where p.archived_at is null and p.current_version_id is not null and not p.do_not_contact
        and ($1::uuid is null or p.workspace_id = $1) and ($2::uuid is null or p.campaign_id = $2)`;
    const fix = (s: string) => s.replace(/\btoday\b/g, "z.today").replace(/\bapproval_ok\b/g, "z.approval_ok");
    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(VIEWS)) {
      const [r] = await tx.unsafe<{ n: number }[]>(`select count(*)::int as n ${baseSql} and ${fix(v.where)}`, [ws, camp]);
      counts[k] = r?.n ?? 0;
    }
    const rows = await tx.unsafe<OutreachRow[]>(`
      select p.id, p.organisation_name, p.project_name, p.outreach_status, p.approval_status, p.outcome, p.next_follow_up_on, p.follow_up_review_required,
        p.last_activity_at, c.name as campaign_name, w.name as workspace_name, w.timezone, c.message_approval_required, z.today::text as today,
        (select coalesce(pc.full_name, pc.job_title) || coalesce(' · ' || pc.email, '') from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact,
        (select max(e.occurred_at) from outreach_events e where e.prospect_id = p.id and e.kind in ('initial','follow_up')) as last_sent,
        (select pc.full_name from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact_name,
        array(select lower(pc.email) from prospect_contacts pc where pc.prospect_id = p.id and pc.email is not null) as emails,
        (select count(*) from outreach_events e where e.prospect_id = p.id and e.kind = 'follow_up')::int as follow_ups,
        dr.status as draft_status, dr.subject as draft_subject, dr.body as draft_body,
        app.outreach_block_reason(p, 'ready') as block_reason,
        (select v.status || coalesce(' · ' || v.provider, '') || coalesce(' · ' || to_char(v.verified_at at time zone 'UTC', 'YYYY-MM-DD'), '')
           from prospect_contacts pc join email_verifications v on v.prospect_id = p.id and v.email_normalized = pc.email_normalized
           where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort, v.verified_at desc nulls last limit 1) as verification,
        (select a.status || coalesce(' · ' || a.recipient_jurisdiction, '') || coalesce(' · conditions: ' || nullif(trim(a.conditions), ''), '')
           from prospect_contacts pc join eligibility_assessments a on a.prospect_id = p.id and a.email_normalized = pc.email_normalized
           where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort, a.assessed_on desc nulls last, a.recorded_at desc limit 1) as eligibility,
        c.settings ? 'qualification_policy' as policy
      ${baseSql.replace("cross join lateral", `left join lateral (select d.status, d.subject, d.body from outreach_drafts d where d.prospect_id = p.id and d.status <> 'superseded'
          order by case d.status when 'approved' then 0 when 'draft' then 1 else 2 end, d.version desc limit 1) dr on true
      cross join lateral`)} and ${fix(VIEWS[view]!.where)}
      order by ${view === "followups" ? "p.next_follow_up_on asc" : "p.last_activity_at desc"} limit 300`, [ws, camp]);
    const campaigns = await loadCampaignOptions(tx, ws);
    return { counts, rows, campaigns };
  });
  const base = { workspace: sp(q.workspace), campaign: camp ?? undefined };
  return (
    <>
      <PageHeader title="Outreach Desk" description="Record outreach that ProdDock carried out from its own mailbox. This platform never sends email." />
      <PageHelp
        purpose="record, in bulk, the emails ProdDock sent from its own mailbox, and the replies that came back."
        todo="Tick the prospects you emailed, press Record initial outreach (or Record follow-up), check each message and the actual send time, then record. Use Response on a row when a reply arrives."
        client="Sent emails, follow-ups and replies appear in the client's Conversations and activity. Internal notes and exceptions stay private."
        visibility="published"
      >
        Prospects that are not approved, are excluded, suppressed or marked do not contact are skipped. Where the campaign has adopted the qualification policy, the primary
        address also needs a current valid external verification and a documented eligibility assessment; the &quot;Approved but blocked&quot; view lists what is missing. To send messages written elsewhere, use Import messages: JSON or CSV with prospect_id (or email / organisation), subject and body.
      </PageHelp>
      <form method="get" className="mb-3 flex flex-wrap gap-2">
        <input type="hidden" name="view" value={view} />
        <select name="campaign" defaultValue={camp ?? ""} className="field w-auto">
          <option value="">All campaigns</option>
          {data.campaigns.map((c) => <option key={c.id} value={c.id}>{scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}`}</option>)}
        </select>
        <button className="h-8.5 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] font-medium">Filter</button>
      </form>
      <TabLinks current={view} tabs={Object.entries(VIEWS).map(([k, v]) => ({ key: k, label: v.label, count: data.counts[k], href: `/admin/outreach${qs(base, { view: k })}` }))} />
      <Section bodyClassName="p-0">
        {data.rows.length === 0 ? <div className="px-4"><EmptyState title="Nothing in this view." /></div> : <OutreachTable rows={data.rows} view={view} />}
      </Section>
    </>
  );
}
