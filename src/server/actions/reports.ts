"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { optText, firstZodError } from "@/lib/schemas";
import { zonedMidnight, addDays, formatLongDate, ymdInTz } from "@/lib/format";
import { buildReportFacts } from "@/server/report-facts";
import { REPORT_SECTIONS } from "@/lib/report-sections";
import type { ActionResult } from "@/lib/action";

const createSchema = z.object({
  campaignId: z.string().uuid({ error: "Choose a campaign." }),
  kind: z.enum(["daily", "weekly"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the reporting date."),
});

export async function createReport(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = createSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  let id = "";
  try {
    const res = await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; name: string; timezone: string }[]>`
        select c.workspace_id, c.name, w.timezone from campaigns c join workspaces w on w.id = c.workspace_id where c.id = ${d.campaignId}`;
      if (!c) return { ok: false, error: "Campaign not found." } as ActionResult;
      // Daily: the chosen day. Weekly: the seven days ending on the chosen day.
      const startYmd = d.kind === "daily" ? d.date : addDays(d.date, -6);
      const start = zonedMidnight(startYmd, c.timezone);
      const end = zonedMidnight(addDays(d.date, 1), c.timezone);
      const title = d.kind === "daily"
        ? `Daily update — ${formatLongDate(d.date)}`
        : `Weekly update — ${formatLongDate(startYmd)} to ${formatLongDate(d.date)}`;
      const [row] = await tx<{ id: string }[]>`
        insert into reports (workspace_id, campaign_id, kind, title, period_start, period_end, created_by)
        values (${c.workspace_id}, ${d.campaignId}, ${d.kind}, ${title}, ${start.toISOString()}, ${end.toISOString()}, ${user.id})
        returning id`;
      id = row!.id;
      return { ok: true } as ActionResult;
    });
    if (!res.ok) return res;
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/reports/${id}`);
}

const sectionSchema = z.object({
  reportId: z.string().uuid(),
  lockVersion: z.coerce.number().int(),
  title: z.string().trim().min(3).max(300),
  ...Object.fromEntries(REPORT_SECTIONS.map((s) => [s.key, optText(10000)])),
});

export async function saveReportDraft(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const p = sectionSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data as Record<string, unknown> & { reportId: string; lockVersion: number; title: string };
  const sections = Object.fromEntries(REPORT_SECTIONS.map((s) => [s.key, (d[s.key] as string | null) ?? null]));
  try {
    return await asUser(user.id, async (tx) => {
      const [r] = await tx<{ lock_version: number }[]>`select lock_version from reports where id = ${d.reportId} for update`;
      if (!r) return { ok: false, error: "Report not found." };
      if (r.lock_version !== d.lockVersion) return { ok: false, error: "Someone else saved this report after you opened it. Reload and re-apply your edits." };
      await tx`update reports set title = ${d.title}, sections = ${tx.json(sections)}, has_unpublished_changes = true,
               lock_version = lock_version + 1 where id = ${d.reportId}`;
      return { ok: true, message: "Draft saved. Clients cannot see unpublished changes." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

export async function publishReport(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("reportId") ?? "");
  const note = optText(1000).parse(fd.get("revisionNote"));
  try {
    const res = await asUser(user.id, async (tx) => {
      const [r] = await tx<{ id: string; workspace_id: string; campaign_id: string; kind: string; title: string; period_start: Date; period_end: Date;
        sections: Record<string, string | null>; current_revision: number; has_unpublished_changes: boolean; slug: string }[]>`
        select r.*, w.slug from reports r join workspaces w on w.id = r.workspace_id where r.id = ${id} for update of r`;
      if (!r) return { ok: false, error: "Report not found." } as ActionResult;
      const [perm] = await tx<{ ok: boolean }[]>`select app.can_publish(${r.workspace_id}::uuid) as ok`;
      if (!perm?.ok) return { ok: false, error: "You do not have publishing rights in this workspace." } as ActionResult;
      if (r.current_revision > 0 && !r.has_unpublished_changes && !fd.get("refreshMetrics"))
        return { ok: false, error: "There are no unpublished changes." } as ActionResult;
      if (r.current_revision > 0 && !note) return { ok: false, error: "Describe what changed in this revision." } as ActionResult;
      if (!Object.values(r.sections ?? {}).some((v) => v && String(v).trim())) {
        return { ok: false, error: "Write at least one narrative section before publishing." } as ActionResult;
      }
      const now = new Date();
      const cutoff = new Date(Math.min(now.getTime(), new Date(r.period_end).getTime()));
      // The metrics snapshot is computed once here and stored; later corrections never rewrite it.
      const [m] = await tx<{ metrics: Record<string, unknown> }[]>`
        select app.campaign_metrics(${r.workspace_id}::uuid, ${r.campaign_id}::uuid, ${new Date(r.period_start).toISOString()}::timestamptz,
                                    ${cutoff.toISOString()}::timestamptz, '{}'::jsonb) as metrics`;
      const rev = r.current_revision + 1;
      await tx`insert into report_revisions (report_id, workspace_id, campaign_id, kind, title, revision, period_start, period_end,
                                             cutoff_at, sections, metrics, revision_note, published_by)
               values (${r.id}, ${r.workspace_id}, ${r.campaign_id}, ${r.kind}, ${r.title}, ${rev}, ${new Date(r.period_start).toISOString()},
                       ${new Date(r.period_end).toISOString()}, ${cutoff.toISOString()}, ${tx.json(r.sections)}, ${tx.json(m!.metrics as never)}, ${note}, ${user.id})`;
      await tx`update reports set status = 'published', current_revision = ${rev}, has_unpublished_changes = false,
               lock_version = lock_version + 1 where id = ${r.id}`;
      await tx`select app.log_event(${r.workspace_id}::uuid, 'report.published', 'report', ${r.id}::uuid,
        ${rev === 1 ? `ProdDock published the ${r.title.toLowerCase().startsWith("weekly") ? "weekly" : "daily"} progress report: ${r.title}.` : `ProdDock published revision ${rev} of ${r.title}: ${note}`},
        null, ${tx.json({ revision: rev })}, true)`;
      await tx`select app.notify(${r.workspace_id}::uuid, 'clients', 'report_published',
        ${rev === 1 ? `New progress report: ${r.title}` : `Updated progress report: ${r.title}`}, ${note},
        ${`/c/${r.slug}/reports/${r.id}`}, ${`report:${r.id}`}, false)`;
      return { ok: true, message: rev === 1 ? "Report published. The client has been notified in the app." : `Revision ${rev} published. Earlier revisions remain available.` } as ActionResult;
    });
    return res;
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
    revalidatePath("/c", "layout");
  }
}

/**
 * Today's daily update for a campaign: opens the existing draft, or creates one with the factual
 * sections drafted from today's records. The narrative sections are left for the team.
 */
export async function openTodaysReport(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const campaignId = String(fd.get("campaignId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return { ok: false, error: "Choose a campaign." };
  let id = "";
  try {
    const res = await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; timezone: string }[]>`
        select c.workspace_id, w.timezone from campaigns c join workspaces w on w.id = c.workspace_id
        where c.id = ${campaignId} and app.is_workspace_staff(c.workspace_id)`;
      if (!c) return { ok: false, error: "Campaign not found." } as ActionResult;
      const today = ymdInTz(new Date(), c.timezone);
      const start = zonedMidnight(today, c.timezone);
      const end = zonedMidnight(addDays(today, 1), c.timezone);
      const [existing] = await tx<{ id: string }[]>`
        select id from reports where campaign_id = ${campaignId} and kind = 'daily' and period_start = ${start.toISOString()}
        order by created_at limit 1`;
      if (existing) { id = existing.id; return { ok: true } as ActionResult; }
      const facts = await buildReportFacts(tx, campaignId, start, new Date(Math.min(Date.now(), end.getTime())));
      const [row] = await tx<{ id: string }[]>`
        insert into reports (workspace_id, campaign_id, kind, title, period_start, period_end, sections, created_by)
        values (${c.workspace_id}, ${campaignId}, 'daily', ${`Daily update — ${formatLongDate(today)}`}, ${start.toISOString()}, ${end.toISOString()},
                ${tx.json(facts)}, ${user.id})
        returning id`;
      id = row!.id;
      return { ok: true } as ActionResult;
    });
    if (!res.ok) return res;
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
  revalidatePath("/admin", "layout");
  redirect(`/admin/reports/${id}`);
}

/** Re-drafts the factual sections from current records. The team's own sections are untouched. */
export async function refreshReportFacts(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("reportId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Report not found." };
  try {
    return await asUser(user.id, async (tx) => {
      const [r] = await tx<{ campaign_id: string; period_start: Date; period_end: Date; sections: Record<string, string | null> | null }[]>`
        select campaign_id, period_start, period_end, sections from reports where id = ${id} for update`;
      if (!r) return { ok: false, error: "Report not found." };
      const facts = await buildReportFacts(tx, r.campaign_id, new Date(r.period_start), new Date(Math.min(Date.now(), new Date(r.period_end).getTime())));
      const sections = { ...(r.sections ?? {}), ...facts };
      await tx`update reports set sections = ${tx.json(sections)}, has_unpublished_changes = true, lock_version = lock_version + 1 where id = ${id}`;
      return { ok: true, message: "Recorded activity re-drafted from today's records." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}
