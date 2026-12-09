import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { sp as one } from "@/server/queries";
import { PageHeader, Section, Stat, StatGrid, Pill, StatusPill, EmptyState, LinkButton } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import { RESPONSE_CATEGORY, MEETING_STATUS } from "@/lib/labels";
import { formatDate, formatDateTime, timeAgo } from "@/lib/format";
import { OnboardingChecklist, TodayActions } from "./today-client";

export const metadata: Metadata = { title: "Today" };

type Q = Record<string, string | string[] | undefined>;

export default async function TodayPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const user = await requireStaff();
  const scope = await getAdminScope(user, one(q.workspace) && one(q.workspace) !== "all" ? one(q.workspace) : undefined);
  const ws = scope.workspaceId;

  const data = await asUser(user.id, async (tx) => {
    const campaigns = await tx<{ id: string; name: string; workspace_id: string; workspace_name: string; template_max: number | null; target: number | null }[]>`
      select c.id, c.name, c.workspace_id, w.name as workspace_name, t.max_score as template_max,
             nullif(regexp_replace(coalesce(c.settings->>'daily_research_target', ''), '[^0-9]', '', 'g'), '')::int as target
      from campaigns c join workspaces w on w.id = c.workspace_id left join scorecard_templates t on t.id = c.scorecard_template_id
      where c.status = 'active' and c.archived_at is null and w.status = 'active' and app.is_workspace_staff(c.workspace_id)
        and (${ws}::uuid is null or c.workspace_id = ${ws})
      order by w.name, c.name`;
    const wanted = one(q.campaign);
    const camp = campaigns.find((c) => c.id === wanted)?.id ?? (campaigns.length === 1 ? campaigns[0]!.id : null);

    const [m] = await tx<Record<string, number>[]>`
      with p as (
        select p.*, (now() at time zone w.timezone)::date as today, w.timezone
        from prospects p join workspaces w on w.id = p.workspace_id
        where p.archived_at is null and app.is_workspace_staff(p.workspace_id)
          and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      )
      select
        (select count(*) from p where (p.created_at at time zone p.timezone)::date = p.today)::int as added_today,
        (select count(*) from p where p.current_version_id is null)::int as unpublished,
        (select count(*) from p where p.current_version_id is null and p.research_status in ('draft', 'in_progress'))::int as still_drafts,
        (select count(*) from p where p.approval_status = 'pending_approval')::int as pending,
        (select count(*) from p p2 join campaigns c on c.id = p2.campaign_id where not p2.do_not_contact and p2.current_version_id is not null
           and (p2.approval_status = 'approved' or (p2.approval_status = 'not_required' and not c.approval_required))
           and p2.outreach_status in ('not_contacted', 'message_prepared', 'ready'))::int as ready,
        (select count(*) from p where p.approval_status = 'changes_requested')::int as changes,
        (select count(*) from p where not p.do_not_contact and p.next_follow_up_on <= p.today
           and p.outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response'))::int as followups_due,
        (select count(*) from outreach_events e join workspaces w on w.id = e.workspace_id where e.kind = 'initial'
           and (e.occurred_at at time zone w.timezone)::date = (now() at time zone w.timezone)::date
           and (${ws}::uuid is null or e.workspace_id = ${ws}) and (${camp}::uuid is null or e.campaign_id = ${camp}))::int as initial_today,
        (select count(*) from outreach_events e join workspaces w on w.id = e.workspace_id where e.kind = 'follow_up'
           and (e.occurred_at at time zone w.timezone)::date = (now() at time zone w.timezone)::date
           and (${ws}::uuid is null or e.workspace_id = ${ws}) and (${camp}::uuid is null or e.campaign_id = ${camp}))::int as followups_today,
        (select count(*) from responses r join prospects x on x.id = r.prospect_id join workspaces w on w.id = r.workspace_id
           where (r.received_at at time zone w.timezone)::date = (now() at time zone w.timezone)::date
           and (${ws}::uuid is null or r.workspace_id = ${ws}) and (${camp}::uuid is null or x.campaign_id = ${camp}))::int as replies_today,
        (select count(*) from meetings mt join prospects x on x.id = mt.prospect_id where mt.starts_at between now() and now() + interval '14 days'
           and mt.status not in ('cancelled', 'completed', 'no_show')
           and (${ws}::uuid is null or mt.workspace_id = ${ws}) and (${camp}::uuid is null or x.campaign_id = ${camp}))::int as meetings`;

    const batches = await tx<{ id: string; title: string; campaign_id: string; campaign_name: string; research_date: string; status: string; n: number; drafts: number }[]>`
      select b.id, b.title, b.campaign_id, c.name as campaign_name, b.research_date::text as research_date, b.status,
             (select count(*) from prospects p where p.batch_id = b.id and p.archived_at is null)::int as n,
             (select count(*) from prospects p where p.batch_id = b.id and p.archived_at is null and p.research_status in ('draft', 'in_progress'))::int as drafts
      from batches b join campaigns c on c.id = b.campaign_id
      where b.status in ('draft', 'ready') and b.archived_at is null and app.is_workspace_staff(b.workspace_id)
        and (${ws}::uuid is null or b.workspace_id = ${ws}) and (${camp}::uuid is null or b.campaign_id = ${camp})
      order by b.research_date desc, b.created_at desc limit 6`;

    const reports = await tx<{ campaign_id: string; status: string; has_unpublished_changes: boolean; id: string }[]>`
      select distinct on (r.campaign_id) r.campaign_id, r.status, r.has_unpublished_changes, r.id
      from reports r join workspaces w on w.id = r.workspace_id
      where r.kind = 'daily' and (r.period_start at time zone w.timezone)::date = (now() at time zone w.timezone)::date
        and (${ws}::uuid is null or r.workspace_id = ${ws}) and (${camp}::uuid is null or r.campaign_id = ${camp})
      order by r.campaign_id, r.created_at desc`;

    const changes = await tx<{ id: string; organisation_name: string; campaign_name: string; at: string }[]>`
      select p.id, p.organisation_name, c.name as campaign_name, p.last_activity_at as at
      from prospects p join campaigns c on c.id = p.campaign_id
      where p.archived_at is null and p.approval_status = 'changes_requested' and app.is_workspace_staff(p.workspace_id)
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by p.last_activity_at limit 5`;
    const followups = await tx<{ id: string; organisation_name: string; next_follow_up_on: string }[]>`
      select p.id, p.organisation_name, p.next_follow_up_on::text as next_follow_up_on
      from prospects p join workspaces w on w.id = p.workspace_id
      where p.archived_at is null and not p.do_not_contact and p.next_follow_up_on <= (now() at time zone w.timezone)::date
        and p.outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response') and app.is_workspace_staff(p.workspace_id)
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by p.next_follow_up_on limit 5`;
    const replies = await tx<{ id: string; prospect_id: string; organisation_name: string; category: string; received_at: string }[]>`
      select r.id, r.prospect_id, p.organisation_name, r.category, r.received_at
      from responses r join prospects p on p.id = r.prospect_id
      where app.is_workspace_staff(r.workspace_id) and (${ws}::uuid is null or r.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by r.received_at desc limit 5`;
    const meetings = await tx<{ id: string; title: string; starts_at: string; status: string; organisation_name: string }[]>`
      select mt.id, mt.title, mt.starts_at, mt.status, p.organisation_name
      from meetings mt join prospects p on p.id = mt.prospect_id
      where mt.starts_at >= now() - interval '2 hours' and mt.status not in ('cancelled', 'completed', 'no_show') and app.is_workspace_staff(mt.workspace_id)
        and (${ws}::uuid is null or mt.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by mt.starts_at limit 5`;
    const contacted = await tx<{ id: string; name: string; campaign: string; contact: string | null; tz: string }[]>`
      select p.id, p.organisation_name as name, c.name as campaign, null::text as contact, w.timezone as tz
      from prospects p join campaigns c on c.id = p.campaign_id join workspaces w on w.id = p.workspace_id
      where p.archived_at is null and p.outreach_status not in ('not_contacted', 'message_prepared', 'ready') and app.is_workspace_staff(p.workspace_id)
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
      order by p.last_activity_at desc limit 300`;
    const openBatches = await tx<{ id: string; title: string; campaign_id: string }[]>`
      select id, title, campaign_id from batches where status in ('draft', 'ready') and archived_at is null and app.is_workspace_staff(workspace_id)
        and (${ws}::uuid is null or workspace_id = ${ws}) order by research_date desc limit 50`;
    const [steps] = await tx<Record<string, boolean>[]>`
      select
        exists (select 1 from workspaces where status = 'active' and app.is_workspace_staff(id)) as client,
        exists (select 1 from campaigns where status = 'active' and app.is_workspace_staff(workspace_id)) as campaign,
        exists (select 1 from workspace_members m where m.role in ('client_reviewer', 'client_viewer') and app.is_workspace_staff(m.workspace_id)) as login,
        exists (select 1 from prospects where app.is_workspace_staff(workspace_id)) as research,
        exists (select 1 from batches where published_at is not null and app.is_workspace_staff(workspace_id)) as published,
        exists (select 1 from approval_decisions d join profiles pr on pr.id = d.decided_by where pr.global_role = 'client' and app.is_workspace_staff(d.workspace_id)) as decisions,
        exists (select 1 from outreach_events where kind = 'initial' and app.is_workspace_staff(workspace_id)) as outreach,
        exists (select 1 from reports where status = 'published' and app.is_workspace_staff(workspace_id)) as report`;
    // Qualification indicators: only campaigns that adopted the policy, only prospects still in play.
    const qual = await tx<{ state: string; n: number; outreach_blocked: number }[]>`
      select r->>'state' as state, count(*)::int as n,
             count(*) filter (where (p.approval_status = 'approved' or (p.approval_status = 'not_required' and not c.approval_required))
                              and p.outreach_status in ('not_contacted', 'message_prepared', 'ready')
                              and app.outreach_block_reason(p, 'ready') is not null)::int as outreach_blocked
      from prospects p join campaigns c on c.id = p.campaign_id
      cross join lateral app.prospect_readiness(p.id) r
      where p.archived_at is null and c.archived_at is null and c.status = 'active' and c.settings ? 'qualification_policy'
        and app.is_workspace_staff(p.workspace_id)
        and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp})
        and p.outcome not in ('meeting_booked', 'meeting_completed', 'closed_won', 'closed_lost', 'not_interested', 'do_not_contact')
      group by 1`;
    const [extra] = await tx<{ held_back: number; bounces_7d: number; suppressions_7d: number }[]>`
      select
        (select count(*) from prospects p where p.archived_at is null and p.batch_id is null and p.current_version_id is null
           and p.research_model = 'current' and app.is_workspace_staff(p.workspace_id)
           and (${ws}::uuid is null or p.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp}))::int as held_back,
        (select count(*) from email_verifications v join prospects p on p.id = v.prospect_id where v.origin = 'delivery_failure' and v.recorded_at > now() - interval '7 days'
           and app.is_workspace_staff(v.workspace_id)
           and (${ws}::uuid is null or v.workspace_id = ${ws}) and (${camp}::uuid is null or p.campaign_id = ${camp}))::int as bounces_7d,
        (select count(*) from exclusions e where e.is_suppression and e.lifted_at is null and e.added_at > now() - interval '7 days'
           and app.is_workspace_staff(e.workspace_id) and (${ws}::uuid is null or e.workspace_id = ${ws}))::int as suppressions_7d`;
    return { qual, extra: extra!, campaigns, camp, m: m!, batches, reports, changes, followups, replies, meetings, contacted, openBatches, steps: steps! };
  });

  const { m, camp } = data;
  const inScope = camp ? data.campaigns.filter((c) => c.id === camp) : data.campaigns;
  const target = inScope.reduce((s, c) => s + (c.target ?? 0), 0);
  const published = data.reports.filter((r) => r.status === "published").length;
  const reportStatus = inScope.length === 0 ? "—" : camp
    ? data.reports[0] ? (data.reports[0].status === "published" ? (data.reports[0].has_unpublished_changes ? "Edited since publishing" : "Published") : "Draft started") : "Not started"
    : `${published} of ${inScope.length} published`;
  const todaysBatch = data.batches[0] ?? null;
  const campQs = (extra = "") => `${camp ? `campaign=${camp}` : ""}${extra}`;
  const s = data.steps;
  const qn = (...states: string[]) => data.qual.filter((x) => states.includes(x.state)).reduce((a, x) => a + x.n, 0);
  const qualOn = data.qual.length > 0;
  const outreachBlocked = data.qual.reduce((a, x) => a + x.outreach_blocked, 0);
  const qHref = (state?: string) => `/admin/qualification?${campQs(state ? `&state=${state}` : "")}`;

  return (
    <>
      <PageHeader title="Today" description={scope.workspace ? `Daily operations for ${scope.workspace.name}.` : "Daily operations across your client workspaces."} />
      <OnboardingChecklist steps={[
        { label: "Create client", done: s.client, href: "/admin/clients/new" },
        { label: "Set up campaign", done: s.campaign, href: "/admin/campaigns/new" },
        { label: "Create client login", done: s.login, href: "/admin/clients" },
        { label: "Import research", done: s.research, href: "/admin/import" },
        { label: "Publish first batch", done: s.published, href: "/admin/batches" },
        { label: "Review client decisions", done: s.decisions, href: "/admin/approvals" },
        { label: "Record outreach", done: s.outreach, href: "/admin/outreach" },
        { label: "Publish progress update", done: s.report, href: "/admin/reports" },
      ]} />
      <PageHelp
        purpose="your daily starting point: what needs doing today, and one-click actions."
        todo="Pick a campaign, import or add today's research, publish the batch, act on client decisions, record outreach and replies, then publish the daily update."
        client="Nothing on this page. Each action says whether it publishes anything."
        visibility="mixed"
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
        {scope.workspaces.length > 1 && (
          <label className="max-w-full text-[12.5px]"><span className="label">Workspace</span>
            <select name="workspace" defaultValue={ws ?? "all"} className="field !w-auto">
              <option value="all">All workspaces</option>
              {scope.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
        )}
        <label className="max-w-full text-[12.5px]"><span className="label">Campaign</span>
          <select name="campaign" defaultValue={camp ?? ""} className="field !w-auto">
            <option value="">All active campaigns</option>
            {data.campaigns.map((c) => <option key={c.id} value={c.id}>{ws ? c.name : `${c.workspace_name} · ${c.name}`}</option>)}
          </select>
        </label>
        <button className="h-9 rounded-[6px] border border-line px-3 text-[13px] hover:bg-paper-2">Show</button>
      </form>

      {data.campaigns.length === 0 ? (
        <EmptyState title="No active campaign yet." action={<LinkButton href="/admin/campaigns/new" variant="primary">Set up a campaign</LinkButton>}>
          Set a campaign to Active to start daily work.
        </EmptyState>
      ) : (
        <>
          <div className="mb-5">
            <TodayActions
              campaignId={camp}
              campaigns={data.campaigns.map((c) => ({ id: c.id, name: c.name, workspaceId: c.workspace_id, workspaceName: c.workspace_name, scoreMax: c.template_max === null ? null : Number(c.template_max) }))}
              batches={data.openBatches}
              responseProspects={data.contacted}
              importHref={`/admin/import${camp ? `?campaign=${camp}` : ""}`}
              batchHref={todaysBatch ? `/admin/batches/${todaysBatch.id}` : null}
              reportHref={`/admin/reports/today${camp ? `?campaign=${camp}` : ""}`}
            />
          </div>

          <StatGrid cols={4}>
            <Stat label="Today's research target" value={target ? `${m.added_today} / ${target}` : m.added_today} hint={target ? "added today / target" : "added today (no target set)"} href={`/admin/prospects?${campQs()}`} />
            <Stat label="Unpublished research" value={m.unpublished} hint={m.still_drafts ? `${m.still_drafts} still marked draft` : undefined} href={todaysBatch ? `/admin/batches/${todaysBatch.id}` : "/admin/batches"} emphasis={m.unpublished > 0} />
            <Stat label="Pending client approval" value={m.pending} href={`/admin/approvals?view=pending&${campQs()}`} />
            <Stat label="Client changes requested" value={m.changes} href={`/admin/approvals?view=changes&${campQs()}`} emphasis={m.changes > 0} />
            <Stat label="Approved, ready for outreach" value={m.ready} href={`/admin/outreach?view=ready&${campQs()}`} emphasis={m.ready > 0} />
            <Stat label="Initial emails recorded today" value={m.initial_today} hint={m.followups_today ? `+ ${m.followups_today} follow-ups` : undefined} href={`/admin/outreach?${campQs()}`} />
            <Stat label="Follow-ups due" value={m.followups_due} href={`/admin/outreach?view=followups&${campQs()}`} emphasis={m.followups_due > 0} />
            <Stat label="Replies recorded today" value={m.replies_today} href="/admin/responses" />
            <Stat label="Upcoming meetings (14 days)" value={m.meetings} href="/admin/meetings" />
            <Stat label="Daily update" value={reportStatus} href={`/admin/reports/today${camp ? `?campaign=${camp}` : ""}`} />
          </StatGrid>

          {qualOn && (
            <>
              <h2 className="eyebrow mb-2 mt-6">Qualification and verification</h2>
              <StatGrid cols={4}>
                <Stat label="Research or qualification incomplete" value={qn("research_incomplete", "qualification_failed")} href={qHref("research_incomplete")} />
                <Stat label="Contact or verification needed" value={qn("contact_unavailable", "verification_incomplete", "verification_failed")} href={qHref("verification_incomplete")} emphasis={qn("contact_unavailable", "verification_incomplete", "verification_failed") > 0} />
                <Stat label="Re-verification due" value={qn("reverification_required")} href={qHref("reverification_required")} emphasis={qn("reverification_required") > 0} />
                <Stat label="Eligibility review required" value={qn("eligibility_review_required")} href={qHref("eligibility_review_required")} emphasis={qn("eligibility_review_required") > 0} />
                <Stat label="Approved but blocked from outreach" value={outreachBlocked} hint="verification, eligibility or suppression" href={`/admin/outreach?view=blocked&${campQs()}`} emphasis={outreachBlocked > 0} />
                <Stat label="Kept out of batches for correction" value={data.extra.held_back} href={qHref()} />
                <Stat label="Hard bounces (7 days)" value={data.extra.bounces_7d} href={qHref("verification_failed")} />
                <Stat label="New suppressions (7 days)" value={data.extra.suppressions_7d} href="/admin/clients" />
              </StatGrid>
            </>
          )}

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Section title="Open research batches" description="Drafts waiting to be reviewed and published." actions={<Link className="text-[13px] underline" href="/admin/batches">All batches</Link>}>
              {data.batches.length === 0 ? <p className="text-[13px] text-mute">No open batches. Importing research creates today&apos;s batch automatically.</p> : (
                <ul className="divide-y divide-line text-[13px]">
                  {data.batches.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0"><Link className="font-medium underline-offset-2 hover:underline" href={`/admin/batches/${b.id}`}>{b.title}</Link>
                        <span className="block text-[12px] text-mute">{camp ? "" : `${b.campaign_name} · `}{formatDate(b.research_date)}</span></span>
                      <span className="flex shrink-0 gap-1"><Pill>{b.n} prospects</Pill>{b.drafts > 0 && <Pill tone="caution">{b.drafts} draft</Pill>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Client changes requested" actions={<Link className="text-[13px] underline" href="/admin/approvals?view=changes">All</Link>}>
              {data.changes.length === 0 ? <p className="text-[13px] text-mute">None waiting.</p> : (
                <ul className="divide-y divide-line text-[13px]">{data.changes.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3 py-2"><Link className="font-medium hover:underline" href={`/admin/prospects/${c.id}`}>{c.organisation_name}</Link><span className="text-mute">{timeAgo(c.at)}</span></li>
                ))}</ul>
              )}
            </Section>
            <Section title="Follow-ups due" actions={<Link className="text-[13px] underline" href="/admin/outreach?view=followups">Outreach Desk</Link>}>
              {data.followups.length === 0 ? <p className="text-[13px] text-mute">None due.</p> : (
                <ul className="divide-y divide-line text-[13px]">{data.followups.map((f) => (
                  <li key={f.id} className="flex justify-between gap-3 py-2"><Link className="font-medium hover:underline" href={`/admin/outreach/${f.id}`}>{f.organisation_name}</Link><span className="text-mute">Due {formatDate(f.next_follow_up_on)}</span></li>
                ))}</ul>
              )}
            </Section>
            <Section title="Latest replies" actions={<Link className="text-[13px] underline" href="/admin/responses">Responses</Link>}>
              {data.replies.length === 0 ? <p className="text-[13px] text-mute">No replies recorded yet.</p> : (
                <ul className="divide-y divide-line text-[13px]">{data.replies.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2"><Link className="font-medium hover:underline" href={`/admin/outreach/${r.prospect_id}`}>{r.organisation_name}</Link>
                    <span className="flex items-center gap-2"><StatusPill map={RESPONSE_CATEGORY} value={r.category} /><span className="text-mute">{timeAgo(r.received_at)}</span></span></li>
                ))}</ul>
              )}
            </Section>
            <Section title="Upcoming meetings" actions={<Link className="text-[13px] underline" href="/admin/meetings">Meetings</Link>}>
              {data.meetings.length === 0 ? <p className="text-[13px] text-mute">No meetings scheduled.</p> : (
                <ul className="divide-y divide-line text-[13px]">{data.meetings.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 py-2"><Link className="font-medium hover:underline" href={`/admin/meetings/${x.id}`}>{x.organisation_name}: {x.title}</Link>
                    <span className="flex items-center gap-2"><StatusPill map={MEETING_STATUS} value={x.status} /><span className="text-mute">{formatDateTime(x.starts_at)}</span></span></li>
                ))}</ul>
              )}
            </Section>
          </div>
        </>
      )}
    </>
  );
}
