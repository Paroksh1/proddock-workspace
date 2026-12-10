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
  checkProspect, fingerprintSource, hasErrors, normaliseProspect, parseResearchJson, qcFlags, toProspectInput, webUrl,
  type ExcludedCandidate, type Issue, type QcReport, type ResearchProspect, type ResearchRun, type TemplateInfo,
} from "@/lib/research/format";
import { deriveFooterType, domainOf, effectivePolicy, type QualificationPolicy } from "@/lib/research/policy";
import { PERMANENT_REJECTIONS, reconcileVerification, type Readiness } from "@/lib/research/verification";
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
  schemaVersion?: "1" | "2.0";
  run?: ResearchRun | null;
  qc?: QcReport | null;
  candidates?: ExcludedCandidate[];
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
      return { ok: true, data: { kind: "json", filename, prospects: r.prospects, rowIssues: r.rowIssues, fileIssues: r.fileIssues, researchDate: r.researchDate, schemaVersion: r.schemaVersion, run: r.run, qc: r.qc, candidates: r.candidates } };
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
  const [c] = await tx<{ id: string; name: string; status: string; scorecard_template_id: string | null; timezone: string; settings: Record<string, unknown> }[]>`
    select c.id, c.name, c.status, c.scorecard_template_id, w.timezone, c.settings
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
  const minScore = Number(c.settings?.min_qualification_score);
  return { ...c, template, policy: effectivePolicy(c.settings), minScore: Number.isFinite(minScore) && c.settings?.min_qualification_score != null ? minScore : null };
}

/** Illustrative (development) research can be imported only where explicitly enabled, never in production. */
const illustrativeAllowed = () => process.env.ALLOW_ILLUSTRATIVE_DATA === "1";

export interface RowCheck {
  duplicates: { prospect_id: string; organisation_name: string; campaign_name: string; reasons: string[] }[];
  exclusions: { organisation: string | null; domain_or_email: string | null; reason: string; is_suppression: boolean; level: string }[];
  /** A suppression always blocks the row; it cannot be overridden from the import. */
  suppressed: boolean;
  /** Earlier private rejections of the same organisation (rejected-candidate log). */
  history: { organisation_name: string; category: string; explanation: string | null; research_date: string | null; permanent: boolean; revisit_on: string | null }[];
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
      ? await tx<RowCheck["exclusions"]>`select organisation, domain_or_email, reason, is_suppression, level from app.matching_exclusions(${workspaceId}::uuid, ${campaignId}::uuid, ${name}, ${website}, ${emailsOf(p)}::text[])`
      : [];
    const hist = name || website
      ? await tx<{ organisation_name: string; category: string; explanation: string | null; research_date: string | null; revisit_on: string | null }[]>`
          select organisation_name, category, explanation, research_date::text, revisit_on::text from app.matching_candidates(${workspaceId}::uuid, ${name}, ${website})`
      : [];
    const [prior] = await tx<{ id: string }[]>`select id from prospects where campaign_id = ${campaignId} and import_fingerprint = ${fp} limit 1`;
    out.push({
      duplicates: dupRows.filter((d) => d.prospect_id !== prior?.id).map((d) => ({ prospect_id: d.prospect_id, organisation_name: d.organisation_name, campaign_name: d.campaign_name, reasons: d.reasons })),
      exclusions: exc,
      suppressed: exc.some((e) => e.is_suppression),
      history: hist.map((h) => ({ ...h, permanent: (PERMANENT_REJECTIONS as string[]).includes(h.category) })),
      alreadyImported: prior ? { prospect_id: prior.id } : null,
      sameAsRow: seen.has(fp) ? seen.get(fp)! : null,
    });
    if (!seen.has(fp)) seen.set(fp, i);
  }
  return out;
}

/** Workspace-level checks for the preview: duplicates, exclusion list, earlier imports, the scorecard. */
export async function checkResearch(input: { workspaceId: string; campaignId: string; prospects: unknown[] }): Promise<ActionResult<{ template: TemplateInfo | null; checks: RowCheck[]; today: string; policy: QualificationPolicy | null; minScore: number | null }>> {
  const user = await requireStaff();
  if (!Array.isArray(input.prospects) || input.prospects.length > 500) return { ok: false, error: "Check up to 500 prospects at a time." };
  const prospects = input.prospects.map((p) => normaliseProspect(p).prospect);
  try {
    return await asUser(user.id, async (tx) => {
      const c = await loadCampaign(tx, input.workspaceId, input.campaignId);
      if (!c) return { ok: false, error: "That campaign is not available to you." };
      return { ok: true, data: { template: c.template, checks: await checkRows(tx, input.workspaceId, input.campaignId, prospects), today: ymdInTz(new Date(), c.timezone), policy: c.policy, minScore: c.minScore } };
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
  /** Imported, but kept out of the client batch because they do not pass the acceptance check. */
  heldBack: { index: number; id: string; name: string; reason: string }[];
  candidatesRecorded: number;
  qcFlags: string[];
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
  /** Schema 2.0 extras */
  schemaVersion?: "1" | "2.0";
  run?: ResearchRun | null;
  qc?: QcReport | null;
  candidates?: unknown[];
}): Promise<ActionResult<ImportResultData>> {
  const user = await requireStaff();
  if (!rateLimit(`research-import:${user.id}`, 20, 60_000).allowed) return { ok: false, error: "Too many imports. Try again in a minute." };
  const candidateList = Array.isArray(input.candidates) ? input.candidates.slice(0, 1000) : [];
  if (!Array.isArray(input.rows) || (input.rows.length === 0 && candidateList.length === 0)) return { ok: false, error: "Select at least one prospect to import." };
  const illustrative = input.run?.illustrative === true;
  if (illustrative && !illustrativeAllowed()) return { ok: false, error: "This file is marked as illustrative (development data). Illustrative research cannot be imported here." };
  if (input.rows.length > 500) return { ok: false, error: "Import up to 500 prospects at a time." };
  if (!/^[A-Za-z0-9-]{8,80}$/.test(input.submissionKey ?? "")) return { ok: false, error: "Invalid submission. Reload the page and try again." };
  if (!["json", "file", "spreadsheet", "document"].includes(input.source?.kind)) return { ok: false, error: "Invalid import source." };

  try {
    const result = await asUser(user.id, async (tx): Promise<ActionResult<ImportResultData>> => {
      const [previous] = await tx<{ id: string; batch_id: string; issues: { imported: ImportResultData["imported"]; skipped: ImportResultData["skipped"] } }[]>`
        select id, batch_id, issues from import_runs where workspace_id = ${input.workspaceId} and submission_key = ${input.submissionKey}`;
      if (previous) {
        const [b] = await tx<{ title: string }[]>`select title from batches where id = ${previous.batch_id}`;
        const prev = previous.issues as unknown as { imported?: ImportResultData["imported"]; skipped?: ImportResultData["skipped"]; heldBack?: ImportResultData["heldBack"] };
        return { ok: true, message: "This import was already processed.", data: { runId: previous.id, batchId: previous.batch_id, batchTitle: b?.title ?? "", imported: prev.imported ?? [], skipped: prev.skipped ?? [], heldBack: prev.heldBack ?? [], candidatesRecorded: 0, qcFlags: [], repeated: true } };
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
      const heldBack: ImportResultData["heldBack"] = [];
      const counts = { verifications: 0, assessments: 0, deliverable: 0, eligible: 0 };
      const warnings: { index: number; name: string; messages: string[] }[] = [];

      for (const [i, p] of prospects.entries()) {
        const name = p.organisation.name ?? `Row ${i + 1}`;
        const issues = checkProspect(p, c.template);
        const ck = checks[i]!;
        const skip = (reason: string) => skipped.push({ index: i, name, reason });
        if (hasErrors(issues)) { skip(issues.filter((x) => x.level === "error").map((x) => x.message).join(" ")); continue; }
        if (ck.alreadyImported) { skip("Already imported into this campaign earlier; skipped so it is not duplicated."); continue; }
        if (ck.sameAsRow !== null) { skip(`Same organisation and project as row ${ck.sameAsRow + 1} in this import.`); continue; }
        // Suppressions and permanent rejections are hard restrictions: no import can reintroduce them.
        if (ck.suppressed) { skip(`Suppressed (${ck.exclusions.find((e) => e.is_suppression)!.reason.replace(/_/g, " ")}). A suppression cannot be overridden by an import.`); continue; }
        const permanent = ck.history.find((h) => h.category === "suppressed_contact");
        if (permanent) { skip("Recorded earlier as a suppressed contact in the research history."); continue; }
        if (!input.rows[i]!.allowFlagged) {
          const perm = ck.history.find((h) => h.permanent);
          if (perm) { skip(`Rejected earlier as ${perm.category.replace(/_/g, " ")}${perm.research_date ? ` (${perm.research_date})` : ""}.`); continue; }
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
          const res = await tx.savepoint(async (sp) => {
            const r = await persistProspect(sp as unknown as Tx, user.id, d, { fingerprint: fingerprint(p) });
            if (!r.ok) throw Object.assign(new Error(r.error ?? "Not saved."), { soft: true });
            const n = await persistQualification(sp as unknown as Tx, user.id, input.workspaceId, r.data!.id!, p, { illustrative });
            counts.verifications += n.verifications;
            counts.assessments += n.assessments;
            return r;
          });
          const pid = res.data!.id!;
          imported.push({ index: i, id: pid, name });
          const [rd] = await tx<{ r: Readiness }[]>`select app.prospect_readiness(${pid}::uuid) as r`;
          if (rd?.r) {
            const [x] = await tx<{ deliverable: boolean; eligible: boolean }[]>`
              select exists (select 1 from email_verifications v where v.id = ${rd.r.verification_id} and v.status = 'valid') as deliverable,
                     exists (select 1 from eligibility_assessments a where a.id = ${rd.r.eligibility_id} and a.status = 'eligible') as eligible`;
            if (x?.deliverable) counts.deliverable++;
            if (x?.eligible) counts.eligible++;
            // Under an adopted policy, records that fail the acceptance check stay private, outside the client batch.
            if (rd.r.enforced && !rd.r.publish_ok) {
              await tx`update prospects set batch_id = null where id = ${pid}`;
              heldBack.push({ index: i, id: pid, name, reason: rd.r.reason ?? "Does not pass the acceptance check." });
            }
          }
          const w = issues.filter((x) => x.level === "warning").map((x) => x.message);
          if (w.length) warnings.push({ index: i, name, messages: w });
        } catch (e) {
          skip((e as { soft?: boolean }).soft ? (e as Error).message : dbErrorMessage(e));
        }
      }

      const externalRunId = input.run?.external_run_id?.slice(0, 200) ?? null;
      const flags = qcFlags(input.qc ?? null, prospects.length, candidateList.length);
      if (externalRunId) {
        const [earlier] = await tx<{ created_at: string }[]>`
          select created_at::text from import_runs where campaign_id = ${input.campaignId} and external_run_id = ${externalRunId} order by created_at limit 1`;
        if (earlier) flags.push(`Research run ${externalRunId} was imported before (${earlier.created_at.slice(0, 10)}). Records already imported were skipped.`);
      }
      const [run] = await tx<{ id: string }[]>`
        insert into import_runs (workspace_id, campaign_id, batch_id, source_kind, filename, submission_key, total_rows, imported_rows, skipped_rows, issues, created_by,
                                 schema_version, external_run_id, research_run, qc_reported, qc_flags)
        values (${input.workspaceId}, ${input.campaignId}, ${batchId}, ${input.source.kind}, ${input.source.filename?.slice(0, 200) ?? null},
                ${input.submissionKey}, ${prospects.length}, ${imported.length}, ${skipped.length},
                ${tx.json({ imported, skipped, warnings, heldBack } as never)}, ${user.id},
                ${input.schemaVersion ?? "1"}, ${externalRunId}, ${input.run ? tx.json(input.run as never) : null},
                ${input.qc ? tx.json(input.qc as never) : null}, ${tx.json(flags as never)})
        returning id`;
      // Private research history: candidates evaluated but not supplied. Never shown to clients.
      let candidatesRecorded = 0;
      for (const raw of candidateList) {
        const c = raw as ExcludedCandidate;
        const org = typeof c?.organisation === "string" ? c.organisation.trim().slice(0, 300) : "";
        if (!org) continue;
        const cat = typeof c.category === "string" ? c.category : "other";
        const key = createHash("sha256").update([org.toLowerCase(), c.website ?? "", c.project_name ?? "", cat, c.research_date ?? date].join("|")).digest("hex").slice(0, 40);
        const ins = await tx`
          insert into research_candidates (workspace_id, campaign_id, import_run_id, research_date, organisation_name, website, project_name, category,
            explanation, score, score_max, verification_outcome, eligibility_outcome, source_ref, future_research_appropriate, revisit_on, dedupe_key, created_by)
          values (${input.workspaceId}, ${input.campaignId}, ${run!.id}, ${c.research_date ?? date}, ${org}, ${webUrl(c.website ?? null).url},
            ${c.project_name ?? null}, ${cat}, ${c.explanation ?? null}, ${typeof c.score === "number" ? c.score : null}, ${typeof c.score_max === "number" ? c.score_max : null},
            ${c.verification_outcome ?? null}, ${c.eligibility_outcome ?? null}, ${c.source ?? null},
            ${cat === "suppressed_contact" || cat === "existing_client" || cat === "restricted_competitor" ? false : (c.future_research_appropriate ?? null)},
            ${c.revisit_on ?? null}, ${key}, ${user.id})
          on conflict (campaign_id, dedupe_key) do nothing`;
        candidatesRecorded += ins.count;
      }
      const calculated = {
        accepted_supplied: prospects.length, imported: imported.length, skipped: skipped.length, held_back: heldBack.length,
        in_client_batch: imported.length - heldBack.length, with_documented_deliverable_contact: counts.deliverable,
        with_documented_eligibility: counts.eligible, verification_records: counts.verifications, eligibility_records: counts.assessments,
        excluded_candidates_supplied: candidateList.length, excluded_candidates_recorded: candidatesRecorded,
      };
      await tx`update import_runs set qc_calculated = ${tx.json(calculated as never)}, candidates_recorded = ${candidatesRecorded} where id = ${run!.id}`;
      await tx`select app.log_event(${input.workspaceId}::uuid, 'research.imported', 'batch', ${batchId}::uuid,
        ${`Research imported${input.source.filename ? ` from ${input.source.filename.slice(0, 120)}` : ""}: ${imported.length} added, ${skipped.length} skipped${heldBack.length ? `, ${heldBack.length} kept out of the batch for correction` : ""}${candidatesRecorded ? `, ${candidatesRecorded} rejected candidates logged` : ""}.`}, null, null, false)`;
      const inBatch = imported.length - heldBack.length;
      return {
        ok: true,
        message: `${inBatch} prospect${inBatch === 1 ? "" : "s"} imported into ${batch!.title}${heldBack.length ? `; ${heldBack.length} kept privately for correction` : ""}${skipped.length ? `; ${skipped.length} skipped` : ""}.`,
        data: { runId: run!.id, batchId: batchId!, batchTitle: batch!.title, imported, skipped, heldBack, candidatesRecorded, qcFlags: flags, repeated: false },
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

/**
 * Store the schema 2.0 detail of one imported record: contact provenance, external verification records,
 * eligibility assessments, evidence links and the recorded target-profile assessment. Records are
 * idempotent (a repeated import adds nothing) and are never upgraded: an unrecognised provider result is
 * stored as unknown, not valid.
 */
async function persistQualification(tx: Tx, userId: string, ws: string, prospectId: string, p: ResearchProspect, opts: { illustrative: boolean }) {
  const n = { verifications: 0, assessments: 0 };
  await tx`update prospects set target_profile_match = ${p.qualification.matches_target_profile === null ? null : p.qualification.matches_target_profile ? "matches" : "does_not_match"},
             qualification_reasoning = ${p.qualification.reasoning}, is_sample = is_sample or ${opts.illustrative} where id = ${prospectId}`;
  if (p.screening) await tx`update prospect_internal set external_screening = ${p.screening} where prospect_id = ${prospectId}`;
  const rows = await tx<{ id: string; sort: number }[]>`select id, sort from prospect_contacts where prospect_id = ${prospectId} order by sort, created_at`;
  for (const [i, c] of p.contacts.entries()) {
    const row = rows[i];
    if (!row) continue;
    const d = c.email_discovery;
    await tx`update prospect_contacts set role_status = ${c.role_status}, role_source = ${c.role_source}, role_checked_on = ${c.role_checked_on},
               email_type = ${c.email_type}, email_discovery_method = ${d?.method ?? null}, email_source_url = ${webUrl(d?.source_url ?? null).url},
               email_source_type = ${d?.source_type ?? null}, email_discovered_on = ${d?.discovered_on ?? null}, email_publication = ${d?.publication ?? null},
               email_source_excerpt = ${d?.excerpt ?? null}, email_source_notes = ${d?.notes ?? null},
               -- Type A follows the recorded source; historical types B and C are recorded by staff with the client's approval and kept.
               privacy_footer_type = case when privacy_footer_type in ('B', 'C') then privacy_footer_type
                 else ${deriveFooterType(d ? { ...d, source_url: webUrl(d.source_url ?? null).url } : null, domainOf(p.organisation.website))} end
             where id = ${row.id}`;
    if (!c.email) continue;
    for (const v of c.verifications) {
      if (!v.status_raw && !v.provider_result) continue;
      if (v.status_raw && !v.status) continue;
      const status = reconcileVerification(v.status, v.provider_result).status;
      const key = createHash("sha256").update(["v", prospectId, c.email.toLowerCase(), v.provider ?? "", v.provider_result ?? "", v.verified_at ?? "", status, v.provider_reference ?? ""].join("|")).digest("hex").slice(0, 48);
      const r = await tx`
        insert into email_verifications (workspace_id, prospect_id, contact_id, email, provider, provider_result, provider_details, status, verified_at,
          provider_reference, domain_status, mailbox_status, catch_all, risk_indicators, evidence, evidence_url, origin, is_illustrative, dedupe_key, recorded_by)
        values (${ws}, ${prospectId}, ${row.id}, ${c.email}, ${v.provider}, ${v.provider_result}, ${v.provider_details ? tx.json(v.provider_details as never) : null},
          ${status}, ${v.verified_at}, ${v.provider_reference}, ${v.domain_status}, ${v.mailbox_status}, ${v.catch_all}, ${v.risk_indicators}::text[],
          ${v.evidence}, ${webUrl(v.evidence_url).url}, 'import', ${opts.illustrative}, ${key}, ${userId})
        on conflict (workspace_id, dedupe_key) do nothing`;
      n.verifications += r.count;
    }
    const e = c.eligibility;
    if (e && e.status) {
      const key = createHash("sha256").update(["e", prospectId, c.email.toLowerCase(), e.status, e.basis ?? "", e.assessed_on ?? "", e.explanation ?? ""].join("|")).digest("hex").slice(0, 48);
      const r = await tx`
        insert into eligibility_assessments (workspace_id, prospect_id, contact_id, email, recipient_jurisdiction, sender_jurisdiction, framework, status,
          basis, explanation, source_urls, evidence, assessed_on, assessed_by, origin, conditions, review_by, unresolved_concerns, human_review_required,
          visibility, is_illustrative, dedupe_key, recorded_by)
        values (${ws}, ${prospectId}, ${row.id}, ${c.email}, ${e.recipient_jurisdiction}, ${e.sender_jurisdiction}, ${e.framework}, ${e.status},
          ${e.basis}, ${e.explanation}, ${e.source_urls.map((u) => webUrl(u).url).filter((u): u is string => !!u)}::text[], ${e.evidence}, ${e.assessed_on},
          ${e.assessed_by ?? "External research run"}, 'import', ${e.conditions}, ${e.review_by}, ${e.unresolved_concerns}, ${e.human_review_required},
          ${e.client_visible ? "client" : "internal"}, ${opts.illustrative}, ${key}, ${userId})
        on conflict (workspace_id, dedupe_key) do nothing`;
      n.assessments += r.count;
    }
  }
  // Evidence provenance and visibility (internal sources never reach the client).
  const ev = await tx<{ id: string }[]>`select id from prospect_evidence where prospect_id = ${prospectId} order by sort, created_at`;
  for (const [i, s] of p.sources.entries()) {
    const row = ev[i];
    if (!row) continue;
    const ci = s.related_kind !== "prospect" && s.related_kind !== "criterion" && s.related_ref ? Number(s.related_ref) - 1 : -1;
    const contactId = ci >= 0 && rows[ci] ? rows[ci]!.id : null;
    await tx`update prospect_evidence set visibility = ${s.visibility}, related_kind = ${contactId || s.related_kind === "criterion" ? s.related_kind : "prospect"},
               related_ref = ${s.related_ref}, contact_id = ${contactId} where id = ${row.id}`;
  }
  return n;
}
