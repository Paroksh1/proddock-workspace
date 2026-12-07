"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { firstZodError } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";

const schema = z.object({
  workspaceId: z.string().uuid(),
  targetType: z.enum(["prospect", "batch", "campaign", "report", "meeting"]),
  targetId: z.string().uuid(),
  parentId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  body: z.string().trim().min(1, "Write a comment first.").max(5000),
  visibility: z.enum(["shared", "internal"]).default("shared"),
});

function linkFor(audience: "staff" | "clients", slug: string, type: string, id: string): string {
  if (audience === "staff") {
    return {
      prospect: `/admin/prospects/${id}#discussion`,
      batch: `/admin/batches/${id}#discussion`,
      campaign: `/admin/campaigns/${id}#discussion`,
      report: `/admin/reports/${id}#discussion`,
      meeting: `/admin/meetings/${id}#discussion`,
    }[type]!;
  }
  return {
    prospect: `/c/${slug}/prospects/${id}#discussion`,
    batch: `/c/${slug}/batches/${id}#discussion`,
    campaign: `/c/${slug}/campaign#discussion`,
    report: `/c/${slug}/reports/${id}#discussion`,
    meeting: `/c/${slug}/opportunities#meeting-${id}`,
  }[type]!;
}

export async function addComment(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const p = schema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  const visibility = user.isStaff ? d.visibility : "shared";
  try {
    await asUser(user.id, async (tx) => {
      const [ws] = await tx<{ slug: string }[]>`select slug from workspaces where id = ${d.workspaceId}`;
      if (!ws) throw new Error("NOT_FOUND: workspace");
      let parentAuthorIsStaff: boolean | null = null;
      let parentResolved = false;
      if (d.parentId) {
        const [parent] = await tx<{ author_is_staff: boolean; resolved_at: string | null }[]>`
          select author_is_staff, resolved_at from comments where id = ${d.parentId}`;
        parentAuthorIsStaff = parent?.author_is_staff ?? null;
        parentResolved = !!parent?.resolved_at;
      }
      await tx`insert into comments (workspace_id, target_type, target_id, parent_id, body, visibility, author_id, author_is_staff)
               values (${d.workspaceId}, ${d.targetType}, ${d.targetId}, ${d.parentId ?? null}, ${d.body}, ${visibility}, ${user.id}, ${user.isStaff})`;
      // A new reply reopens a resolved discussion.
      if (d.parentId && parentResolved) await tx`select app.set_comment_resolved(${d.parentId}::uuid, false)`;
      const [label] = await tx<{ name: string | null }[]>`
        select case ${d.targetType}
          when 'prospect' then (select organisation_name from client_prospects where id = ${d.targetId})
          when 'batch' then (select title from batches where id = ${d.targetId})
          when 'campaign' then (select name from campaigns where id = ${d.targetId})
          when 'report' then (select title from report_revisions where report_id = ${d.targetId} order by revision desc limit 1)
          when 'meeting' then (select title from meetings where id = ${d.targetId})
        end as name`;
      const what = label?.name ?? d.targetType;
      if (!user.isStaff) {
        await tx`select app.notify(${d.workspaceId}::uuid, 'staff', 'client_comment', ${`${user.fullName} commented on ${what}`},
          ${d.body.slice(0, 280)}, ${linkFor("staff", ws.slug, d.targetType, d.targetId)}, null, false)`;
        await tx`select app.log_event(${d.workspaceId}::uuid, 'comment.client', ${d.targetType}, ${d.targetId}::uuid,
          ${`${user.fullName} left feedback on ${what}.`}, null, null, true)`;
      } else if (visibility === "shared") {
        const responding = parentAuthorIsStaff === false;
        await tx`select app.notify(${d.workspaceId}::uuid, 'clients', ${responding ? "feedback_response" : "staff_comment"},
          ${responding ? `ProdDock responded to your feedback on ${what}` : `New note from ProdDock on ${what}`},
          ${d.body.slice(0, 280)}, ${linkFor("clients", ws.slug, d.targetType, d.targetId)}, null, false)`;
      }
    });
    revalidatePath("/c", "layout");
    revalidatePath("/admin", "layout");
    return { ok: true, message: visibility === "internal" ? "Internal note added (ProdDock only)." : "Comment posted." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function setResolved(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  const resolved = fd.get("resolved") === "true";
  try {
    await asUser(user.id, (tx) => tx`select app.set_comment_resolved(${id}::uuid, ${resolved})`);
    revalidatePath("/c", "layout");
    revalidatePath("/admin", "layout");
    return { ok: true, message: resolved ? "Discussion marked as resolved." : "Discussion reopened." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function markNotificationsRead(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(fd.get("id") ?? "");
  try {
    await asUser(user.id, async (tx) => {
      if (id === "all") await tx`update notifications set read_at = now() where user_id = ${user.id} and read_at is null`;
      else await tx`update notifications set read_at = now() where id = ${id} and user_id = ${user.id}`;
    });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
