"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff, requireSuperAdmin } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { optText, optDate, firstZodError } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";

/** Close an opt-out request once the response has been handled (the suppression itself stays in force). */
export async function resolveOptOut(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id") ?? "");
  const note = String(fd.get("note") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Choose an opt-out request." };
  if (note.length < 5) return { ok: false, error: "Record how the request was handled (for example, the confirmation sent and its date)." };
  try {
    return await asUser(user.id, async (tx) => {
      const [e] = await tx<{ workspace_id: string }[]>`
        update exclusions set resolution_status = 'resolved', resolved_at = now(), resolved_by = ${user.id}, resolution_note = ${note.slice(0, 2000)}
         where id = ${id} and is_suppression and reason = 'opt_out' and coalesce(resolution_status, 'open') = 'open'
        returning workspace_id`;
      if (!e) return { ok: false, error: "Opt-out request not found or already resolved." };
      await tx`select app.log_event(${e.workspace_id}::uuid, 'suppression.resolved', 'exclusion', ${id}::uuid,
        ${`Opt-out request marked resolved: ${note.slice(0, 300)}`}, null, null, false)`;
      return { ok: true, message: "Marked resolved. The suppression stays in force." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

const sourceSchema = z.object({
  contactId: z.string().uuid(),
  footerType: z.enum(["A", "B", "C"]).optional().or(z.literal("").transform(() => undefined)),
  historicalApproval: optText(500),
  collectedOn: optDate,
});

/** Record the privacy footer type, the client's approval of a historical source and the original collection date. */
export async function setContactSource(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = sourceSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  if (d.collectedOn && d.collectedOn > new Date().toISOString().slice(0, 10)) return { ok: false, error: "The collection date cannot be in the future." };
  if (d.footerType && d.footerType !== "A" && (d.historicalApproval ?? "").length < 5)
    return { ok: false, error: "A historical source (B or C) needs the client's written approval reference." };
  try {
    return await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; prospect_id: string; organisation_name: string }[]>`
        update prospect_contacts pc
           set privacy_footer_type = ${d.footerType ?? null}, historical_source_approval = ${d.footerType && d.footerType !== "A" ? d.historicalApproval : null},
               email_discovered_on = coalesce(${d.collectedOn ?? null}::date, email_discovered_on)
          from prospects p
         where pc.id = ${d.contactId} and p.id = pc.prospect_id
        returning pc.workspace_id, pc.prospect_id, p.organisation_name`;
      if (!c) return { ok: false, error: "Contact not found." };
      await tx`select app.log_event(${c.workspace_id}::uuid, 'contact.source_recorded', 'prospect', ${c.prospect_id}::uuid,
        ${`Contact source recorded for ${c.organisation_name}: footer type ${d.footerType ?? "not set"}${d.footerType && d.footerType !== "A" ? " (historical source, client approval recorded)" : ""}.`}, null, null, false)`;
      return { ok: true, message: "Saved. Readiness is re-checked on the server." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

const launchSchema = z.object({
  campaignId: z.string().uuid(),
  approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of the written approval."),
  approvedBy: z.string().trim().min(2, "Enter who gave the written approval.").max(200),
  reference: z.string().trim().min(10, "Describe the written approval (document, email subject and date).").max(1000),
});

/** Record the client's written launch approval. Super administrators only; only meaningful where the policy requires it. */
export async function recordLaunchApproval(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireSuperAdmin();
  const p = launchSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    return await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; name: string }[]>`
        update campaigns set launch_approved_on = ${d.approvedOn}, launch_approved_by_name = ${d.approvedBy}, launch_approval_reference = ${d.reference}
         where id = ${d.campaignId} returning workspace_id, name`;
      if (!c) return { ok: false, error: "Campaign not found." };
      await tx`select app.log_event(${c.workspace_id}::uuid, 'campaign.launch_approved', 'campaign', ${d.campaignId}::uuid,
        ${`Written launch approval recorded for ${c.name}: ${d.approvedBy}, ${d.approvedOn}. ${d.reference}`}, null, null, false)`;
      return { ok: true, message: "Launch approval recorded. Each address is still checked individually before it is ready to send." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

export async function withdrawLaunchApproval(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireSuperAdmin();
  const id = String(fd.get("campaignId") ?? "");
  const reason = String(fd.get("reason") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Choose a campaign." };
  if (reason.length < 5) return { ok: false, error: "Give a reason for withdrawing the launch approval." };
  try {
    return await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; name: string }[]>`
        update campaigns set launch_approved_on = null, launch_approved_by_name = null, launch_approval_reference = null
         where id = ${id} returning workspace_id, name`;
      if (!c) return { ok: false, error: "Campaign not found." };
      await tx`select app.log_event(${c.workspace_id}::uuid, 'campaign.launch_withdrawn', 'campaign', ${id}::uuid,
        ${`Launch approval withdrawn for ${c.name}: ${reason}`}, null, null, false)`;
      return { ok: true, message: "Launch approval withdrawn. Nothing in this campaign can be marked ready to send." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}
