import "server-only";
import type { Tx } from "@/lib/db";

export interface HqTask {
  key: string;
  workspaceId: string;
  workspaceName: string;
  campaignId: string | null;
  campaignName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  priority: "high" | "normal";
  due: string | null; // YYYY-MM-DD
  label: string;
  href: string;
  count: number;
}

interface Row {
  workspace_id: string;
  workspace_name: string;
  campaign_id: string;
  campaign_name: string;
  owner_id: string | null;
  owner_name: string | null;
  today: string;
  pending_approval: number;
  oldest_pending: string | null;
  changes_requested: number;
  ready_for_outreach: number;
  followups_due: number;
  earliest_followup: string | null;
  internal_review: number;
  holds_reached: number;
  reply_review: number;
  ready_batches: number;
  report_today: boolean;
  working_today: boolean;
  open_client_threads: number;
}

/** Operational tasks derived from stored records (no separate task list to maintain). */
export async function loadHqTasks(tx: Tx, workspaceId: string | null): Promise<HqTask[]> {
  const rows = await tx<Row[]>`
    with c as (
      select c.id, c.name, c.workspace_id, c.assigned_staff_id, c.settings, w.name as ws_name, w.timezone,
             (now() at time zone w.timezone)::date as today
      from campaigns c join workspaces w on w.id = c.workspace_id
      where c.status = 'active' and w.status = 'active' and (${workspaceId}::uuid is null or c.workspace_id = ${workspaceId})
    )
    select c.workspace_id, c.ws_name as workspace_name, c.id as campaign_id, c.name as campaign_name,
      c.assigned_staff_id as owner_id, pr.full_name as owner_name, c.today::text as today,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.approval_status = 'pending_approval')::int as pending_approval,
      (select min(p.last_published_at)::date::text from prospects p where p.campaign_id = c.id and p.archived_at is null and p.approval_status = 'pending_approval') as oldest_pending,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.approval_status = 'changes_requested')::int as changes_requested,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and not p.do_not_contact
         and p.approval_status in ('approved', 'not_required') and p.current_version_id is not null
         and p.outreach_status in ('not_contacted', 'message_prepared', 'ready'))::int as ready_for_outreach,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and not p.do_not_contact
         and p.next_follow_up_on <= c.today and p.outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response'))::int as followups_due,
      (select min(p.next_follow_up_on)::text from prospects p where p.campaign_id = c.id and p.archived_at is null and not p.do_not_contact
         and p.next_follow_up_on <= c.today and p.outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response')) as earliest_followup,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.research_status = 'ready_for_review')::int as internal_review,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.approval_status = 'on_hold' and p.hold_revisit_on <= c.today)::int as holds_reached,
      (select count(*) from prospects p where p.campaign_id = c.id and p.archived_at is null and p.follow_up_review_required)::int as reply_review,
      (select count(*) from batches b where b.campaign_id = c.id and b.status = 'ready')::int as ready_batches,
      exists (select 1 from report_revisions r where r.campaign_id = c.id and (r.published_at at time zone c.timezone)::date = c.today) as report_today,
      (coalesce(c.settings->'working_days', '["Mon","Tue","Wed","Thu","Fri"]'::jsonb) ? to_char(c.today, 'Dy')) as working_today,
      (select count(*) from comments cm where cm.workspace_id = c.workspace_id and cm.parent_id is null and cm.resolved_at is null
         and cm.visibility = 'shared'
         and coalesce((select r.author_is_staff from comments r where r.parent_id = cm.id order by r.created_at desc limit 1), cm.author_is_staff) = false
         and (cm.target_type <> 'prospect' or exists (select 1 from prospects p where p.id = cm.target_id and p.campaign_id = c.id))
         and (cm.target_type <> 'batch' or exists (select 1 from batches b where b.id = cm.target_id and b.campaign_id = c.id))
      )::int as open_client_threads
    from c left join profiles pr on pr.id = c.assigned_staff_id
    order by c.ws_name, c.name`;

  const tasks: HqTask[] = [];
  for (const r of rows) {
    const base = {
      workspaceId: r.workspace_id, workspaceName: r.workspace_name, campaignId: r.campaign_id, campaignName: r.campaign_name,
      ownerId: r.owner_id, ownerName: r.owner_name,
    };
    const q = `workspace=${r.workspace_id}&campaign=${r.campaign_id}`;
    const add = (key: string, count: number, label: string, href: string, priority: "high" | "normal", due: string | null) => {
      if (count > 0) tasks.push({ ...base, key: `${r.campaign_id}:${key}`, count, label, href, priority, due });
    };
    const s = (n: number) => (n === 1 ? "" : "s");
    add("changes", r.changes_requested, `${r.changes_requested} prospect revision${s(r.changes_requested)} requested`, `/admin/approvals?view=changes&${q}`, "high", r.today);
    add("threads", r.open_client_threads, `${r.open_client_threads} client comment${s(r.open_client_threads)} awaiting a reply`, `/admin/approvals?view=feedback&${q}`, "high", r.today);
    add("replies", r.reply_review, `${r.reply_review} repl${r.reply_review === 1 ? "y" : "ies"} to review before the next follow-up`, `/admin/outreach?view=replied&${q}`, "high", r.today);
    add("followups", r.followups_due, `Follow-up due for ${r.followups_due} prospect${s(r.followups_due)}`, `/admin/outreach?view=followups&${q}`, "high", r.earliest_followup);
    add("ready", r.ready_for_outreach, `${r.ready_for_outreach} approved prospect${s(r.ready_for_outreach)} ready for outreach`, `/admin/outreach?view=ready&${q}`, "high", null);
    add("pending", r.pending_approval, `${r.pending_approval} prospect${s(r.pending_approval)} awaiting client approval`, `/admin/approvals?view=pending&${q}`, "normal", r.oldest_pending);
    add("internal", r.internal_review, `${r.internal_review} prospect${s(r.internal_review)} awaiting internal review`, `/admin/prospects?research=ready_for_review&${q}`, "normal", null);
    add("holds", r.holds_reached, `${r.holds_reached} hold date${s(r.holds_reached)} reached`, `/admin/approvals?view=hold&${q}`, "normal", r.today);
    add("batches", r.ready_batches, `${r.ready_batches} batch${r.ready_batches === 1 ? "" : "es"} ready to publish`, `/admin/batches?status=ready&${q}`, "normal", r.today);
    if (r.working_today && !r.report_today) {
      tasks.push({ ...base, key: `${r.campaign_id}:report`, count: 1, label: "Daily update not published", href: `/admin/reports?${q}`, priority: "normal", due: r.today });
    }
  }
  return tasks;
}
