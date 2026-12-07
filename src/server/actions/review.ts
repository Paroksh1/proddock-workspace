"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { firstZodError } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";

const REASONS = [
  "existing_customer", "already_in_discussion", "not_relevant", "wrong_contact", "wrong_geography",
  "wrong_organisation_type", "competitor_relationship", "insufficient_evidence", "timing_unsuitable", "other",
] as const;

const decisionSchema = z
  .object({
    prospectIds: z.array(z.string().uuid()).min(1, "Select at least one prospect.").max(200),
    decision: z.enum(["approved", "rejected", "changes_requested", "on_hold", "withdrawn"]),
    reason: z.enum(REASONS).nullable().optional(),
    comment: z.string().trim().max(4000).optional().default(""),
    revisitOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    confirmBulk: z.boolean().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.decision === "rejected" && !d.reason) ctx.addIssue({ code: "custom", message: "Choose a reason for rejecting.", path: ["reason"] });
    if (d.decision === "rejected" && d.reason === "other" && !d.comment) ctx.addIssue({ code: "custom", message: "Explain the reason.", path: ["comment"] });
    if (d.decision === "changes_requested" && !d.comment) ctx.addIssue({ code: "custom", message: "Describe the changes you need.", path: ["comment"] });
    if (d.decision === "withdrawn" && !d.comment) ctx.addIssue({ code: "custom", message: "Explain why you are withdrawing approval.", path: ["comment"] });
    if (d.prospectIds.length > 1 && !d.confirmBulk) ctx.addIssue({ code: "custom", message: "Confirm the bulk decision.", path: ["confirmBulk"] });
  });

export type DecisionInput = z.input<typeof decisionSchema>;

/** Client decision on one or more explicitly selected prospects. Enforced again in the database. */
export async function recordDecision(input: DecisionInput): Promise<ActionResult<{ applied: number }>> {
  const user = await requireUser();
  const p = decisionSchema.safeParse(input);
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    const applied = await asUser(user.id, async (tx) => {
      const [r] = await tx<{ n: number }[]>`
        select app.record_client_decision(${d.prospectIds}::uuid[], ${d.decision}, ${d.reason ?? null},
                                          ${d.comment || null}, ${d.revisitOn ?? null}::date) as n`;
      return r!.n;
    });
    revalidatePath("/c", "layout");
    revalidatePath("/admin", "layout");
    const verb = { approved: "approved", rejected: "rejected", changes_requested: "sent back with your feedback", on_hold: "placed on hold", withdrawn: "approval withdrawn" }[d.decision];
    return {
      ok: true,
      message: applied === 0 ? "No change: the selection already had that decision." : `${applied} prospect${applied === 1 ? "" : "s"} ${verb}.`,
      data: { applied },
    };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function decideMessage(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(fd.get("draftId") ?? "");
  const decision = String(fd.get("decision") ?? "");
  const feedback = String(fd.get("feedback") ?? "");
  try {
    await asUser(user.id, (tx) => tx`select app.decide_message_draft(${id}::uuid, ${decision}, ${feedback})`);
    revalidatePath("/c", "layout");
    return { ok: true, message: decision === "approved" ? "Email draft approved." : "Feedback sent to ProdDock." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
