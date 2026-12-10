"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage, type Tx } from "@/lib/db";
import { optText, optEmail, optDate, firstZodError } from "@/lib/schemas";
import { fromLocalInput } from "@/lib/format";
import type { ActionResult } from "@/lib/action";

function refresh() {
  revalidatePath("/admin", "layout");
  revalidatePath("/c", "layout");
}

async function prospectCtx(tx: Tx, id: string) {
  const [p] = await tx<{ id: string; workspace_id: string; campaign_id: string; organisation_name: string; outreach_status: string;
    timezone: string; slug: string; next_follow_up_on: string | null }[]>`
    select p.id, p.workspace_id, p.campaign_id, p.organisation_name, p.outreach_status, w.timezone, w.slug, p.next_follow_up_on
    from prospects p join workspaces w on w.id = p.workspace_id where p.id = ${id}`;
  return p;
}

async function blockReason(tx: Tx, id: string, stage: "prepare" | "ready") {
  const [r] = await tx<{ reason: string | null }[]>`
    select app.outreach_block_reason(p, ${stage}) as reason from prospects p where p.id = ${id}`;
  return r?.reason ?? null;
}

// ------------------------------------------------------------------------------------------------
// Email drafts (prepared outside, stored here; never sent by the platform)
// ------------------------------------------------------------------------------------------------
const draftSchema = z.object({
  prospectId: z.string().uuid(),
  draftId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  contactId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  recipientName: optText(200),
  recipientEmail: optEmail,
  senderEmail: optEmail,
  subject: optText(300),
  body: z.string().trim().min(1, "The email body is empty.").max(20000),
  intent: z.enum(["save", "submit"]).default("save"),
});

