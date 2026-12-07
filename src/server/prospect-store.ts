import "server-only";
import type { z } from "zod";
import type { Tx } from "@/lib/db";
import type { prospectSchema } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";
import type { DuplicateMatch, SaveProspectResult } from "./actions/prospects";

/**
 * Writes a validated prospect inside the caller's transaction (running as the signed-in user, so
 * row-level security applies). Shared by the prospect form, Quick Add and the research importer so
 * every path applies the same checks, scoring rules, version handling and audit logging.
 */
const PROSPECT_COLUMNS = [
  "organisation_name", "website", "industry", "category", "country", "region", "city", "address", "description",
  "parent_company", "project_name", "opportunity_summary", "project_identified", "relevance", "why_now",
  "relevant_service", "business_requirement", "project_stage", "timeframe", "commercial_opportunity", "risks",
  "competitor_relationship", "needs_verification", "primary_reason", "positioning", "personalisation_angle",
  "value_proposition", "opening_approach", "client_service", "suggested_next_action", "objections",
] as const;

export async function findDuplicates(tx: Tx, ws: string, name: string, website: string | null, emails: string[], project: string | null, exclude: string | null) {
  return tx<DuplicateMatch[]>`
    select * from app.find_duplicates(${ws}::uuid, ${name}, ${website}, ${emails}::text[], ${project}, ${exclude}::uuid)`;
}

function scoreFromInput(
  data: z.output<typeof prospectSchema>["score"],
  template: { id: string; version: number; max_score: number; threshold: number } | null,
  criteriaPoints: Map<string, number>,
) {
  if (data.noScore) return null;
  // An overall score given on its own scale (e.g. 7/10 from a document) is kept as given: it is not
  // squeezed onto a scorecard with a different maximum, and the scorecard's threshold does not apply.
  if (template && !data.breakdownEstablished && data.max != null && Number(data.max) !== Number(template.max_score)) template = null;
  const criteria = data.criteria.map((c) => ({
    ...c,
    // Points come from the template, never from the browser, when the criterion is known.
    points: c.criterion_id && criteriaPoints.has(c.criterion_id) ? criteriaPoints.get(c.criterion_id)! : c.points,
  }));
  const maxPositive = criteria.filter((c) => c.points > 0).reduce((s, c) => s + c.points, 0);
  const minPossible = criteria.filter((c) => c.points < 0).reduce((s, c) => s + c.points, 0);
  const max = template ? Number(template.max_score) : maxPositive || data.max || null;
  let total: number | null;
  if (data.breakdownEstablished) {
    total = criteria.filter((c) => c.status === "awarded").reduce((s, c) => s + c.points, 0);
  } else {
    total = data.overall ?? null;
    if (total === null) return { error: "Enter the overall score, or mark the prospect as not yet scored." } as const;
  }
  if (max !== null && total !== null && (total > max || total < Math.min(0, minPossible))) {
    return { error: `The score must be between ${Math.min(0, minPossible)} and ${max}.` } as const;
  }
  return {
    total,
    max,
    threshold: template ? Number(template.threshold) : null,
    criteria: data.breakdownEstablished ? criteria : [],
    breakdownEstablished: data.breakdownEstablished,
    note: data.note,
    templateId: template?.id ?? null,
    templateVersion: template?.version ?? null,
  };
}

