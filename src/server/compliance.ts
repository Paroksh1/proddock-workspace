import type { Tx } from "@/lib/db";

/** One client's suppression list (opt-outs, hard bounces, complaints), including lifted entries for the record. */
export async function suppressionExport(tx: Tx, workspaceId: string): Promise<{ headers: string[]; rows: unknown[][] }> {
  const data = await tx<Record<string, unknown>[]>`
    select e.organisation, e.domain_or_email, e.level, e.reason, e.requested_on, e.request_channel, e.response_due_on,
           e.resolution_status, e.resolved_at, e.resolution_note, e.added_at, e.lifted_at, e.lift_reason
      from exclusions e
     where e.workspace_id = ${workspaceId} and e.is_suppression
     order by e.requested_on nulls last, e.added_at`;
  const headers = ["Organisation", "Address or domain", "Level", "Reason", "Requested on", "Received through", "Response due",
    "Resolution", "Resolved at (UTC)", "Resolution note", "Recorded at (UTC)", "Lifted at (UTC)", "Lift basis"];
  const rows = data.map((r) => [r.organisation, r.domain_or_email, r.level, String(r.reason).replace(/_/g, " "), r.requested_on, r.request_channel,
    r.response_due_on, r.resolution_status ?? "", r.resolved_at, r.resolution_note, r.added_at, r.lifted_at, r.lift_reason]);
  return { headers, rows };
}

export interface OptOutRow {
  id: string; workspace_id: string; workspace_name: string; organisation: string | null; domain_or_email: string | null; level: string;
  requested_on: string | null; request_channel: string | null; response_due_on: string | null; resolution_status: string | null; due_state: "overdue" | "due_today" | "open" | "resolved";
}

/** Opt-out requests and their two-business-day response deadline. */
export async function optOutRequests(tx: Tx, workspaceId?: string): Promise<OptOutRow[]> {
  return tx<OptOutRow[]>`
    select e.id, e.workspace_id, w.name as workspace_name, e.organisation, e.domain_or_email, e.level, e.requested_on::text, e.request_channel,
           e.response_due_on::text, e.resolution_status,
           case when e.resolution_status = 'resolved' then 'resolved' when e.response_due_on < current_date then 'overdue'
                when e.response_due_on = current_date then 'due_today' else 'open' end as due_state
      from exclusions e join workspaces w on w.id = e.workspace_id
     where e.is_suppression and e.reason = 'opt_out' and e.lifted_at is null and (${workspaceId ?? null}::uuid is null or e.workspace_id = ${workspaceId ?? null}::uuid)
     order by (e.resolution_status = 'resolved'), e.response_due_on nulls last
     limit 200`;
}

export interface NoticeRow {
  contact_id: string; prospect_id: string; workspace_id: string; organisation_name: string; full_name: string | null; email: string;
  collected_on: string; notice_due_on: string; privacy_footer_type: string | null; notice_status: "overdue" | "due_soon" | "open" | "provided";
}

/** Article 14: retained addresses whose privacy information has not been provided, nearest deadline first. */
export async function privacyNoticeDeadlines(tx: Tx, workspaceId?: string): Promise<NoticeRow[]> {
  return tx<NoticeRow[]>`
    select contact_id, prospect_id, workspace_id, organisation_name, full_name, email, collected_on::text, notice_due_on::text, privacy_footer_type, notice_status
      from privacy_notice_deadlines
     where notice_status <> 'provided' and (${workspaceId ?? null}::uuid is null or workspace_id = ${workspaceId ?? null}::uuid)
     order by notice_due_on, organisation_name
     limit 300`;
}
