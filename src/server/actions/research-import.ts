"use server";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage, type Tx } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { ymdInTz } from "@/lib/format";
import type { ActionResult } from "@/lib/action";
import { prospectSchema, firstZodError } from "@/lib/schemas";
import {
  checkProspect, fingerprintSource, hasErrors, normaliseProspect, parseResearchJson, toProspectInput, webUrl,
  type Issue, type ResearchProspect, type TemplateInfo,
} from "@/lib/research/format";
import { parseResearchText } from "@/lib/research/text-parser";
import { extractResearchFile } from "@/server/research-extract";
import { findDuplicates, persistProspect } from "@/server/prospect-store";

export interface FileReadResult {
  kind: "json" | "table" | "text";
  filename: string;
  prospects?: ResearchProspect[];
  rowIssues?: Issue[][];
  fileIssues?: Issue[];
  researchDate?: string | null;
  /** For documents: the extracted text, so it can be corrected and parsed again. */
  text?: string;
  template?: string | null;
  headers?: string[];
  rows?: string[][];
  truncated?: boolean;
}

/** Read an uploaded research file. Documents are parsed with the local templates; spreadsheets return their cells for column mapping. */
export async function readResearchFile(fd: FormData): Promise<ActionResult<FileReadResult>> {
  const user = await requireStaff();
  if (!rateLimit(`research-file:${user.id}`, 30, 60_000).allowed) return { ok: false, error: "Too many uploads. Try again in a minute." };
  const file = fd.get("file");
  if (!(file instanceof File)) return { ok: false, error: "Choose a file to upload." };
  try {
    const x = await extractResearchFile(file);
    const filename = file.name.slice(0, 200);
    if (x.kind === "json") {
      const r = parseResearchJson(x.text);
      return { ok: true, data: { kind: "json", filename, prospects: r.prospects, rowIssues: r.rowIssues, fileIssues: r.fileIssues, researchDate: r.researchDate } };
    }
    if (x.kind === "table") {
      return { ok: true, data: { kind: "table", filename, headers: x.headers, rows: x.rows, truncated: x.truncated } };
    }
    const r = parseResearchText(x.pages);
    return {
      ok: true,
      data: { kind: "text", filename, text: x.pages.join("\n\f\n"), template: r.template, prospects: r.prospects, rowIssues: r.rowIssues, fileIssues: r.fileIssues },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The file could not be read." };
  }
}

async function loadCampaign(tx: Tx, workspaceId: string, campaignId: string) {
  const [c] = await tx<{ id: string; name: string; status: string; scorecard_template_id: string | null; timezone: string }[]>`
    select c.id, c.name, c.status, c.scorecard_template_id, w.timezone
    from campaigns c join workspaces w on w.id = c.workspace_id
    where c.id = ${campaignId} and c.workspace_id = ${workspaceId} and c.archived_at is null and w.status = 'active'`;
  if (!c) return null;
  const isStaff = await tx<{ ok: boolean }[]>`select app.is_workspace_staff(${workspaceId}::uuid) as ok`;
  if (!isStaff[0]?.ok) return null;
  let template: TemplateInfo | null = null;
  if (c.scorecard_template_id) {
    const [t] = await tx<{ id: string; max_score: number; threshold: number }[]>`
      select id, max_score, threshold from scorecard_templates where id = ${c.scorecard_template_id} and workspace_id = ${workspaceId}`;
    if (t) {
      const criteria = await tx<{ id: string; label: string; points: number }[]>`
        select id, label, points from scorecard_criteria where template_id = ${t.id} order by sort`;
      template = { id: t.id, max_score: Number(t.max_score), threshold: Number(t.threshold), criteria: criteria.map((k) => ({ ...k, points: Number(k.points) })) };
    }
  }
  return { ...c, template };
}

export interface RowCheck {
  duplicates: { prospect_id: string; organisation_name: string; campaign_name: string; reasons: string[] }[];
  exclusions: { organisation: string | null; domain_or_email: string | null; reason: string }[];
  alreadyImported: { prospect_id: string } | null;
  sameAsRow: number | null;
}

const fingerprint = (p: ResearchProspect) => createHash("sha256").update(fingerprintSource(p)).digest("hex").slice(0, 40);
const emailsOf = (p: ResearchProspect) => p.contacts.map((c) => c.email).filter((e): e is string => !!e);

async function checkRows(tx: Tx, workspaceId: string, campaignId: string, prospects: ResearchProspect[]): Promise<RowCheck[]> {
  const seen = new Map<string, number>();
  const out: RowCheck[] = [];
  for (const [i, p] of prospects.entries()) {
    const name = p.organisation.name ?? "";
    const website = webUrl(p.organisation.website).url;
    const fp = fingerprint(p);
    const dupRows = name ? await findDuplicates(tx, workspaceId, name, website, emailsOf(p), p.opportunity.project_name, null) : [];
    const exc = name || website
      ? await tx<RowCheck["exclusions"]>`select organisation, domain_or_email, reason from app.matching_exclusions(${workspaceId}::uuid, ${campaignId}::uuid, ${name}, ${website}, ${emailsOf(p)}::text[])`
      : [];
    const [prior] = await tx<{ id: string }[]>`select id from prospects where campaign_id = ${campaignId} and import_fingerprint = ${fp} limit 1`;
    out.push({
      duplicates: dupRows.filter((d) => d.prospect_id !== prior?.id).map((d) => ({ prospect_id: d.prospect_id, organisation_name: d.organisation_name, campaign_name: d.campaign_name, reasons: d.reasons })),
      exclusions: exc,
      alreadyImported: prior ? { prospect_id: prior.id } : null,
      sameAsRow: seen.has(fp) ? seen.get(fp)! : null,
    });
    if (!seen.has(fp)) seen.set(fp, i);
  }
  return out;
}

/** Workspace-level checks for the preview: duplicates, exclusion list, earlier imports, the scorecard. */
export async function checkResearch(input: { workspaceId: string; campaignId: string; prospects: unknown[] }): Promise<ActionResult<{ template: TemplateInfo | null; checks: RowCheck[]; today: string }>> {
  const user = await requireStaff();
  if (!Array.isArray(input.prospects) || input.prospects.length > 500) return { ok: false, error: "Check up to 500 prospects at a time." };
  const prospects = input.prospects.map((p) => normaliseProspect(p).prospect);
  try {
    return await asUser(user.id, async (tx) => {
      const c = await loadCampaign(tx, input.workspaceId, input.campaignId);
      if (!c) return { ok: false, error: "That campaign is not available to you." };
      return { ok: true, data: { template: c.template, checks: await checkRows(tx, input.workspaceId, input.campaignId, prospects), today: ymdInTz(new Date(), c.timezone) } };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export interface ImportRowInput {
  prospect: unknown;
  /** The administrator reviewed a possible duplicate or exclusion match and chose to import anyway. */
  allowFlagged: boolean;
}

export interface ImportResultData {
  runId: string;
  batchId: string;
  batchTitle: string;
  imported: { index: number; id: string; name: string }[];
  skipped: { index: number; name: string; reason: string }[];
  repeated: boolean;
}

/**
 * Import reviewed research as unpublished prospects in a draft batch. Each row passes the same checks
 * as the prospect form. Re-sending the same submission returns the first result; re-importing a record
 * already imported into the campaign skips it.
 */
export async function importResearch(input: {
  workspaceId: string;
  campaignId: string;
  batchId: string | null;
  researchDate: string | null;
  submissionKey: string;
  source: { kind: "json" | "file" | "spreadsheet" | "document"; filename: string | null };
  rows: ImportRowInput[];
}): Promise<ActionResult<ImportResultData>> {
  const user = await requireStaff();
  if (!rateLimit(`research-import:${user.id}`, 20, 60_000).allowed) return { ok: false, error: "Too many imports. Try again in a minute." };
  if (!Array.isArray(input.rows) || input.rows.length === 0) return { ok: false, error: "Select at least one prospect to import." };
  if (input.rows.length > 500) return { ok: false, error: "Import up to 500 prospects at a time." };
  if (!/^[A-Za-z0-9-]{8,80}$/.test(input.submissionKey ?? "")) return { ok: false, error: "Invalid submission. Reload the page and try again." };
  if (!["json", "file", "spreadsheet", "document"].includes(input.source?.kind)) return { ok: false, error: "Invalid import source." };

  try {
    const result = await asUser(user.id, async (tx): Promise<ActionResult<ImportResultData>> => {
      const [previous] = await tx<{ id: string; batch_id: string; issues: { imported: ImportResultData["imported"]; skipped: ImportResultData["skipped"] } }[]>`
        select id, batch_id, issues from import_runs where workspace_id = ${input.workspaceId} and submission_key = ${input.submissionKey}`;
      if (previous) {
        const [b] = await tx<{ title: string }[]>`select title from batches where id = ${previous.batch_id}`;
        return { ok: true, message: "This import was already processed.", data: { runId: previous.id, batchId: previous.batch_id, batchTitle: b?.title ?? "", imported: previous.issues.imported ?? [], skipped: previous.issues.skipped ?? [], repeated: true } };
      }

      const c = await loadCampaign(tx, input.workspaceId, input.campaignId);
      if (!c) return { ok: false, error: "That campaign is not available to you." };
      const today = ymdInTz(new Date(), c.timezone);
      const date = input.researchDate && /^\d{4}-\d{2}-\d{2}$/.test(input.researchDate) ? input.researchDate : today;

      let batchId = input.batchId;
      if (batchId) {
        const [b] = await tx<{ status: string; campaign_id: string }[]>`select status, campaign_id from batches where id = ${batchId} and workspace_id = ${input.workspaceId}`;
        if (!b || b.campaign_id !== input.campaignId) return { ok: false, error: "The selected batch belongs to a different campaign." };
        if (!["draft", "ready"].includes(b.status)) return { ok: false, error: "That batch is already published. Choose today's draft batch instead." };
      } else {
        const [row] = await tx<{ id: string }[]>`select app.todays_draft_batch(${input.campaignId}::uuid, ${date}::date) as id`;
        batchId = row!.id;
      }
      const [batch] = await tx<{ title: string; research_date: string }[]>`select title, research_date::text as research_date from batches where id = ${batchId}`;

      const prospects = input.rows.map((r) => normaliseProspect(r.prospect).prospect);
      const checks = await checkRows(tx, input.workspaceId, input.campaignId, prospects);
      const imported: ImportResultData["imported"] = [];
      const skipped: ImportResultData["skipped"] = [];
      const warnings: { index: number; name: string; messages: string[] }[] = [];

      for (const [i, p] of prospects.entries()) {
        const name = p.organisation.name ?? `Row ${i + 1}`;
        const issues = checkProspect(p, c.template);
        const ck = checks[i]!;
        const skip = (reason: string) => skipped.push({ index: i, name, reason });
        if (hasErrors(issues)) { skip(issues.filter((x) => x.level === "error").map((x) => x.message).join(" ")); continue; }
        if (ck.alreadyImported) { skip("Already imported into this campaign earlier; skipped so it is not duplicated."); continue; }
        if (ck.sameAsRow !== null) { skip(`Same organisation and project as row ${ck.sameAsRow + 1} in this import.`); continue; }
        if (!input.rows[i]!.allowFlagged) {
          if (ck.exclusions.length) { skip(`Matches the exclusion list (${ck.exclusions[0]!.reason.replace(/_/g, " ")}).`); continue; }
          if (ck.duplicates.length) { skip(`Possible duplicate of ${ck.duplicates[0]!.organisation_name} (${ck.duplicates[0]!.campaign_name}).`); continue; }
        }
        const parsed = prospectSchema.safeParse(toProspectInput(p, {
          workspaceId: input.workspaceId, campaignId: input.campaignId, batchId, researcherId: user.id, researchDate: batch!.research_date, template: c.template,
        }));
        if (!parsed.success) { skip(firstZodError(parsed.error)); continue; }
        const d = parsed.data;
        const primary = d.contacts.filter((x) => x.is_primary).length;
        if (d.contacts.length && primary === 0) d.contacts[0]!.is_primary = true;
        try {
          const res = await tx.savepoint((sp) => persistProspect(sp as unknown as Tx, user.id, d, { fingerprint: fingerprint(p) }).then((r) => {
            if (!r.ok) throw Object.assign(new Error(r.error ?? "Not saved."), { soft: true });
            return r;
          }));
          imported.push({ index: i, id: res.data!.id!, name });
          const w = issues.filter((x) => x.level === "warning").map((x) => x.message);
          if (w.length) warnings.push({ index: i, name, messages: w });
        } catch (e) {
          skip((e as { soft?: boolean }).soft ? (e as Error).message : dbErrorMessage(e));
        }
      }

      const [run] = await tx<{ id: string }[]>`
        insert into import_runs (workspace_id, campaign_id, batch_id, source_kind, filename, submission_key, total_rows, imported_rows, skipped_rows, issues, created_by)
        values (${input.workspaceId}, ${input.campaignId}, ${batchId}, ${input.source.kind}, ${input.source.filename?.slice(0, 200) ?? null},
                ${input.submissionKey}, ${prospects.length}, ${imported.length}, ${skipped.length},
                ${tx.json({ imported, skipped, warnings } as never)}, ${user.id})
        returning id`;
      await tx`select app.log_event(${input.workspaceId}::uuid, 'research.imported', 'batch', ${batchId}::uuid,
        ${`Research imported${input.source.filename ? ` from ${input.source.filename.slice(0, 120)}` : ""}: ${imported.length} added, ${skipped.length} skipped.`}, null, null, false)`;
      return {
        ok: true,
        message: `${imported.length} prospect${imported.length === 1 ? "" : "s"} imported into ${batch!.title}${skipped.length ? `; ${skipped.length} skipped` : ""}.`,
        data: { runId: run!.id, batchId: batchId!, batchTitle: batch!.title, imported, skipped, repeated: false },
      };
    });
    return result;
  } catch (e) {
    // A simultaneous duplicate submission loses the unique-key race; answer with the first result.
    if (/import_runs_workspace_id_submission_key_key/.test(String(e))) return importResearch(input);
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}
