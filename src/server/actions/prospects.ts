"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { findDuplicates, persistProspect } from "@/server/prospect-store";
import { prospectSchema, zodFieldErrors, firstZodError, type ProspectInput } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";

export interface DuplicateMatch {
  prospect_id: string;
  organisation_name: string;
  project_name: string | null;
  campaign_name: string;
  research_status: string;
  approval_status: string;
  reasons: string[];
}

export interface ExclusionMatch {
  id: string;
  organisation: string | null;
  domain_or_email: string | null;
  reason: string;
  notes: string | null;
}

export interface SaveProspectResult {
  id?: string;
  duplicates?: DuplicateMatch[];
  conflict?: { updatedBy: string | null; updatedAt: string };
  lockVersion?: number;
}

/** Live duplicate and exclusion check used by the prospect form before saving. */
export async function checkProspectConflicts(input: {
  workspaceId: string;
  campaignId: string | null;
  name: string;
  website: string | null;
  emails: string[];
  project: string | null;
  excludeId: string | null;
}): Promise<{ duplicates: DuplicateMatch[]; exclusions: ExclusionMatch[] }> {
  const user = await requireStaff();
  if (!input.name?.trim() && !input.website && input.emails.length === 0) return { duplicates: [], exclusions: [] };
  return asUser(user.id, async (tx) => {
    const duplicates = await findDuplicates(tx, input.workspaceId, input.name, input.website, input.emails, input.project, input.excludeId);
    const exclusions = await tx<ExclusionMatch[]>`
      select id, organisation, domain_or_email, reason, notes
      from app.matching_exclusions(${input.workspaceId}::uuid, ${input.campaignId}::uuid, ${input.name}, ${input.website}, ${input.emails}::text[])`;
    return { duplicates, exclusions };
  });
}

export async function saveProspect(input: ProspectInput): Promise<ActionResult<SaveProspectResult>> {
  const user = await requireStaff();
  const parsed = prospectSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: firstZodError(parsed.error), fieldErrors: zodFieldErrors(parsed.error) };
  }
  const d = parsed.data;
  const primaryCount = d.contacts.filter((c) => c.is_primary).length;
  if (primaryCount > 1) return { ok: false, error: "Only one contact can be the primary contact." };
  if (d.contacts.length > 0 && primaryCount === 0) d.contacts[0]!.is_primary = true;

  try {
    return await asUser(user.id, async (tx) => {
      return persistProspect(tx, user.id, d);
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

const idsSchema = z.array(z.string().uuid()).min(1, "Select at least one prospect.").max(500);

/** Assign selected prospects to a draft batch (or remove them from their batch). */
export async function assignProspectsToBatch(ids: string[], batchId: string | null): Promise<ActionResult> {
  const user = await requireStaff();
  const p = idsSchema.safeParse(ids);
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    return await asUser(user.id, async (tx) => {
      let campaignId: string | null = null;
      let wsId: string | null = null;
      if (batchId) {
        const [b] = await tx<{ status: string; campaign_id: string; workspace_id: string; title: string }[]>`
          select status, campaign_id, workspace_id, title from batches where id = ${batchId}`;
        if (!b) return { ok: false, error: "Batch not found." };
        if (!["draft", "ready"].includes(b.status)) return { ok: false, error: "Prospects can only be added to draft batches. Create a supplement batch instead." };
        campaignId = b.campaign_id;
        wsId = b.workspace_id;
      }
      const rows = await tx<{ id: string; current_version_id: string | null; campaign_id: string; workspace_id: string }[]>`
        select id, current_version_id, campaign_id, workspace_id from prospects where id = any(${p.data}::uuid[])`;
      if (rows.length !== p.data.length) return { ok: false, error: "Some selected prospects are not available." };
      if (rows.some((r) => r.current_version_id)) return { ok: false, error: "Published prospects cannot be moved between batches." };
      if (campaignId && rows.some((r) => r.campaign_id !== campaignId || r.workspace_id !== wsId)) {
        return { ok: false, error: "All selected prospects must belong to the batch's campaign." };
      }
      await tx`update prospects set batch_id = ${batchId}, lock_version = lock_version + 1, updated_by = ${user.id}
               where id = any(${p.data}::uuid[])`;
      return { ok: true, message: batchId ? `${rows.length} prospect(s) added to the batch.` : `${rows.length} prospect(s) removed from their batch.` };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

/** Set research status for selected unpublished prospects (e.g. mark internally reviewed). */
export async function setResearchStatus(ids: string[], status: "in_progress" | "ready_for_review" | "internally_reviewed"): Promise<ActionResult> {
  const user = await requireStaff();
  const p = idsSchema.safeParse(ids);
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    return await asUser(user.id, async (tx) => {
      const res = await tx`update prospects set research_status = ${status}, lock_version = lock_version + 1, updated_by = ${user.id}
        where id = any(${p.data}::uuid[]) and current_version_id is null and archived_at is null`;
      if (status === "internally_reviewed") {
        await tx`update prospect_internal set qa_status = 'passed', updated_at = now() where prospect_id = any(${p.data}::uuid[])`;
      }
      return { ok: true, message: `${res.count} prospect(s) updated.` };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

export async function archiveProspect(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id") ?? "");
  const reason = String(fd.get("reason") ?? "").trim();
  if (!reason) return { ok: false, error: "Give a reason for archiving." };
  try {
    return await asUser(user.id, async (tx) => {
      const [p] = await tx<{ workspace_id: string; organisation_name: string; batch_id: string | null }[]>`
        select workspace_id, organisation_name, batch_id from prospects where id = ${id}`;
      if (!p) return { ok: false, error: "Prospect not found." };
      const [perm] = await tx<{ ok: boolean }[]>`select app.can_delete(${p.workspace_id}::uuid) as ok`;
      if (!perm?.ok) return { ok: false, error: "You do not have permission to archive records in this workspace." };
      await tx`update prospects set archived_at = now(), research_status = 'archived', updated_by = ${user.id},
               outreach_status = case when outreach_status in ('message_prepared','ready','scheduled') then 'paused' else outreach_status end
               where id = ${id}`;
      await tx`select app.log_event(${p.workspace_id}::uuid, 'prospect.archived', 'prospect', ${id}::uuid,
        ${`Prospect archived: ${p.organisation_name}. Reason: ${reason}`}, null, null, false)`;
      if (p.batch_id) await tx`select app.refresh_batch_status(${p.batch_id}::uuid)`;
      return { ok: true, message: "Prospect archived." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

const revisionSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["revision", "minor_correction"]),
  summary: z.string().trim().min(3, "Describe what changed.").max(2000),
});

/** Publish an updated version of a published prospect (resubmission or minor correction). */
export async function publishRevision(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = revisionSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    const kind = await asUser(user.id, async (tx) => {
      const [r] = await tx<{ kind: string }[]>`select app.publish_revision(${p.data.id}::uuid, ${p.data.kind}, ${p.data.summary}) as kind`;
      return r!.kind;
    });
    return {
      ok: true,
      message:
        kind === "revision"
          ? p.data.kind === "minor_correction"
            ? "The change affects material information, so it was published as a revision and sent back to the client for approval."
            : "Revision published and resubmitted for client approval."
          : "Correction published. The client's decision stands and the change is recorded in the history.",
    };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
    revalidatePath("/c", "layout");
  }
}
