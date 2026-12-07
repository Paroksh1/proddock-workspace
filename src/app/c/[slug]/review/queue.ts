import "server-only";
import type { Tx } from "@/lib/db";

export const VIEWS: Record<string, { label: string; statuses: string[] }> = {
  pending: { label: "Awaiting your decision", statuses: ["pending_approval"] },
  changes: { label: "Changes requested", statuses: ["changes_requested"] },
  hold: { label: "On hold", statuses: ["on_hold"] },
  rejected: { label: "Rejected", statuses: ["rejected", "withdrawn"] },
  approved: { label: "Approved", statuses: ["approved", "not_required"] },
  all: { label: "All", statuses: [] },
};

export const SORTS: Record<string, string> = {
  submitted: "cp.version_published_at asc, cp.id",
  newest: "cp.version_published_at desc, cp.id",
  score: "cp.score_total desc nulls last, cp.version_published_at, cp.id",
  priority: "case cp.priority when 'high' then 0 when 'medium' then 1 else 2 end, cp.version_published_at, cp.id",
  name: "cp.organisation_name asc, cp.id",
};

export interface QueueParams {
  view?: string;
  q?: string;
  category?: string;
  priority?: string;
  batch?: string;
  campaign?: string;
  sort?: string;
}

export function normaliseQueue(sp: QueueParams) {
  return {
    view: VIEWS[sp.view ?? ""] ? sp.view! : "pending",
    sort: SORTS[sp.sort ?? ""] ? sp.sort! : "submitted",
    q: sp.q?.trim() || null,
    category: sp.category || null,
    priority: sp.priority || null,
    batch: sp.batch && /^[0-9a-f-]{36}$/i.test(sp.batch) ? sp.batch : null,
    campaign: sp.campaign && /^[0-9a-f-]{36}$/i.test(sp.campaign) ? sp.campaign : null,
  };
}

/** Run the Review Centre query (RLS applies through client_prospects). `columns` is a fixed select list. */
export function queueQuery<T extends object>(tx: Tx, workspaceId: string, sp: QueueParams, columns: string, limit = 300) {
  const n = normaliseQueue(sp);
  const like = n.q ? `%${n.q.replace(/[%_\\]/g, (m) => "\\" + m)}%` : null;
  return tx.unsafe<T[]>(
    `select ${columns}
     from client_prospects cp left join batches b on b.id = cp.batch_id
     where cp.workspace_id = $1
       and (cardinality($2::text[]) = 0 or cp.approval_status = any($2::text[]))
       and ($3::text is null or cp.organisation_name ilike $3 or cp.project_name ilike $3 or cp.city ilike $3 or cp.category ilike $3)
       and ($4::text is null or cp.category = $4)
       and ($5::text is null or cp.priority = $5)
       and ($6::uuid is null or cp.batch_id = $6)
       and ($7::uuid is null or cp.campaign_id = $7)
     order by ${SORTS[n.sort]} limit ${limit}`,
    [workspaceId, VIEWS[n.view]!.statuses, like, n.category, n.priority, n.batch, n.campaign],
  );
}
