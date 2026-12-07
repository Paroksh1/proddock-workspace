import "server-only";
import { cache } from "react";
import { requireUser, getWorkspaceBySlug, type CurrentUser, type WorkspaceContext } from "@/lib/auth";
import { asUser, type Tx } from "@/lib/db";

export interface PortalContext {
  user: CurrentUser;
  ws: WorkspaceContext;
  /** True when ProdDock staff are previewing the client portal. Decisions are disabled. */
  preview: boolean;
  /** Only client reviewers can record decisions or comment. */
  canDecide: boolean;
  base: string;
}

/** Resolve the signed-in user and the workspace for a /c/[slug] page. 404s without access (RLS). */
export const portal = cache(async (slug: string): Promise<PortalContext> => {
  const user = await requireUser();
  const ws = await getWorkspaceBySlug(user, slug);
  return { user, ws, preview: ws.isStaff, canDecide: ws.isReviewer && !user.isStaff, base: `/c/${ws.slug}` };
});

export interface PortalCampaign {
  id: string;
  name: string;
  status: string;
  objective: string | null;
  start_date: string | null;
  end_date: string | null;
  approval_required: boolean;
  message_approval_required: boolean;
  settings: Record<string, unknown>;
  settings_version: number;
  updated_at: string;
  is_sample: boolean;
  assigned_staff_name: string | null;
  client_contact_name: string | null;
}

/** Campaigns visible to this user in the workspace (RLS hides drafts from clients). */
export const portalCampaigns = cache(async (userId: string, workspaceId: string): Promise<PortalCampaign[]> =>
  asUser(userId, (tx) => tx<PortalCampaign[]>`
    select c.id, c.name, c.status, c.objective, c.start_date, c.end_date, c.approval_required, c.message_approval_required,
           c.settings, c.settings_version, c.updated_at, c.is_sample, s.full_name as assigned_staff_name, c.client_contact_name
    from campaigns c left join profiles s on s.id = c.assigned_staff_id
    where c.workspace_id = ${workspaceId} and c.archived_at is null and c.status <> 'draft'
    order by case c.status when 'active' then 0 when 'paused' then 1 else 2 end, c.start_date desc nulls last, c.created_at desc`),
);

/** Pick the campaign from ?campaign= or default to the first active one. */
export function pickCampaign(campaigns: PortalCampaign[], requested: string | undefined): PortalCampaign | null {
  return campaigns.find((c) => c.id === requested) ?? campaigns[0] ?? null;
}

/** Comments as a client sees them: shared only, even when staff preview the portal. */
export async function sharedComments(tx: Tx, type: string, id: string) {
  const { loadComments } = await import("@/server/queries");
  const threads = await loadComments(tx, type, id);
  return threads
    .filter((t) => t.root.visibility === "shared")
    .map((t) => ({ ...t, replies: t.replies.filter((r) => r.visibility === "shared") }));
}