export async function persistProspect(
  tx: Tx,
  userId: string,
  d: z.output<typeof prospectSchema>,
  opts: { fingerprint?: string | null } = {},
): Promise<ActionResult<SaveProspectResult>> {
  // Campaign + scorecard must belong to the workspace (RLS also enforces staff access).
  const [campaign] = await tx<{ id: string; scorecard_template_id: string | null; workspace_id: string }[]>`
    select id, scorecard_template_id, workspace_id from campaigns where id = ${d.campaignId} and workspace_id = ${d.workspaceId}`;
  if (!campaign) return { ok: false, error: "That campaign is not available in this workspace." };

  if (d.batchId) {
    const [b] = await tx<{ status: string; campaign_id: string }[]>`select status, campaign_id from batches where id = ${d.batchId}`;
    if (!b || b.campaign_id !== d.campaignId) return { ok: false, error: "The selected batch belongs to a different campaign." };
  }

  let existing: { id: string; lock_version: number; current_version_id: string | null; research_status: string; batch_id: string | null; score_total: number | null; score_max: number | null } | undefined;
  if (d.id) {
    [existing] = await tx<NonNullable<typeof existing>[]>`
      select id, lock_version, current_version_id, research_status, batch_id, score_total, score_max
      from prospects where id = ${d.id} and workspace_id = ${d.workspaceId} for update`;
    if (!existing) return { ok: false, error: "This prospect no longer exists or you cannot edit it." };
    if (d.lockVersion !== undefined && existing.lock_version !== d.lockVersion) {
      const [who] = await tx<{ name: string | null; updated_at: string }[]>`
        select pr.full_name as name, p.updated_at from prospects p left join profiles pr on pr.id = p.updated_by where p.id = ${d.id}`;
      return {
        ok: false,
        error: `${who?.name ?? "Another team member"} saved changes to this prospect after you opened it. Your edits have not been saved and are kept in this form. Open the latest version in a new tab, then re-apply your changes.`,
        data: { conflict: { updatedBy: who?.name ?? null, updatedAt: String(who?.updated_at) } },
      };
    }
    if (existing.batch_id && existing.batch_id !== d.batchId && existing.current_version_id) {
      return { ok: false, error: "A published prospect cannot be moved to a different batch." };
    }
  } else if (!d.acknowledgeDuplicates) {
    const emails = d.contacts.map((c) => c.email).filter((e): e is string => !!e);
    const dups = await findDuplicates(tx, d.workspaceId, d.org.organisation_name, d.org.website, emails, d.org.project_name, null);
    if (dups.length > 0) {
      return { ok: false, error: "Possible duplicates found. Review them before creating this record.", data: { duplicates: dups } };
    }
  }

  // Scorecard
  type Tpl = { id: string; version: number; max_score: number; threshold: number };
  let template: Tpl | null = null;
  const criteriaPoints = new Map<string, number>();
  const templateId = d.score.templateId ?? campaign.scorecard_template_id;
  if (templateId) {
    const rows = await tx<Tpl[]>`
      select id, version, max_score, threshold from scorecard_templates where id = ${templateId} and workspace_id = ${d.workspaceId}`;
    template = rows[0] ?? null;
    if (template) {
      const crit = await tx<{ id: string; points: number }[]>`select id, points from scorecard_criteria where template_id = ${template.id}`;
      crit.forEach((c) => criteriaPoints.set(c.id, Number(c.points)));
    }
  }
  // Editing an overall score that was imported as "7/9" keeps its maximum when the form does not send one.
  const scoreInput = d.score.max == null && existing?.score_max != null ? { ...d.score, max: Number(existing.score_max) } : d.score;
  const score = scoreFromInput(scoreInput, template, criteriaPoints);
  if (score && "error" in score) return { ok: false, error: score.error };

  const values: Record<string, unknown> = {};
  for (const col of PROSPECT_COLUMNS) {
    values[col] = (d.org as Record<string, unknown>)[col] ?? (d.research as Record<string, unknown>)[col] ?? (d.rationale as Record<string, unknown>)[col] ?? null;
  }
  const published = !!existing?.current_version_id;
  const researchStatus = published
    ? existing!.research_status
    : d.saveMode === "draft"
      ? "draft"
      : d.researchStatus && d.researchStatus !== "draft"
        ? d.researchStatus
        : "ready_for_review";

  let id = d.id;
  if (existing) {
    await tx`
      update prospects set ${tx(values as Record<string, string | null>)},
        campaign_id = ${d.campaignId}, batch_id = ${d.batchId}, findings = ${tx.json(d.findings)},
        priority = ${d.priority}, confidence = ${d.confidence}, research_status = ${researchStatus},
        score_total = ${score?.total ?? null}, score_max = ${score?.max ?? null}, score_threshold = ${score?.threshold ?? null},
        lock_version = lock_version + 1, updated_by = ${userId}, last_activity_at = now()
      where id = ${existing.id}`;
  } else {
    const [row] = await tx<{ id: string }[]>`
      insert into prospects ${tx({ ...values, workspace_id: d.workspaceId, campaign_id: d.campaignId, batch_id: d.batchId,
        priority: d.priority, confidence: d.confidence, research_status: researchStatus,
        score_total: score?.total ?? null, score_max: score?.max ?? null, score_threshold: score?.threshold ?? null,
        created_by: userId, updated_by: userId, import_fingerprint: opts.fingerprint ?? null } as Record<string, string | number | null>)}
      returning id`;
    id = row!.id;
    await tx`update prospects set findings = ${tx.json(d.findings)} where id = ${id}`;
  }

  // Contacts: replace the set, keeping ids for rows that still exist.
  const keepContacts = d.contacts.map((c) => c.id).filter(Boolean) as string[];
  await tx`delete from prospect_contacts where prospect_id = ${id!} and not (id = any(${keepContacts}::uuid[]))`;
  for (const [i, c] of d.contacts.entries()) {
    const row = {
      full_name: c.full_name, job_title: c.job_title, department: c.department, email: c.email,
      verification_status: c.verification_status, profile_url: c.profile_url, phone: c.phone, source: c.source,
      relevance: c.relevance, is_primary: c.is_primary, last_verified_on: c.last_verified_on, sort: i,
    };
    if (c.id && keepContacts.includes(c.id)) {
      await tx`update prospect_contacts set ${tx(row as Record<string, string | number | boolean | null>)} where id = ${c.id} and prospect_id = ${id!}`;
    } else {
      await tx`insert into prospect_contacts ${tx({ ...row, prospect_id: id!, workspace_id: d.workspaceId } as Record<string, string | number | boolean | null>)}`;
    }
  }

  const keepEvidence = d.evidence.map((e) => e.id).filter(Boolean) as string[];
  await tx`delete from prospect_evidence where prospect_id = ${id!} and not (id = any(${keepEvidence}::uuid[]))`;
  for (const [i, e] of d.evidence.entries()) {
    const row = {
      title: e.title, publication: e.publication, url: e.url, published_on: e.published_on, accessed_on: e.accessed_on,
      finding: e.finding, reliability: e.reliability, note: e.note, sort: i,
    };
    if (e.id && keepEvidence.includes(e.id)) {
      await tx`update prospect_evidence set ${tx(row as Record<string, string | number | null>)} where id = ${e.id} and prospect_id = ${id!}`;
    } else {
      await tx`insert into prospect_evidence ${tx({ ...row, prospect_id: id!, workspace_id: d.workspaceId } as Record<string, string | number | null>)}`;
    }
  }

  await tx`
    insert into prospect_internal (prospect_id, workspace_id, assigned_researcher_id, research_completed_on, qa_status,
                                   internal_priority, internal_notes, info_required)
    values (${id!}, ${d.workspaceId}, ${d.internal.assigned_researcher_id}, ${d.internal.research_completed_on},
            ${d.internal.qa_status}, ${d.internal.internal_priority ?? null}, ${d.internal.internal_notes}, ${d.internal.info_required})
    on conflict (prospect_id) do update set assigned_researcher_id = excluded.assigned_researcher_id,
      research_completed_on = excluded.research_completed_on, qa_status = excluded.qa_status,
      internal_priority = excluded.internal_priority, internal_notes = excluded.internal_notes,
      info_required = excluded.info_required, updated_at = now()`;

  // Score assessment history: a new row only when the assessment actually changed.
  const [current] = await tx<{ id: string; total: number | null; criteria: unknown; breakdown_established: boolean; note: string | null; template_id: string | null }[]>`
    select id, total, criteria, breakdown_established, note, template_id from score_assessments
    where prospect_id = ${id!} and is_current limit 1`;
  const nextSig = score ? JSON.stringify([score.total, score.criteria.map((c) => [c.criterion_id, c.label, c.status, c.justification]), score.breakdownEstablished, score.note, score.templateId]) : null;
  const curSig = current
    ? JSON.stringify([current.total === null ? null : Number(current.total), (current.criteria as { criterion_id: string; label: string; status: string; justification: string | null }[]).map((c) => [c.criterion_id, c.label, c.status, c.justification]), current.breakdown_established, current.note, current.template_id])
    : null;
  if (nextSig !== curSig) {
    await tx`update score_assessments set is_current = false where prospect_id = ${id!} and is_current`;
    if (score) {
      await tx`
        insert into score_assessments (prospect_id, workspace_id, template_id, template_version, total, max_score, threshold,
                                       criteria, breakdown_established, note, created_by)
        values (${id!}, ${d.workspaceId}, ${score.templateId}, ${score.templateVersion}, ${score.total}, ${score.max},
                ${score.threshold}, ${tx.json(score.criteria)}, ${score.breakdownEstablished}, ${score.note}, ${userId})`;
    }
    if (existing) {
      await tx`select app.log_event(${d.workspaceId}::uuid, 'prospect.score_changed', 'prospect', ${id!}::uuid,
        ${`Score for ${d.org.organisation_name} changed from ${current?.total ?? "unscored"} to ${score?.total ?? "unscored"}.`},
        ${tx.json({ total: current?.total ?? null })}, ${tx.json({ total: score?.total ?? null })}, false)`;
    }
  }

  if (published) await tx`select app.refresh_change_flags(${id!}::uuid)`;

  await tx`select app.log_event(${d.workspaceId}::uuid, ${existing ? "prospect.updated" : "prospect.created"}, 'prospect', ${id!}::uuid,
    ${existing ? `Research updated for ${d.org.organisation_name}.` : `Prospect created: ${d.org.organisation_name}.`}, null, null, false)`;

  const [after] = await tx<{ lock_version: number }[]>`select lock_version from prospects where id = ${id!}`;
  return { ok: true, message: existing ? "Changes saved." : "Prospect created.", data: { id: id!, lockVersion: after!.lock_version } };
}