export async function saveEmailDraft(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = draftSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    return await asUser(user.id, (tx) => saveDraftTx(tx, user.id, p.data));
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

/** Save (and optionally submit) one email draft inside the caller's transaction. */
async function saveDraftTx(tx: Tx, userId: string, d: z.output<typeof draftSchema>): Promise<ActionResult> {
      const pr = await prospectCtx(tx, d.prospectId);
      if (!pr) return { ok: false, error: "Prospect not found." } as ActionResult;
      const reason = await blockReason(tx, d.prospectId, "prepare");
      if (reason) return { ok: false, error: `Outreach preparation is blocked: ${reason}` } as ActionResult;
      const [camp] = await tx<{ message_approval_required: boolean }[]>`select message_approval_required from campaigns where id = ${pr.campaign_id}`;
      if (d.intent === "submit" && !camp?.message_approval_required) {
        return { ok: false, error: "This campaign does not use email approval." } as ActionResult;
      }
      let contactName = d.recipientName;
      if (d.contactId && !contactName) {
        const [c] = await tx<{ full_name: string | null }[]>`select full_name from prospect_contacts where id = ${d.contactId} and prospect_id = ${d.prospectId}`;
        contactName = c?.full_name ?? null;
      }
      const fields = {
        contact_id: d.contactId ?? null, recipient_name: contactName, recipient_email: d.recipientEmail,
        sender_email: d.senderEmail, subject: d.subject, body: d.body,
      };
      let draftId = d.draftId;
      const [existing] = draftId
        ? await tx<{ id: string; status: string; version: number }[]>`select id, status, version from outreach_drafts where id = ${draftId} and prospect_id = ${d.prospectId}`
        : [];
      if (existing && existing.status === "draft") {
        await tx`update outreach_drafts set ${tx(fields as Record<string, string | null>)} where id = ${existing.id}`;
      } else {
        // Any reviewed or submitted version is kept; edits create a new version.
        const [{ v }] = await tx<{ v: number }[]>`select coalesce(max(version), 0) + 1 as v from outreach_drafts where prospect_id = ${d.prospectId}`;
        await tx`update outreach_drafts set status = 'superseded' where prospect_id = ${d.prospectId} and status in ('draft', 'submitted', 'changes_requested')`;
        const [row] = await tx<{ id: string }[]>`insert into outreach_drafts ${tx({ ...fields, prospect_id: d.prospectId, workspace_id: pr.workspace_id, version: v, created_by: userId } as Record<string, string | number | null>)} returning id`;
        draftId = row!.id;
      }
      if (pr.outreach_status === "not_contacted") {
        await tx`update prospects set outreach_status = 'message_prepared', last_activity_at = now() where id = ${d.prospectId}`;
      }
      if (d.intent === "submit") {
        await tx`update outreach_drafts set status = 'submitted' where id = ${draftId!}`;
        await tx`select app.notify(${pr.workspace_id}::uuid, 'reviewers', 'message_approval',
          ${`Email draft awaiting your approval: ${pr.organisation_name}`}, null,
          ${`/c/${pr.slug}/prospects/${d.prospectId}#outreach`}, ${`msg:${d.prospectId}`}, false)`;
        await tx`select app.log_event(${pr.workspace_id}::uuid, 'message.submitted', 'prospect', ${d.prospectId}::uuid,
          ${`ProdDock submitted a proposed email to ${pr.organisation_name} for approval.`}, null, null, true)`;
        return { ok: true, message: "Draft submitted to the client for approval." } as ActionResult;
      }
      await tx`select app.log_event(${pr.workspace_id}::uuid, 'message.draft_saved', 'prospect', ${d.prospectId}::uuid,
        ${`Email draft saved for ${pr.organisation_name}.`}, null, null, false)`;
      return { ok: true, message: "Email draft saved. Nothing has been sent." } as ActionResult;
}

const submitSchema = z.object({
  items: z.array(z.object({ prospectId: z.string().uuid(), recipientEmail: optEmail, subject: optText(300), body: z.string().trim().min(1, "The email body is empty.").max(20000) })).min(1).max(200),
});

/**
 * Submit several prepared messages for client approval at once (the Outreach Desk's message import).
 * Each message goes through the same checks as a single draft; one that fails does not stop the others.
 * Without an address in the file, the draft goes to the prospect's qualifying contact.
 */
export async function submitEmailDrafts(input: z.input<typeof submitSchema>): Promise<ActionResult<{ submitted: number; failed: { prospectId: string; reason: string }[] }>> {
  const user = await requireStaff();
  const p = submitSchema.safeParse(input);
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    return await asUser(user.id, async (tx) => {
      let submitted = 0;
      const failed: { prospectId: string; reason: string }[] = [];
      for (const it of p.data.items) {
        try {
          const r = await tx.savepoint(async (sp) => {
            const [c] = await sp<{ id: string; email: string }[]>`
              select pc.id, pc.email from prospect_contacts pc
               where pc.prospect_id = ${it.prospectId} and pc.email is not null
                 and (${it.recipientEmail ?? null}::text is null and pc.id = (app.prospect_readiness(${it.prospectId}::uuid)->>'contact_id')::uuid
                      or pc.email_normalized = lower(trim(${it.recipientEmail ?? ""})))
               limit 1`;
            if (!c) throw Object.assign(new Error(it.recipientEmail ? "That address is not a contact of this prospect." : "No qualifying contact to address the email to."), { soft: true });
            const res = await saveDraftTx(sp as unknown as Tx, user.id, { prospectId: it.prospectId, contactId: c.id, recipientEmail: c.email, recipientName: null, senderEmail: null, draftId: undefined, subject: it.subject, body: it.body, intent: "submit" });
            if (!res.ok) throw Object.assign(new Error(res.error ?? "Not submitted."), { soft: true });
            return res;
          });
          if (r.ok) submitted++;
        } catch (e) {
          failed.push({ prospectId: it.prospectId, reason: (e as { soft?: boolean }).soft ? (e as Error).message : dbErrorMessage(e) });
        }
      }
      return { ok: true, message: `${submitted} email draft${submitted === 1 ? "" : "s"} submitted to the client for approval.${failed.length ? ` ${failed.length} not submitted.` : ""}`, data: { submitted, failed } };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

// ------------------------------------------------------------------------------------------------
// Recording outreach that ProdDock carried out externally
// ------------------------------------------------------------------------------------------------
const STATUS_TARGETS = ["not_contacted", "message_prepared", "ready", "awaiting_response", "follow_up_pending", "paused", "completed"] as const;

const eventSchema = z
  .object({
    prospectId: z.string().uuid(),
    kind: z.enum(["initial", "follow_up", "scheduled", "delivery_failed", "status_update", "note"]),
    contactId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
    draftId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
    recipientName: optText(200),
    recipientEmail: optEmail,
    senderEmail: optEmail,
    subject: optText(300),
    body: optText(20000),
    occurredAt: z.string().min(1, "Enter when this actually happened."),
    followUpNumber: z.coerce.number().int().positive().optional().or(z.literal("").transform(() => undefined)),
    nextAction: optText(500),
    nextFollowUpOn: optDate,
    internalNotes: optText(4000),
    statusTarget: z.enum(STATUS_TARGETS).optional().or(z.literal("").transform(() => undefined)),
    isException: z.literal("on").optional(),
    exceptionReason: optText(2000),
    bounceType: z.enum(["hard", "soft", "unknown"]).optional().or(z.literal("").transform(() => undefined)),
  })
  .superRefine((d, ctx) => {
    if ((d.kind === "initial" || d.kind === "follow_up") && !d.recipientEmail)
      ctx.addIssue({ code: "custom", message: "Enter the recipient email address the message was sent to.", path: ["recipientEmail"] });
    if (d.kind === "status_update" && !d.statusTarget)
      ctx.addIssue({ code: "custom", message: "Choose the new outreach status.", path: ["statusTarget"] });
    if (d.isException && !d.exceptionReason)
      ctx.addIssue({ code: "custom", message: "Explain the exception.", path: ["exceptionReason"] });
  });

const NEXT_STATUS: Record<string, string> = {
  initial: "initial_sent",
  follow_up: "awaiting_response",
  scheduled: "scheduled",
  delivery_failed: "delivery_failed",
};

async function recordOne(
  tx: Tx,
  userId: string,
  d: z.output<typeof eventSchema>,
  occurredAt: Date,
): Promise<string | null> {
  const pr = await prospectCtx(tx, d.prospectId);
  if (!pr) throw new Error("NOT_FOUND: prospect");
  if (occurredAt.getTime() > Date.now() + 5 * 60_000 && d.kind !== "scheduled") {
    throw new Error("INVALID: a sent email cannot be recorded with a future date. Use “Scheduled externally” for planned sends.");
  }
  if (d.isException) await tx`select set_config('app.outreach_exception', 'on', true)`;
  // The recorded recipient decides which contact the event belongs to (checks follow the actual address).
  if (d.recipientEmail) {
    const [c] = await tx<{ id: string }[]>`select id from prospect_contacts where prospect_id = ${d.prospectId} and email_normalized = lower(trim(${d.recipientEmail})) limit 1`;
    d = { ...d, contactId: c?.id ?? undefined };
  }
  let followNo = d.followUpNumber ?? null;
  if (d.kind === "follow_up" && !followNo) {
    const [{ n }] = await tx<{ n: number }[]>`select count(*) + 1 as n from outreach_events where prospect_id = ${d.prospectId} and kind = 'follow_up'`;
    followNo = n;
  }
  if (d.kind !== "status_update" && d.kind !== "note") {
    await tx`insert into outreach_events ${tx({
      prospect_id: d.prospectId, workspace_id: pr.workspace_id, campaign_id: pr.campaign_id, contact_id: d.contactId ?? null,
      draft_id: d.draftId ?? null, kind: d.kind, follow_up_number: d.kind === "follow_up" ? followNo : null,
      recipient_name: d.recipientName, recipient_email: d.recipientEmail, sender_email: d.senderEmail,
      subject: d.subject, body: d.body, occurred_at: occurredAt.toISOString(), recorded_by: userId,
      next_action: d.nextAction, next_follow_up_on: d.nextFollowUpOn, internal_notes: d.internalNotes,
      is_exception: !!d.isException, exception_reason: d.isException ? d.exceptionReason : null,
      bounce_type: d.kind === "delivery_failed" ? d.bounceType ?? "unknown" : null,
    } as Record<string, string | number | boolean | null>)}`;
  } else if (d.kind === "note" || d.internalNotes) {
    await tx`insert into outreach_events (prospect_id, workspace_id, campaign_id, kind, occurred_at, recorded_by, internal_notes, next_action, next_follow_up_on)
             values (${d.prospectId}, ${pr.workspace_id}, ${pr.campaign_id}, 'note', ${occurredAt.toISOString()}, ${userId},
                     ${d.internalNotes ?? (d.statusTarget ? `Status changed to ${d.statusTarget}` : null)}, ${d.nextAction}, ${d.nextFollowUpOn})`;
  }
  const target = d.kind === "status_update" ? d.statusTarget! : NEXT_STATUS[d.kind];
  // A recorded reply takes precedence: later sends do not hide that a response exists.
  const keepResponse = pr.outreach_status === "response_received" && (d.kind === "initial" || d.kind === "follow_up");
  if (target && !keepResponse) {
    await tx`update prospects set outreach_status = ${target}, last_activity_at = now() where id = ${d.prospectId}`;
  }
  if (d.nextFollowUpOn !== null || d.kind === "follow_up" || d.kind === "initial") {
    await tx`update prospects set next_follow_up_on = ${d.nextFollowUpOn}, next_action = coalesce(${d.nextAction}, next_action),
             follow_up_review_required = false where id = ${d.prospectId}`;
  }
  if (d.kind === "scheduled") {
    await tx`update prospects set next_action_on = ${occurredAt.toISOString().slice(0, 10)}, next_action = coalesce(${d.nextAction}, 'Send initial email (scheduled externally)') where id = ${d.prospectId}`;
  }
  if (d.draftId && (d.kind === "initial" || d.kind === "follow_up")) {
    // Only a draft that was actually approved becomes "used" (or, where the campaign has no message approval, a plain draft).
    await tx`update outreach_drafts d set status = 'used' from campaigns c
             where d.id = ${d.draftId} and c.id = ${pr.campaign_id}
               and (d.status = 'approved' or (d.status = 'draft' and not c.message_approval_required))`;
  }
  const label = { initial: "an initial email", follow_up: `follow-up ${followNo}`, scheduled: "a scheduled send", delivery_failed: "a delivery failure", status_update: "a status update", note: "an internal note" }[d.kind];
  const clientVisible = d.kind !== "note" && d.kind !== "status_update";
  await tx`select app.log_event(${pr.workspace_id}::uuid, ${`outreach.${d.kind}`}, 'prospect', ${d.prospectId}::uuid,
    ${d.isException ? `ProdDock recorded ${label} to ${pr.organisation_name} as an exception: ${d.exceptionReason}` : `ProdDock recorded ${label} to ${pr.organisation_name}.`},
    null, ${tx.json({ occurred_at: occurredAt.toISOString(), status: target ?? null })}, ${clientVisible})`;
  return pr.organisation_name;
}

export async function recordOutreachEvent(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = eventSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  try {
    return await asUser(user.id, async (tx) => {
      const pr = await prospectCtx(tx, p.data.prospectId);
      if (!pr) return { ok: false, error: "Prospect not found." };
      const at = fromLocalInput(p.data.occurredAt, pr.timezone);
      if (!at) return { ok: false, error: "Enter a valid date and time." };
      await recordOne(tx, user.id, p.data, at);
      const msg = {
        initial: "Initial email recorded as sent. Nothing was sent by this platform.",
        follow_up: "Follow-up recorded.",
        scheduled: "Scheduled date recorded. This is a planned activity, not an automated send.",
        delivery_failed: p.data.bounceType === "hard" ? "Hard bounce recorded. The address is restricted until a later qualifying verification is recorded." : "Delivery failure recorded.",
        status_update: "Outreach status updated.",
        note: "Internal note recorded.",
      }[p.data.kind];
      return { ok: true, message: msg };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

const bulkRowSchema = z.object({
  prospectId: z.string().uuid(),
  subject: optText(300),
  body: optText(20000),
  recipientEmail: optEmail,
});

const bulkSchema = z
  .object({
    prospectIds: z.array(z.string().uuid()).min(1, "Select at least one prospect.").max(200),
    kind: z.enum(["initial", "follow_up", "ready", "scheduled", "paused", "delivery_failed", "follow_up_date"]),
    occurredAt: z.string().optional().default(""),
    senderEmail: optEmail,
    nextFollowUpOn: optDate,
    followUpNumber: z.coerce.number().int().positive().max(20).optional().or(z.literal("").transform(() => undefined)),
    bounceType: z.enum(["hard", "soft", "unknown"]).optional(),
    /** Per-prospect message content. Overrides the saved draft for that prospect only. */
    rows: z.array(bulkRowSchema).max(200).optional(),
    confirmed: z.literal(true, { error: "Confirm the bulk update." }),
  })
  .superRefine((d, ctx) => {
    if (d.kind !== "follow_up_date" && !d.occurredAt.trim()) ctx.addIssue({ code: "custom", message: "Enter the actual date and time.", path: ["occurredAt"] });
    if (d.kind === "follow_up_date" && !d.nextFollowUpOn) ctx.addIssue({ code: "custom", message: "Enter the next follow-up date.", path: ["nextFollowUpOn"] });
  });

/**
 * Bulk record. Each prospect keeps its own personalised message: the per-row subject and body given
 * here, otherwise the latest approved (or saved) draft for that prospect. Nothing is replaced by a
 * shared body unless the caller sent that body explicitly for each row.
 */
export async function bulkRecordOutreach(input: z.input<typeof bulkSchema>): Promise<ActionResult<{ blocked: { name: string; reason: string }[] }>> {
  const user = await requireStaff();
  const p = bulkSchema.safeParse(input);
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  const perRow = new Map((d.rows ?? []).map((r) => [r.prospectId, r]));
  const blocked: { name: string; reason: string }[] = [];
  let done = 0;
  let withoutBody = 0;
  try {
    await asUser(user.id, async (tx) => {
      for (const id of d.prospectIds) {
        const pr = await prospectCtx(tx, id);
        if (!pr) continue;
        if (d.kind === "follow_up_date") {
          await tx`update prospects set next_follow_up_on = ${d.nextFollowUpOn}, follow_up_review_required = false, last_activity_at = now() where id = ${id}`;
          await tx`select app.log_event(${pr.workspace_id}::uuid, 'outreach.follow_up_date_changed', 'prospect', ${id}::uuid,
            ${`Next follow-up date for ${pr.organisation_name} changed to ${d.nextFollowUpOn}.`},
            ${tx.json({ next_follow_up_on: pr.next_follow_up_on })}, ${tx.json({ next_follow_up_on: d.nextFollowUpOn })}, true)`;
          done++;
          continue;
        }
        const relaxed = d.kind === "paused" || d.kind === "delivery_failed";
        const reason = await blockReason(tx, id, relaxed ? "prepare" : "ready");
        if (reason && d.kind !== "paused") {
          blocked.push({ name: pr.organisation_name, reason });
          continue;
        }
        const at = fromLocalInput(d.occurredAt, pr.timezone);
        if (!at) throw new Error("INVALID: enter a valid date and time");
        if (d.kind === "ready" || d.kind === "paused") {
          await tx`update prospects set outreach_status = ${d.kind}, last_activity_at = now() where id = ${id}`;
          await tx`select app.log_event(${pr.workspace_id}::uuid, ${`outreach.${d.kind}`}, 'prospect', ${id}::uuid,
            ${`${pr.organisation_name} marked ${d.kind === "ready" ? "ready for outreach" : "outreach paused"}.`}, null, null, false)`;
          done++;
          continue;
        }
        const row = perRow.get(id);
        const [draft] = await tx<{ id: string; status: string; contact_id: string | null; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string }[]>`
          select id, status, contact_id, recipient_name, recipient_email, sender_email, subject, body from outreach_drafts
          where prospect_id = ${id} and status in ('approved', 'draft', 'used')
          order by case status when 'approved' then 0 when 'draft' then 1 else 2 end, version desc limit 1`;
        let recipientEmail = row?.recipientEmail ?? draft?.recipient_email ?? null;
        let recipientName = draft?.recipient_name ?? null;
        let contactId = draft?.contact_id ?? null;
        if (!recipientEmail || row?.recipientEmail) {
          const [c] = await tx<{ id: string; full_name: string | null; email: string | null }[]>`
            select id, full_name, email from prospect_contacts where prospect_id = ${id} and email is not null
              and (${row?.recipientEmail ?? null}::text is null or lower(email) = lower(${row?.recipientEmail ?? null}))
            order by is_primary desc, sort limit 1`;
          if (c) { recipientEmail = recipientEmail ?? c.email; recipientName = c.full_name; contactId = c.id; }
        }
        if (!recipientEmail && (d.kind === "initial" || d.kind === "follow_up")) {
          blocked.push({ name: pr.organisation_name, reason: "No recipient email is recorded." });
          continue;
        }
        // Gate B for the actual intended recipient (suppression, verification, eligibility of that address).
        if (d.kind === "initial" || d.kind === "follow_up" || d.kind === "scheduled") {
          const [rr] = await tx<{ reason: string | null }[]>`select app.recipient_block_reason(p, ${recipientEmail}) as reason from prospects p where p.id = ${id}`;
          if (rr?.reason) { blocked.push({ name: pr.organisation_name, reason: rr.reason }); continue; }
        }
        // Row content wins; a draft is used only when the row gives no body of its own.
        const useDraft = !row?.body && !!draft;
        const body = row?.body ?? (useDraft ? draft!.body : null);
        const subject = row?.subject ?? (useDraft ? draft!.subject : null);
        if (!body && (d.kind === "initial" || d.kind === "follow_up")) withoutBody++;
        // An approved draft is always linked, so the database can check the message against what the client approved.
        const linkDraft = draft && (useDraft || draft.status === "approved") ? draft.id : undefined;
        const kind = d.kind;
        const refused = await tx.savepoint(async (sp) => { await recordOne(sp, user.id, {
          prospectId: id, kind, contactId: contactId ?? undefined, draftId: linkDraft, recipientName,
          recipientEmail, senderEmail: d.senderEmail ?? draft?.sender_email ?? null, subject, body, occurredAt: d.occurredAt,
          followUpNumber: d.kind === "follow_up" ? d.followUpNumber : undefined, nextAction: null,
          nextFollowUpOn: d.nextFollowUpOn, internalNotes: "Recorded through a bulk update.", statusTarget: undefined,
          isException: undefined, exceptionReason: null, bounceType: d.kind === "delivery_failed" ? d.bounceType ?? "unknown" : undefined,
        }, at); return null; }).catch((e: unknown) => {
          if (e instanceof Error && /OUTREACH_BLOCKED/.test(e.message)) return dbErrorMessage(e);
          throw e;
        });
        if (refused) { blocked.push({ name: pr.organisation_name, reason: refused }); continue; }
        done++;
      }
    });
    const parts = [`${done} prospect${done === 1 ? "" : "s"} updated.`];
    if (withoutBody) parts.push(`${withoutBody} had no message body, so the record has none.`);
    if (blocked.length) parts.push(`${blocked.length} skipped (see below).`);
    return { ok: done > 0 || blocked.length === 0, message: parts.join(" "), error: done === 0 && blocked.length ? "No prospects could be updated." : undefined, data: { blocked } };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e), data: { blocked } };
  } finally {
    refresh();
  }
}

export async function updateFollowUpDate(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("prospectId") ?? "");
  const date = optDate.parse(fd.get("nextFollowUpOn"));
  const nextAction = optText(500).parse(fd.get("nextAction"));
  try {
    return await asUser(user.id, async (tx) => {
      const pr = await prospectCtx(tx, id);
      if (!pr) return { ok: false, error: "Prospect not found." };
      await tx`update prospects set next_follow_up_on = ${date}, next_action = coalesce(${nextAction}, next_action),
               follow_up_review_required = false, last_activity_at = now() where id = ${id}`;
      await tx`select app.log_event(${pr.workspace_id}::uuid, 'outreach.follow_up_date_changed', 'prospect', ${id}::uuid,
        ${`Next follow-up date for ${pr.organisation_name} changed to ${date ?? "none"}.`},
        ${tx.json({ next_follow_up_on: pr.next_follow_up_on })}, ${tx.json({ next_follow_up_on: date })}, true)`;
      return { ok: true, message: "Follow-up date updated." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

// ------------------------------------------------------------------------------------------------
// Responses
// ------------------------------------------------------------------------------------------------
const OUTCOMES = ["not_established", "interested", "more_info_requested", "referred", "meeting_proposed", "meeting_booked",
  "meeting_completed", "qualified_opportunity", "future_opportunity", "not_interested", "no_response", "closed_won",
  "closed_lost", "do_not_contact"] as const;

const responseSchema = z.object({
  prospectId: z.string().uuid({ error: "Choose the prospect." }),
  contactId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  contactName: optText(200),
  receivedAt: z.string().min(1, "Enter when the reply was received."),
  subject: optText(300),
  content: z.string().trim().min(1, "Paste or summarise the response content.").max(20000),
  category: z.enum(["positive_interest", "request_for_information", "referral", "not_currently_relevant", "negative", "out_of_office", "unsubscribe", "other"]),
  interpretation: optText(4000),
  recommendedAction: optText(2000),
  followUpRequired: z.literal("on").optional(),
  assignedTo: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  clientAttention: z.literal("on").optional(),
  outcome: z.enum(OUTCOMES).optional().or(z.literal("").transform(() => undefined)),
  suppressionScope: z.enum(["organisation", "contact"]).optional().default("organisation"),
});

const DEFAULT_OUTCOME: Record<string, string | null> = {
  positive_interest: "interested",
  request_for_information: "more_info_requested",
  referral: "referred",
  not_currently_relevant: "future_opportunity",
  negative: "not_interested",
  unsubscribe: "do_not_contact",
  out_of_office: null,
  other: null,
};

export async function recordResponse(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = responseSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    return await asUser(user.id, async (tx) => {
      const pr = await prospectCtx(tx, d.prospectId);
      if (!pr) return { ok: false, error: "Prospect not found." };
      const at = fromLocalInput(d.receivedAt, pr.timezone);
      if (!at) return { ok: false, error: "Enter a valid date and time." };
      if (at.getTime() > Date.now() + 5 * 60_000) return { ok: false, error: "A response cannot be recorded with a future date." };
      let contactName = d.contactName;
      if (d.contactId && !contactName) {
        const [c] = await tx<{ full_name: string | null; job_title: string | null }[]>`select full_name, job_title from prospect_contacts where id = ${d.contactId}`;
        contactName = c?.full_name ?? c?.job_title ?? null;
      }
      const [resp] = await tx<{ id: string }[]>`insert into responses ${tx({
        prospect_id: d.prospectId, workspace_id: pr.workspace_id, contact_id: d.contactId ?? null, contact_name: contactName,
        received_at: at.toISOString(), subject: d.subject, content: d.content, category: d.category,
        interpretation: d.interpretation, recommended_action: d.recommendedAction, follow_up_required: !!d.followUpRequired,
        assigned_to: d.assignedTo ?? null, client_attention_required: !!d.clientAttention, recorded_by: user.id,
      } as Record<string, string | boolean | null>)} returning id`;
      const contactScope = d.category === "unsubscribe" && d.suppressionScope === "contact";
      if (contactScope && !d.contactId) return { ok: false, error: "Choose the contact who asked to unsubscribe, or record an organisation-wide suppression." };
      const outcome = contactScope ? d.outcome ?? null : d.outcome ?? DEFAULT_OUTCOME[d.category] ?? null;
      const automatic = d.category === "out_of_office";
      // A reply puts any planned follow-up on hold for review.
      await tx`update prospects set
          outreach_status = case when ${automatic} then outreach_status else 'response_received' end,
          follow_up_review_required = next_follow_up_on is not null,
          outcome = coalesce(${outcome}, outcome),
          do_not_contact = do_not_contact or ${d.category === "unsubscribe" && !contactScope},
          last_activity_at = now()
        where id = ${d.prospectId}`;
      if (d.category === "unsubscribe") {
        const [pp] = await tx<{ organisation_name: string; email: string | null }[]>`
          select p.organisation_name, (select email from prospect_contacts where id = ${d.contactId ?? null}) as email
          from prospects p where p.id = ${d.prospectId}`;
        if (contactScope && !pp!.email) return { ok: false, error: "The chosen contact has no email address to suppress. Record an organisation-wide suppression instead." };
        // A suppression: recorded with the original request and date, and protected from imports and casual removal.
        // The database applies it at once (app.apply_suppression): follow-ups cleared, drafts withdrawn, scheduled sends cancelled.
        await tx`insert into exclusions (workspace_id, organisation, domain_or_email, reason, scope, notes, added_by, level, is_suppression, basis, requested_on, source_response_id, request_channel)
                 values (${pr.workspace_id}, ${contactScope ? null : pp!.organisation_name}, ${pp!.email}, 'opt_out', 'workspace',
                         'Added automatically when an unsubscribe / do-not-contact response was recorded.', ${user.id},
                         ${contactScope ? "contact" : "organisation"}, true, 'Unsubscribe or do-not-contact request', ${at.toISOString().slice(0, 10)}, ${resp!.id},
                         'Reply received in the outreach mailbox (recorded as a response)')`;
        // Pending outreach leaves the ready queues; history is kept.
        if (!contactScope) {
          await tx`update prospects set outreach_status = case when outreach_status in ('message_prepared', 'ready', 'scheduled') then 'paused' else outreach_status end,
                     next_follow_up_on = null where id = ${d.prospectId}`;
        }
      }
      const positive = d.category === "positive_interest" || d.category === "request_for_information";
      await tx`select app.log_event(${pr.workspace_id}::uuid, 'response.recorded', 'prospect', ${d.prospectId}::uuid,
        ${positive ? `An interested response was recorded from ${pr.organisation_name}.` : `A response was recorded from ${pr.organisation_name}.`},
        null, ${tx.json({ category: d.category })}, true)`;
      if (positive) {
        await tx`select app.notify(${pr.workspace_id}::uuid, 'clients', 'interested_prospect',
          ${`Interested response recorded: ${pr.organisation_name}`}, ${d.interpretation ?? null},
          ${`/c/${pr.slug}/conversations/${d.prospectId}`}, null, false)`;
      }
      if (d.clientAttention) {
        await tx`select app.notify(${pr.workspace_id}::uuid, 'reviewers', 'clarification_requested',
          ${`Your input is requested: response from ${pr.organisation_name}`}, ${d.recommendedAction ?? null},
          ${`/c/${pr.slug}/conversations/${d.prospectId}`}, null, false)`;
      }
      return { ok: true, message: "Response recorded." + (d.category === "unsubscribe" ? (contactScope ? " The address is suppressed; other contacts at the organisation are unaffected." : " The organisation is suppressed and marked do not contact; pending outreach is paused.") : "") };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

export async function setOutcome(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("prospectId") ?? "");
  const outcome = z.enum(OUTCOMES).safeParse(fd.get("outcome"));
  const note = optText(1000).parse(fd.get("note"));
  if (!outcome.success) return { ok: false, error: "Choose an outcome." };
  try {
    return await asUser(user.id, async (tx) => {
      const [p] = await tx<{ workspace_id: string; organisation_name: string; outcome: string; do_not_contact: boolean }[]>`
        select workspace_id, organisation_name, outcome, do_not_contact from prospects where id = ${id}`;
      if (!p) return { ok: false, error: "Prospect not found." };
      if (p.do_not_contact && outcome.data !== "do_not_contact" && !note) {
        return { ok: false, error: "This prospect is marked do not contact. Give a reason to change the outcome." };
      }
      await tx`update prospects set outcome = ${outcome.data},
        do_not_contact = case when ${outcome.data} = 'do_not_contact' then true when ${note} is not null then false else do_not_contact end,
        last_activity_at = now() where id = ${id}`;
      await tx`select app.log_event(${p.workspace_id}::uuid, 'prospect.outcome_changed', 'prospect', ${id}::uuid,
        ${`Outcome for ${p.organisation_name} recorded as ${outcome.data.replace(/_/g, " ")}${note ? ` (${note})` : ""}.`},
        ${tx.json({ outcome: p.outcome })}, ${tx.json({ outcome: outcome.data })}, ${outcome.data !== "do_not_contact"})`;
      return { ok: true, message: "Outcome updated." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

// ------------------------------------------------------------------------------------------------
// Opportunities and meetings
// ------------------------------------------------------------------------------------------------
const oppSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  prospectId: z.string().uuid({ error: "Choose the prospect." }),
  contactId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  contactName: optText(200),
  description: z.string().trim().min(3, "Describe the opportunity.").max(4000),
  relevantService: optText(500),
  qualificationNotes: optText(4000),
  stage: z.enum(["identified", "qualified", "meeting_scheduled", "proposal", "negotiation", "won", "lost", "on_hold"]),
  nextAction: optText(1000),
  ownerId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  estimatedValue: z.union([z.literal(""), z.coerce.number().nonnegative()]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  valueCurrency: optText(8),
  clientInvolvement: z.literal("on").optional(),
});

const QUALIFIED = ["qualified", "meeting_scheduled", "proposal", "negotiation", "won"];

export async function saveOpportunity(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = oppSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    return await asUser(user.id, async (tx) => {
      const pr = await prospectCtx(tx, d.prospectId);
      if (!pr) return { ok: false, error: "Prospect not found." };
      const fields = {
        contact_id: d.contactId ?? null, contact_name: d.contactName, description: d.description, relevant_service: d.relevantService,
        qualification_notes: d.qualificationNotes, stage: d.stage, next_action: d.nextAction, owner_id: d.ownerId ?? null,
        estimated_value: d.estimatedValue, value_currency: d.estimatedValue !== null ? d.valueCurrency : null,
        client_involvement_required: !!d.clientInvolvement,
      };
      let prevStage: string | null = null;
      if (d.id) {
        const [o] = await tx<{ stage: string }[]>`select stage from opportunities where id = ${d.id} and prospect_id = ${d.prospectId}`;
        if (!o) return { ok: false, error: "Opportunity not found." };
        prevStage = o.stage;
        await tx`update opportunities set ${tx(fields as Record<string, string | number | boolean | null>)}, last_activity_at = now(),
                 qualified_at = case when qualified_at is null and ${QUALIFIED.includes(d.stage)} then now() else qualified_at end
                 where id = ${d.id}`;
      } else {
        await tx`insert into opportunities ${tx({ ...fields, prospect_id: d.prospectId, workspace_id: pr.workspace_id, created_by: user.id,
          qualified_at: QUALIFIED.includes(d.stage) ? new Date().toISOString() : null } as Record<string, string | number | boolean | null>)}`;
      }
      const outcome = d.stage === "won" ? "closed_won" : d.stage === "lost" ? "closed_lost" : QUALIFIED.includes(d.stage) ? "qualified_opportunity" : null;
      if (outcome) {
        await tx`update prospects set outcome = ${outcome}, last_activity_at = now() where id = ${d.prospectId}
                 and outcome <> 'do_not_contact'
                 and (${outcome} in ('closed_won', 'closed_lost')
                      or outcome not in ('meeting_booked', 'meeting_completed', 'closed_won', 'closed_lost'))`;
      }
      if (prevStage !== d.stage) {
        await tx`select app.log_event(${pr.workspace_id}::uuid, 'opportunity.stage', 'prospect', ${d.prospectId}::uuid,
          ${prevStage ? `Opportunity with ${pr.organisation_name} moved to ${d.stage.replace(/_/g, " ")}.` : `Opportunity recorded with ${pr.organisation_name}.`},
          ${tx.json({ stage: prevStage })}, ${tx.json({ stage: d.stage })}, true)`;
      }
      return { ok: true, message: "Opportunity saved." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}

const meetingSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  prospectId: z.string().uuid({ error: "Choose the prospect." }),
  opportunityId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  title: z.string().trim().min(3, "Give the meeting a title.").max(300),
  contactName: optText(200),
  startsAt: z.string().min(1, "Enter the meeting date and time."),
  timezone: z.string().trim().min(1).max(64),
  location: optText(1000),
  status: z.enum(["proposed", "awaiting_confirmation", "confirmed", "rescheduled", "completed", "cancelled", "no_show"]),
  participants: optText(2000),
  objective: optText(4000),
  prepNotes: optText(8000),
  outcome: optText(8000),
  nextAction: optText(2000),
});

export async function saveMeeting(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = meetingSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    Intl.DateTimeFormat("en-GB", { timeZone: d.timezone });
  } catch {
    return { ok: false, error: "Unknown time zone. Use a name such as Asia/Kolkata or America/New_York." };
  }
  const at = fromLocalInput(d.startsAt, d.timezone);
  if (!at) return { ok: false, error: "Enter a valid date and time." };
  try {
    return await asUser(user.id, async (tx) => {
      const pr = await prospectCtx(tx, d.prospectId);
      if (!pr) return { ok: false, error: "Prospect not found." };
      const fields = {
        opportunity_id: d.opportunityId ?? null, title: d.title, contact_name: d.contactName, starts_at: at.toISOString(),
        timezone: d.timezone, location: d.location, status: d.status, participants: d.participants, objective: d.objective,
        prep_notes: d.prepNotes, outcome: d.outcome, next_action: d.nextAction,
      };
      let prev: string | null = null;
      let meetingId = d.id;
      if (d.id) {
        const [m] = await tx<{ status: string }[]>`select status from meetings where id = ${d.id} and prospect_id = ${d.prospectId}`;
        if (!m) return { ok: false, error: "Meeting not found." };
        prev = m.status;
        await tx`update meetings set ${tx(fields as Record<string, string | null>)} where id = ${d.id}`;
      } else {
        const [row] = await tx<{ id: string }[]>`insert into meetings ${tx({ ...fields, prospect_id: d.prospectId, workspace_id: pr.workspace_id, created_by: user.id } as Record<string, string | null>)} returning id`;
        meetingId = row!.id;
      }
      await tx`update meetings set
          confirmed_at = case when status in ('confirmed', 'completed', 'rescheduled') then coalesce(confirmed_at, now()) else confirmed_at end,
          completed_at = case when status = 'completed' then coalesce(completed_at, now()) else completed_at end
        where id = ${meetingId!}`;
      const outcome = { proposed: "meeting_proposed", awaiting_confirmation: "meeting_proposed", confirmed: "meeting_booked", rescheduled: "meeting_booked", completed: "meeting_completed" }[d.status as string];
      if (outcome) {
        await tx`update prospects set outcome = ${outcome}, last_activity_at = now() where id = ${d.prospectId}
                 and outcome not in ('closed_won', 'closed_lost', 'do_not_contact')`;
      }
      if (prev !== d.status) {
        await tx`select app.log_event(${pr.workspace_id}::uuid, ${`meeting.${d.status}`}, 'meeting', ${meetingId!}::uuid,
          ${`Meeting with ${pr.organisation_name} ${prev ? `is now ${d.status.replace(/_/g, " ")}` : `recorded as ${d.status.replace(/_/g, " ")}`}.`},
          ${tx.json({ status: prev })}, ${tx.json({ status: d.status })}, true)`;
        if (d.status === "confirmed") {
          await tx`select app.notify(${pr.workspace_id}::uuid, 'clients', 'meeting_confirmed', ${`Meeting confirmed: ${pr.organisation_name}`},
            ${d.title}, ${`/c/${pr.slug}/opportunities#meeting-${meetingId}`}, null, false)`;
        }
      }
      return { ok: true, message: "Meeting saved. No calendar invitation has been sent." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    refresh();
  }
}
