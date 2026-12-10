"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { optText, optDate, firstZodError } from "@/lib/schemas";
import { SETTING_FIELDS, type CampaignSettings } from "@/lib/campaign-fields";
import { effectivePolicy, policyChanges, policyFromForm, POLICY_DEFAULTS } from "@/lib/research/policy";
import type { ActionResult } from "@/lib/action";

const coreSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  lockVersion: z.coerce.number().int().optional(),
  workspaceId: z.string().uuid({ error: "Choose the client workspace." }),
  name: z.string().trim().min(3, "Give the campaign a name.").max(200),
  objective: optText(4000),
  status: z.enum(["draft", "active", "paused", "completed", "archived"]),
  approvalRequired: z.enum(["true", "false"]).transform((v) => v === "true"),
  messageApprovalRequired: z.enum(["true", "false"]).transform((v) => v === "true"),
  startDate: optDate,
  endDate: optDate,
  assignedStaffId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  clientContactName: optText(200),
  changeNote: optText(1000),
});

function parseSettings(fd: FormData): { settings: CampaignSettings; error?: string } {
  const settings: CampaignSettings = {};
  for (const f of SETTING_FIELDS) {
    if (f.kind === "days") {
      settings[f.key] = fd.getAll(`s.${f.key}`).map(String);
      continue;
    }
    const raw = String(fd.get(`s.${f.key}`) ?? "").trim();
    if (f.kind === "list") settings[f.key] = raw ? raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
    else if (f.kind === "number") {
      if (!raw) settings[f.key] = null;
      else if (Number.isNaN(Number(raw))) return { settings, error: `${f.label} must be a number.` };
      else settings[f.key] = Number(raw);
    } else settings[f.key] = raw || null;
    if (typeof settings[f.key] === "string" && (settings[f.key] as string).length > 6000) return { settings, error: `${f.label} is too long.` };
  }
  for (const tzKey of ["client_timezone", "target_timezone"]) {
    const tz = settings[tzKey];
    if (typeof tz === "string" && tz) {
      try {
        Intl.DateTimeFormat("en-GB", { timeZone: tz });
      } catch {
        return { settings, error: `“${tz}” is not a recognised time zone. Use a name such as Asia/Kolkata.` };
      }
    }
  }
  return { settings };
}

const CORE_LABELS: Record<string, string> = {
  name: "Campaign name", objective: "Objective", status: "Status", approval_required: "Prospect approval required",
  message_approval_required: "Email approval required", start_date: "Start date", end_date: "End date",
  assigned_staff_id: "Assigned ProdDock team member", client_contact_name: "Client point of contact",
};

