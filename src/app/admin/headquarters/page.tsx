import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadHqTasks } from "@/server/hq";
import { PageHeader, Section, Stat, StatGrid, EmptyState, Pill, StatusPill, cx, Notice } from "@/components/ui";
import { RESPONSE_CATEGORY, MEETING_STATUS } from "@/lib/labels";
import { formatDate, formatDateTime, timeAgo, ymdInTz, requestTime } from "@/lib/format";

export const metadata: Metadata = { title: "Task overview" };

type SP = { workspace?: string; owner?: string; campaign?: string; priority?: string; due?: string; denied?: string };

export default async function Headquarters({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireStaff();
  const scope = await getAdminScope(user, sp.workspace && sp.workspace !== "all" ? sp.workspace : undefined);
  const ws = scope.workspaceId;

  const data = await asUser(user.id, async (tx) => {
    const [stats] = await tx<Record<string, number>[]>`
      select
        (select count(*) from workspaces where status = 'active' and (${ws}::uuid is null or id = ${ws}))::int as clients,
        (select count(*) from campaigns where status = 'active' and (${ws}::uuid is null or workspace_id = ${ws}))::int as campaigns,
        (select count(*) from prospects p join workspaces w on w.id = p.workspace_id where p.archived_at is null
           and (p.created_at at time zone w.timezone)::date = (now() at time zone w.timezone)::date and (${ws}::uuid is null or p.workspace_id = ${ws}))::int as added_today,
        (select count(*) from prospects where archived_at is null and research_status = 'ready_for_review' and (${ws}::uuid is null or workspace_id = ${ws}))::int as internal_review,
        (select count(*) from prospects where archived_at is null and approval_status = 'pending_approval' and (${ws}::uuid is null or workspace_id = ${ws}))::int as pending_client,
        (select count(*) from prospects where archived_at is null and not do_not_contact and current_version_id is not null
           and approval_status in ('approved','not_required') and outreach_status in ('not_contacted','message_prepared','ready')
           and (${ws}::uuid is null or workspace_id = ${ws}))::int as awaiting_outreach,
        (select count(*) from prospects p join workspaces w on w.id = p.workspace_id where p.archived_at is null and not p.do_not_contact
           and p.next_follow_up_on <= (now() at time zone w.timezone)::date and p.outreach_status in ('initial_sent','follow_up_pending','awaiting_response')
           and (${ws}::uuid is null or p.workspace_id = ${ws}))::int as followups_due,
        (select count(*) from prospects where archived_at is null and approval_status = 'changes_requested' and (${ws}::uuid is null or workspace_id = ${ws}))::int as feedback,
        (select count(*) from responses where recorded_at > now() - interval '48 hours' and (${ws}::uuid is null or workspace_id = ${ws}))::int as new_replies,
        (select count(*) from meetings where starts_at between now() and now() + interval '14 days' and status not in ('cancelled','completed','no_show') and (${ws}::uuid is null or workspace_id = ${ws}))::int as upcoming_meetings`;
    const tasks = await loadHqTasks(tx, ws);
    const replies = await tx<{ id: string; prospect_id: string; organisation_name: string; workspace_name: string; category: string; received_at: string; contact_name: string | null; timezone: string }[]>`
      select r.id, r.prospect_id, p.organisation_name, w.name as workspace_name, r.category, r.received_at, r.contact_name, w.timezone
      from responses r join prospects p on p.id = r.prospect_id join workspaces w on w.id = r.workspace_id
      where (${ws}::uuid is null or r.workspace_id = ${ws}) order by r.received_at desc limit 6`;
    const meetings = await tx<{ id: string; title: string; starts_at: string; timezone: string; status: string; organisation_name: string; workspace_name: string }[]>`
      select m.id, m.title, m.starts_at, m.timezone, m.status, p.organisation_name, w.name as workspace_name
      from meetings m join prospects p on p.id = m.prospect_id join workspaces w on w.id = m.workspace_id
      where m.starts_at >= now() - interval '1 day' and m.status not in ('cancelled','completed','no_show')
        and (${ws}::uuid is null or m.workspace_id = ${ws}) order by m.starts_at limit 6`;
    const activity = await tx<{ id: string; summary: string; created_at: string; actor: string | null; workspace_name: string | null; client_visible: boolean }[]>`
      select a.id, a.summary, a.created_at, pr.full_name as actor, w.name as workspace_name, a.client_visible
      from audit_events a left join profiles pr on pr.id = a.actor_id left join workspaces w on w.id = a.workspace_id
      where (${ws}::uuid is null or a.workspace_id = ${ws}) and pr.global_role = 'client'
      order by a.created_at desc limit 8`;
    const staff = await tx<{ id: string; full_name: string }[]>`select id, full_name from profiles where global_role <> 'client' and is_active order by full_name`;
    const campaigns = await tx<{ id: string; name: string; workspace_name: string }[]>`
      select c.id, c.name, w.name as workspace_name from campaigns c join workspaces w on w.id = c.workspace_id
      where c.status = 'active' and (${ws}::uuid is null or c.workspace_id = ${ws}) order by w.name, c.name`;
    return { stats: stats!, tasks, replies, meetings, activity, staff, campaigns };
  });

  const today = ymdInTz(new Date(), "UTC");
  const weekAhead = new Date(requestTime() + 7 * 864e5).toISOString().slice(0, 10);
  let tasks = data.tasks;
  if (sp.owner) tasks = tasks.filter((t) => t.ownerId === sp.owner);
  if (sp.campaign) tasks = tasks.filter((t) => t.campaignId === sp.campaign);
  if (sp.priority === "high" || sp.priority === "normal") tasks = tasks.filter((t) => t.priority === sp.priority);
  if (sp.due === "overdue") tasks = tasks.filter((t) => t.due && t.due < today);
  if (sp.due === "today") tasks = tasks.filter((t) => t.due && t.due <= today);
  if (sp.due === "week") tasks = tasks.filter((t) => t.due && t.due <= weekAhead);
  tasks = [...tasks].sort((a, b) => (a.priority === b.priority ? (a.due ?? "9999").localeCompare(b.due ?? "9999") : a.priority === "high" ? -1 : 1));
  const s = data.stats;
  const filtered = !!(sp.owner || sp.campaign || sp.priority || sp.due);

  return (
    <>
      <PageHeader
        title="Task overview"
        description={scope.workspace ? `Every open task for ${scope.workspace.name}, by owner and due date.` : "Every open task across client workspaces, by owner and due date."}
        crumbs={[{ label: "Today", href: "/admin" }, { label: "Task overview" }]}
      />
      {sp.denied && <Notice tone="caution" className="mb-4">That area is limited to super admins.</Notice>}

      <StatGrid cols={5}>
        <Stat label="Active clients" value={s.clients} href="/admin/clients" />
        <Stat label="Active campaigns" value={s.campaigns} href="/admin/campaigns" />
        <Stat label="Prospects added today" value={s.added_today} href="/admin/prospects?added=today" />
        <Stat label="Pending internal review" value={s.internal_review} href="/admin/prospects?research=ready_for_review" />
        <Stat label="Pending client approval" value={s.pending_client} href="/admin/approvals?view=pending" />
        <Stat label="Approved, awaiting outreach" value={s.awaiting_outreach} href="/admin/outreach?view=ready" emphasis={s.awaiting_outreach > 0} />
        <Stat label="Follow-ups due" value={s.followups_due} href="/admin/outreach?view=followups" emphasis={s.followups_due > 0} />
        <Stat label="Client feedback to action" value={s.feedback} href="/admin/approvals?view=changes" emphasis={s.feedback > 0} />
        <Stat label="Replies recorded (48 h)" value={s.new_replies} href="/admin/responses" />
        <Stat label="Upcoming meetings (14 days)" value={s.upcoming_meetings} href="/admin/meetings" />
      </StatGrid>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Section
          title="Operational tasks"
          description="Generated from current records. They clear themselves when the underlying work is done."
          bodyClassName="p-0"
        >
          <form className="no-print flex flex-wrap items-end gap-2 border-b border-line px-4 py-3" method="get">
            {sp.workspace && <input type="hidden" name="workspace" value={sp.workspace} />}
            <FilterSelect name="owner" label="Assigned" value={sp.owner} options={data.staff.map((p) => ({ value: p.id, label: p.full_name }))} />
            <FilterSelect name="campaign" label="Campaign" value={sp.campaign} options={data.campaigns.map((c) => ({ value: c.id, label: scope.workspace ? c.name : `${c.workspace_name} · ${c.name}` }))} />
            <FilterSelect name="priority" label="Priority" value={sp.priority} options={[{ value: "high", label: "High" }, { value: "normal", label: "Normal" }]} />
            <FilterSelect name="due" label="Due" value={sp.due} options={[{ value: "overdue", label: "Overdue" }, { value: "today", label: "Due today or earlier" }, { value: "week", label: "Due within 7 days" }]} />
            <button className="h-8 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] hover:bg-surface-2">Apply</button>
            {filtered && <Link href={sp.workspace ? `/admin/headquarters?workspace=${sp.workspace}` : "/admin/headquarters"} className="h-8 px-1 text-[13px] leading-8 text-mute hover:text-ink">Clear</Link>}
          </form>
          {tasks.length === 0 ? (
            <div className="px-4">
              <EmptyState title={filtered ? "No tasks match these filters." : "Nothing needs attention right now."}>
                {filtered ? "Try clearing a filter." : "Tasks appear here when prospects await review, outreach is due, or a client leaves feedback."}
              </EmptyState>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {tasks.map((t) => (
                <li key={t.key}>
                  <Link href={t.href} className="group flex items-start gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <span aria-hidden className={cx("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", t.priority === "high" ? "bg-accent" : "bg-faint")} />
                    <span className="min-w-0 flex-1">
                      <span className="text-[13.5px]">
                        <span className="font-medium">{t.workspaceName}:</span> {t.label}
                      </span>
                      <span className="mt-0.5 block text-[12px] text-mute">
                        {t.campaignName}
                        {t.ownerName && <> · {t.ownerName}</>}
                        {t.due && <> · {t.due < today ? <span className="text-neg">due {formatDate(t.due)}</span> : `due ${formatDate(t.due)}`}</>}
                      </span>
                    </span>
                    {t.priority === "high" && <Pill tone="accent">High</Pill>}
                    <ArrowUpRight aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint group-hover:text-ink" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <div className="space-y-5">
          <Section title="Recent client activity" bodyClassName="p-0">
            {data.activity.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No client activity yet." /></div>
            ) : (
              <ul className="divide-y divide-line">
                {data.activity.map((a) => (
                  <li key={a.id} className="px-4 py-2.5">
                    <p className="text-[13px]">{a.summary}</p>
                    <p className="mt-0.5 text-[12px] text-mute">{a.workspace_name} · {timeAgo(a.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Latest replies" actions={<Link href="/admin/responses" className="text-[12.5px] text-mute hover:text-ink">All</Link>} bodyClassName="p-0">
            {data.replies.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No replies recorded yet." /></div>
            ) : (
              <ul className="divide-y divide-line">
                {data.replies.map((r) => (
                  <li key={r.id}>
                    <Link href={`/admin/prospects/${r.prospect_id}?tab=conversation`} className="block px-4 py-2.5 hover:bg-surface-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium">{r.organisation_name}</span>
                        <StatusPill map={RESPONSE_CATEGORY} value={r.category} />
                      </div>
                      <p className="mt-0.5 text-[12px] text-mute">{r.workspace_name} · {r.contact_name ?? "Contact"} · {formatDateTime(r.received_at, r.timezone)}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Upcoming meetings" actions={<Link href="/admin/meetings" className="text-[12.5px] text-mute hover:text-ink">All</Link>} bodyClassName="p-0">
            {data.meetings.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No meetings scheduled." /></div>
            ) : (
              <ul className="divide-y divide-line">
                {data.meetings.map((m) => (
                  <li key={m.id}>
                    <Link href={`/admin/meetings/${m.id}`} className="block px-4 py-2.5 hover:bg-surface-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium">{m.title}</span>
                        <StatusPill map={MEETING_STATUS} value={m.status} />
                      </div>
                      <p className="mt-0.5 text-[12px] text-mute">{m.workspace_name} · {formatDateTime(m.starts_at, m.timezone)} ({m.timezone})</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}

function FilterSelect({ name, label, value, options }: { name: string; label: string; value?: string; options: { value: string; label: string }[] }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11.5px] text-mute">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field h-8 w-auto min-w-[140px] py-0 text-[13px]">
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}
