import "server-only";
import type { Tx } from "@/lib/db";

export interface CommentRow {
  id: string;
  parent_id: string | null;
  body: string;
  visibility: "shared" | "internal";
  author_name: string;
  author_is_staff: boolean;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
}

export interface CommentThreadData {
  id: string;
  root: CommentRow;
  replies: CommentRow[];
}

/** Comments on a record, grouped into threads. RLS hides internal comments from clients. */
export async function loadComments(tx: Tx, targetType: string, targetId: string): Promise<CommentThreadData[]> {
  const rows = await tx<CommentRow[]>`
    select c.id, c.parent_id, c.body, c.visibility, coalesce(a.full_name, 'Former user') as author_name, c.author_is_staff,
           c.created_at, c.resolved_at, r.full_name as resolved_by_name
    from comments c
    left join profiles a on a.id = c.author_id
    left join profiles r on r.id = c.resolved_by
    where c.target_type = ${targetType} and c.target_id = ${targetId}
    order by c.created_at`;
  const roots = rows.filter((r) => !r.parent_id);
  return roots.map((root) => ({ id: root.id, root, replies: rows.filter((r) => r.parent_id === root.id) }));
}

export interface StaffOption {
  id: string;
  full_name: string;
}

export async function loadStaff(tx: Tx, workspaceId?: string | null): Promise<StaffOption[]> {
  return tx<StaffOption[]>`
    select p.id, p.full_name from profiles p
    where p.is_active and p.global_role in ('super_admin', 'operations')
      and (${workspaceId ?? null}::uuid is null or p.global_role = 'super_admin'
           or exists (select 1 from workspace_members m where m.user_id = p.id and m.workspace_id = ${workspaceId ?? null}::uuid))
    order by p.full_name`;
}

export interface CampaignOption {
  id: string;
  name: string;
  workspace_id: string;
  workspace_name: string;
  status: string;
  timezone: string;
}

export async function loadCampaignOptions(tx: Tx, workspaceId: string | null): Promise<CampaignOption[]> {
  return tx<CampaignOption[]>`
    select c.id, c.name, c.workspace_id, w.name as workspace_name, c.status, w.timezone
    from campaigns c join workspaces w on w.id = c.workspace_id
    where c.archived_at is null and w.status = 'active' and (${workspaceId}::uuid is null or c.workspace_id = ${workspaceId})
    order by w.name, c.name`;
}

export interface TimelineItem {
  at: string;
  kind: string;
  summary: string;
  actor: string | null;
  actorIsStaff: boolean | null;
}

/** Search params helper: first value as string. */
export function sp(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Build a query string from a base object, dropping empties, with overrides. */
export function qs(base: Record<string, string | undefined | null>, over: Record<string, string | undefined | null> = {}): string {
  const all = { ...base, ...over };
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== null && v !== "") u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}