export async function saveCampaign(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = coreSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  if (d.endDate && d.startDate && d.endDate < d.startDate) return { ok: false, error: "The end date is before the start date." };
  const { settings, error } = parseSettings(fd);
  if (error) return { ok: false, error };
  // Qualification & Outreach Policy: kept inside settings so it is versioned with the campaign.
  const policySubmitted = fd.get("qp.present") === "1";
  let createdId: string | null = null;
  try {
    const res = await asUser(user.id, async (tx) => {
      const core = {
        name: d.name, objective: d.objective, status: d.status, approval_required: d.approvalRequired,
        message_approval_required: d.messageApprovalRequired, start_date: d.startDate, end_date: d.endDate,
        assigned_staff_id: d.assignedStaffId ?? null, client_contact_name: d.clientContactName,
      };
      if (d.id) {
        const [cur] = await tx<Record<string, unknown>[]>`select * from campaigns where id = ${d.id} for update`;
        if (!cur) return { ok: false, error: "Campaign not found." } as ActionResult;
        if (d.lockVersion !== undefined && cur.lock_version !== d.lockVersion) {
          return { ok: false, error: "Someone else changed this campaign after you opened it. Reload and re-apply your edits." } as ActionResult;
        }
        const prevPolicy = effectivePolicy(cur.settings as Record<string, unknown>);
        if (policySubmitted) {
          const r = policyFromForm(fd, prevPolicy);
          if (r.error) return { ok: false, error: r.error } as ActionResult;
          settings.qualification_policy = r.policy as unknown as Record<string, unknown>;
        } else if (prevPolicy) {
          settings.qualification_policy = prevPolicy as unknown as Record<string, unknown>;
        }
        const changed: string[] = policyChanges(prevPolicy, effectivePolicy(settings as Record<string, unknown>));
        for (const [k, v] of Object.entries(core)) {
          if (String(cur[k] ?? "") !== String(v ?? "")) changed.push(CORE_LABELS[k] ?? k);
        }
        const curSettings = (cur.settings ?? {}) as CampaignSettings;
        for (const f of SETTING_FIELDS) {
          if (JSON.stringify(curSettings[f.key] ?? null) !== JSON.stringify(settings[f.key] ?? null)
              && !(Array.isArray(settings[f.key]) && (settings[f.key] as string[]).length === 0 && !curSettings[f.key])) {
            changed.push(f.label);
          }
        }
        if (changed.length === 0) return { ok: true, message: "No changes to save." } as ActionResult;
        if (core.status === "archived" && cur.status !== "archived") {
          const [perm] = await tx<{ ok: boolean }[]>`select app.can_delete(${cur.workspace_id as string}::uuid) as ok`;
          if (!perm?.ok) return { ok: false, error: "You do not have permission to archive campaigns." } as ActionResult;
        }
        const [row] = await tx<Record<string, unknown>[]>`
          update campaigns set ${tx(core as Record<string, string | boolean | null>)}, settings = ${tx.json(settings as never)},
            settings_version = settings_version + 1, lock_version = lock_version + 1,
            archived_at = case when ${core.status} = 'archived' then coalesce(archived_at, now()) else null end
          where id = ${d.id} returning *`;
        await tx`insert into campaign_revisions (campaign_id, workspace_id, version, snapshot, changed_fields, summary, changed_by)
                 values (${d.id}, ${row!.workspace_id as string}, ${row!.settings_version as number}, ${tx.json(row as never)},
                         ${changed}::text[], ${d.changeNote}, ${user.id})`;
        await tx`select app.log_event(${row!.workspace_id as string}::uuid, 'campaign.settings_changed', 'campaign', ${d.id}::uuid,
          ${d.changeNote ? `Campaign settings updated: ${d.changeNote}` : `Campaign settings updated (${changed.slice(0, 4).join(", ")}${changed.length > 4 ? "…" : ""}).`},
          null, ${tx.json({ changed_fields: changed, version: row!.settings_version })}, true)`;
        return { ok: true, message: `Saved as version ${row!.settings_version}. Earlier scores and decisions are unchanged.` } as ActionResult;
      }
      // New campaigns start with the ProdDock standard policy (or the values given in the form).
      const r = policySubmitted ? policyFromForm(fd, null) : { policy: { ...POLICY_DEFAULTS, adopted_on: new Date().toISOString().slice(0, 10) } };
      if ("error" in r && r.error) return { ok: false, error: r.error } as ActionResult;
      settings.qualification_policy = r.policy as unknown as Record<string, unknown>;
      const [row] = await tx<Record<string, unknown>[]>`
        insert into campaigns ${tx({ ...core, workspace_id: d.workspaceId, created_by: user.id } as Record<string, string | boolean | null>)}
        returning *`;
      await tx`update campaigns set settings = ${tx.json(settings as never)} where id = ${row!.id as string}`;
      await tx`insert into campaign_revisions (campaign_id, workspace_id, version, snapshot, changed_fields, summary, changed_by)
               values (${row!.id as string}, ${d.workspaceId}, 1, ${tx.json({ ...row, settings } as never)}, '{}'::text[], 'Campaign created', ${user.id})`;
      await tx`select app.log_event(${d.workspaceId}::uuid, 'campaign.created', 'campaign', ${row!.id as string}::uuid,
        ${`Campaign created: ${d.name}.`}, null, null, ${d.status !== "draft"})`;
      createdId = row!.id as string;
      // Duplicating: copy the source campaign's current scorecard (criteria only, never prospects or decisions).
      const copyFrom = String(fd.get("copyScorecardFrom") ?? "");
      if (/^[0-9a-f-]{36}$/i.test(copyFrom)) {
        const [src] = await tx<{ id: string; name: string; max_score: number; threshold: number; notes: string | null }[]>`
          select t.id, t.name, t.max_score, t.threshold, t.notes from campaigns c join scorecard_templates t on t.id = c.scorecard_template_id
          where c.id = ${copyFrom} and app.is_workspace_staff(c.workspace_id)`;
        if (src) {
          const [t] = await tx<{ id: string }[]>`
            insert into scorecard_templates (workspace_id, campaign_id, name, version, max_score, threshold, notes, is_current, created_by)
            values (${d.workspaceId}, ${createdId}, ${src.name}, 1, ${src.max_score}, ${src.threshold}, ${src.notes}, true, ${user.id}) returning id`;
          await tx`insert into scorecard_criteria (template_id, workspace_id, label, description, points, sort)
                   select ${t!.id}, ${d.workspaceId}, label, description, points, sort from scorecard_criteria where template_id = ${src.id}`;
          await tx`update campaigns set scorecard_template_id = ${t!.id} where id = ${createdId}`;
        }
      }
      return { ok: true } as ActionResult;
    });
    if (!res.ok || !createdId) return res;
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
    revalidatePath("/c", "layout");
  }
  redirect(`/admin/campaigns/${createdId}?tab=scorecard&created=1`);
}

