"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireStaff, requireUser } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { optText, firstZodError } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";

const batchSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  lockVersion: z.coerce.number().int().optional(),
  campaignId: z.string().uuid({ error: "Choose a campaign." }),
  title: z.string().trim().min(3, "Give the batch a title.").max(200),
  researchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the research date."),
  kind: z.enum(["daily", "supplement"]).default("daily"),
  supplementOf: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  summary: optText(),
  targetingFocus: optText(),
  observations: optText(),
  clientQuestions: optText(),
  clientNotes: optText(),
});

export async function saveBatch(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = batchSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  let newId: string | null = null;
  try {
    const res = await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string }[]>`select workspace_id from campaigns where id = ${d.campaignId}`;
      if (!c) return { ok: false, error: "Campaign not found." } as ActionResult;
      const fields = {
        title: d.title, research_date: d.researchDate, kind: d.kind, supplement_of: d.kind === "supplement" ? d.supplementOf ?? null : null,
        summary: d.summary, targeting_focus: d.targetingFocus, observations: d.observations,
        client_questions: d.clientQuestions, client_notes: d.clientNotes,
      };
      if (d.id) {
        const [b] = await tx<{ status: string; lock_version: number }[]>`select status, lock_version from batches where id = ${d.id} for update`;
        if (!b) return { ok: false, error: "Batch not found." } as ActionResult;
        if (d.lockVersion !== undefined && b.lock_version !== d.lockVersion) {
          return { ok: false, error: "Someone else changed this batch after you opened it. Reload the page and re-apply your edits." } as ActionResult;
        }
        // Published batches keep their research date and publication history; notes remain editable.
        if (!["draft", "ready"].includes(b.status)) {
          await tx`update batches set summary = ${d.summary}, targeting_focus = ${d.targetingFocus}, observations = ${d.observations},
                   client_questions = ${d.clientQuestions}, client_notes = ${d.clientNotes}, lock_version = lock_version + 1
                   where id = ${d.id}`;
          await tx`select app.log_event(${c.workspace_id}::uuid, 'batch.notes_updated', 'batch', ${d.id}::uuid,
            ${`ProdDock updated the notes on ${d.title}.`}, null, null, true)`;
        } else {
          await tx`update batches set ${tx(fields as Record<string, string | null>)}, lock_version = lock_version + 1 where id = ${d.id}`;
        }
        return { ok: true, message: "Batch saved." } as ActionResult;
      }
      const [{ seq }] = await tx<{ seq: number }[]>`
        select coalesce(max(sequence), 0) + 1 as seq from batches where campaign_id = ${d.campaignId} and research_date = ${d.researchDate}`;
      const [row] = await tx<{ id: string }[]>`
        insert into batches ${tx({ ...fields, sequence: seq, workspace_id: c.workspace_id, campaign_id: d.campaignId, created_by: user.id, status: "draft" } as Record<string, string | number | null>)}
        returning id`;
      await tx`select app.log_event(${c.workspace_id}::uuid, 'batch.created', 'batch', ${row!.id}::uuid, ${`Draft batch created: ${d.title}.`}, null, null, false)`;
      newId = row!.id;
      return { ok: true, message: "Batch created." } as ActionResult;
    });
    if (!res.ok) return res;
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
  revalidatePath("/admin", "layout");
  if (newId) redirect(`/admin/batches/${newId}`);
  return { ok: true, message: "Batch saved." };
}

export async function setBatchStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id"));
  const status = String(fd.get("status"));
  if (!["draft", "ready", "archived"].includes(status)) return { ok: false, error: "Unknown status." };
  try {
    return await asUser(user.id, async (tx) => {
      const [b] = await tx<{ status: string; workspace_id: string; title: string }[]>`select status, workspace_id, title from batches where id = ${id}`;
      if (!b) return { ok: false, error: "Batch not found." };
      if (status === "archived") {
        const [perm] = await tx<{ ok: boolean }[]>`select app.can_delete(${b.workspace_id}::uuid) as ok`;
        if (!perm?.ok) return { ok: false, error: "You do not have permission to archive batches." };
        await tx`update batches set status = 'archived', archived_at = now() where id = ${id}`;
        await tx`select app.log_event(${b.workspace_id}::uuid, 'batch.archived', 'batch', ${id}::uuid, ${`Batch archived: ${b.title}.`}, null, null, false)`;
        return { ok: true, message: "Batch archived. Its prospects and history are preserved." };
      }
      if (!["draft", "ready"].includes(b.status)) return { ok: false, error: "Published batches cannot return to draft." };
      await tx`update batches set status = ${status} where id = ${id}`;
      return { ok: true, message: status === "ready" ? "Marked ready to publish." : "Moved back to draft." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

export async function publishBatch(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id"));
  if (fd.get("confirm") !== "yes") return { ok: false, error: "Confirm that you have previewed the client view." };
  try {
    const n = await asUser(user.id, async (tx) => {
      const [r] = await tx<{ n: number }[]>`select app.publish_batch(${id}::uuid) as n`;
      return r!.n;
    });
    revalidatePath("/admin", "layout");
    revalidatePath("/c", "layout");
    return { ok: true, message: `Published ${n} prospect${n === 1 ? "" : "s"}. The client has an in-app notification.` };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

/**
 * Gate A helper: move every unpublished prospect that fails the campaign's acceptance check out
 * of this draft batch (batch_id = null). Nothing is deleted; they stay as private drafts.
 */
export async function setAsideBlocked(batchId: string): Promise<ActionResult> {
  const user = await requireStaff();
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return { ok: false, error: "Batch not found." };
  try {
    const n = await asUser(user.id, async (tx) => {
      const [b] = await tx<{ workspace_id: string; status: string; title: string }[]>`select workspace_id, status, title from batches where id = ${batchId}`;
      if (!b) throw new Error("NOT_FOUND: batch");
      if (!["draft", "ready"].includes(b.status)) throw new Error("INVALID: this batch has already been published");
      const rows = await tx<{ id: string; organisation_name: string; reason: string | null }[]>`
        select p.id, p.organisation_name, r->>'reason' as reason
        from prospects p cross join lateral app.prospect_readiness(p.id) r
        where p.batch_id = ${batchId} and p.archived_at is null and p.current_version_id is null
          and (r->>'enforced')::boolean and not (r->>'publish_ok')::boolean`;
      for (const r of rows) {
        await tx`update prospects set batch_id = null where id = ${r.id}`;
        await tx`select app.log_event(${b.workspace_id}::uuid, 'prospect.set_aside', 'prospect', ${r.id}::uuid,
          ${`${r.organisation_name} set aside from ${b.title}: ${r.reason ?? "does not pass the acceptance check"}`}, null, null, false)`;
      }
      return rows.length;
    });
    revalidatePath(`/admin/batches/${batchId}`);
    return { ok: true, message: n === 0 ? "No blocked prospects to set aside." : `${n} prospect${n === 1 ? "" : "s"} set aside as private drafts. Correct them from Qualification review.` };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

/** Called when a client opens a batch: marks it "under review" (viewing is never treated as approval). */
export async function markBatchViewed(batchId: string): Promise<void> {
  const user = await requireUser();
  if (user.isStaff) return;
  await asUser(user.id, (tx) => tx`select app.mark_batch_viewed(${batchId}::uuid)`).catch(() => null);
}