const criterionSchema = z.object({
  label: z.string().trim().min(2, "Each criterion needs a label.").max(300),
  description: optText(1000),
  points: z.coerce.number().refine((n) => n !== 0 && Math.abs(n) <= 100, "Points must be non-zero."),
});

const scorecardSchema = z.object({
  campaignId: z.string().uuid(),
  name: z.string().trim().min(2, "Name the scorecard.").max(200),
  threshold: z.coerce.number(),
  notes: optText(2000),
  criteria: z.array(criterionSchema).min(1, "Add at least one criterion.").max(30),
});

/** Saves a new scorecard version. Existing assessments keep the version they were scored with. */
export async function saveScorecard(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  let criteria: unknown;
  try {
    criteria = JSON.parse(String(fd.get("criteria") ?? "[]"));
  } catch {
    return { ok: false, error: "The criteria could not be read." };
  }
  const p = scorecardSchema.safeParse({ ...Object.fromEntries(fd), criteria });
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  const max = d.criteria.filter((c) => c.points > 0).reduce((s, c) => s + c.points, 0);
  if (max <= 0) return { ok: false, error: "Add at least one criterion that awards positive points." };
  if (d.threshold > max) return { ok: false, error: `The qualification threshold cannot exceed the maximum score (${max}).` };
  try {
    return await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; scorecard_template_id: string | null; name: string }[]>`
        select workspace_id, scorecard_template_id, name from campaigns where id = ${d.campaignId}`;
      if (!c) return { ok: false, error: "Campaign not found." };
      const [prev] = c.scorecard_template_id
        ? await tx<{ id: string; version: number }[]>`select id, version from scorecard_templates where id = ${c.scorecard_template_id}`
        : [];
      if (prev) await tx`update scorecard_templates set is_current = false where id = ${prev.id}`;
      const [t] = await tx<{ id: string; version: number }[]>`
        insert into scorecard_templates (workspace_id, campaign_id, name, version, max_score, threshold, notes, is_current, supersedes_id, created_by)
        values (${c.workspace_id}, ${d.campaignId}, ${d.name}, ${(prev?.version ?? 0) + 1}, ${max}, ${d.threshold}, ${d.notes}, true, ${prev?.id ?? null}, ${user.id})
        returning id, version`;
      for (const [i, cr] of d.criteria.entries()) {
        await tx`insert into scorecard_criteria (template_id, workspace_id, label, description, points, sort)
                 values (${t!.id}, ${c.workspace_id}, ${cr.label}, ${cr.description}, ${cr.points}, ${i})`;
      }
      await tx`update campaigns set scorecard_template_id = ${t!.id} where id = ${d.campaignId}`;
      await tx`select app.log_event(${c.workspace_id}::uuid, 'scorecard.saved', 'campaign', ${d.campaignId}::uuid,
        ${`Scorecard for ${c.name} updated to version ${t!.version} (maximum ${max}, threshold ${d.threshold}).`}, null, null, true)`;
      return { ok: true, message: `Scorecard version ${t!.version} saved. Previously scored prospects keep their original scorecard version.` };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

// ------------------------------------------------------------------------------------------------
// Exclusion list
// ------------------------------------------------------------------------------------------------
const exclusionSchema = z.object({
  workspaceId: z.string().uuid(),
  campaignId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  organisation: optText(300),
  domainOrEmail: optText(300),
  reason: z.enum(["existing_client", "existing_opportunity", "competitor", "previous_rejection", "opt_out", "not_relevant", "client_requested", "hard_bounce", "complaint"]),
  level: z.enum(["organisation", "contact"]).default("organisation"),
  notes: optText(2000),
  revisitOn: optDate,
  requestedOn: optDate,
  requestChannel: optText(200),
});
const SUPPRESSING = ["opt_out", "hard_bounce", "complaint"];

export async function addExclusion(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = exclusionSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  if (!d.organisation && !d.domainOrEmail) return { ok: false, error: "Enter an organisation, domain or email address." };
  if (d.level === "contact" && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(d.domainOrEmail ?? "")) return { ok: false, error: "A contact-level entry needs the exact email address." };
  const suppression = SUPPRESSING.includes(d.reason);
  const today = new Date().toISOString().slice(0, 10);
  if (d.requestedOn && d.requestedOn > today) return { ok: false, error: "The date the request was received cannot be in the future." };
  try {
    return await asUser(user.id, async (tx) => {
      // Suppressions always apply to the whole workspace (the database enforces this too).
      const [x] = await tx<{ id: string; response_due_on: string | null }[]>`
        insert into exclusions (workspace_id, campaign_id, organisation, domain_or_email, reason, scope, notes, revisit_on, added_by, level, is_suppression, basis, requested_on, request_channel)
               values (${d.workspaceId}, ${d.campaignId ?? null}, ${d.level === "contact" ? null : d.organisation}, ${d.domainOrEmail?.toLowerCase() ?? null}, ${d.reason},
                       ${d.campaignId && !suppression ? "campaign" : "workspace"}, ${d.notes}, ${suppression ? null : d.revisitOn}, ${user.id}, ${d.level}, ${suppression},
                       ${suppression ? "Recorded manually by ProdDock" : null}, ${suppression ? (d.requestedOn ?? today) : null}, ${suppression ? d.requestChannel : null})
        returning id, response_due_on::text`;
      await tx`select app.log_event(${d.workspaceId}::uuid, 'exclusion.added', 'exclusion', ${x!.id}::uuid,
        ${`Exclusion added: ${d.organisation ?? d.domainOrEmail} (${d.reason.replace(/_/g, " ")}).`}, null, null, false)`;
      return { ok: true, message: suppression
        ? `Suppression recorded for every campaign of this client. Outreach is blocked now.${x!.response_due_on ? ` Response due by ${x!.response_due_on}.` : ""}`
        : "Added to the exclusion list. Outreach to matching prospects is now blocked." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

export async function liftExclusion(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id") ?? "");
  const reason = String(fd.get("reason") ?? "").trim();
  if (!reason) return { ok: false, error: "Give a reason for lifting the exclusion." };
  try {
    return await asUser(user.id, async (tx) => {
      const [e] = await tx<{ workspace_id: string; organisation: string | null; domain_or_email: string | null; reason: string; is_suppression: boolean }[]>`
        select workspace_id, organisation, domain_or_email, reason, is_suppression from exclusions where id = ${id} and lifted_at is null`;
      if (!e) return { ok: false, error: "Exclusion not found or already lifted." };
      if (e.reason === "opt_out" || e.is_suppression) {
        const [perm] = await tx<{ ok: boolean }[]>`select app.is_super_admin() as ok`;
        if (!perm?.ok) return { ok: false, error: "Only a super admin can lift a suppression." };
        if (reason.length < 10) return { ok: false, error: "Record the documented basis for lifting this suppression (for example, the date and form of the recipient's renewed consent)." };
      }
      await tx`update exclusions set lifted_at = now(), lifted_by = ${user.id}, lift_reason = ${reason} where id = ${id}`;
      await tx`select app.log_event(${e.workspace_id}::uuid, 'exclusion.lifted', 'exclusion', ${id}::uuid,
        ${`Exclusion lifted for ${e.organisation ?? e.domain_or_email}: ${reason}`}, null, null, false)`;
      return { ok: true, message: "Exclusion lifted. The history is kept." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}
