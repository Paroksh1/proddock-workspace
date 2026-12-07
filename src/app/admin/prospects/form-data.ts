import "server-only";
import type { Tx } from "@/lib/db";
import type { FormOptions, FormValues } from "./form-model";

export async function loadFormOptions(tx: Tx, workspaceId: string | null): Promise<FormOptions> {
  const campaigns = await tx<FormOptions["campaigns"]>`
    select c.id, c.name, c.workspace_id, w.name as workspace_name, w.is_sample,
      case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'name', t.name, 'version', t.version, 'max_score', t.max_score, 'threshold', t.threshold,
        'criteria', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'description', k.description, 'points', k.points) order by k.sort)
                              from scorecard_criteria k where k.template_id = t.id), '[]'::jsonb)) end as template
    from campaigns c join workspaces w on w.id = c.workspace_id
    left join scorecard_templates t on t.id = c.scorecard_template_id
    where c.archived_at is null and c.status in ('draft', 'active', 'paused') and w.status = 'active'
      and (${workspaceId}::uuid is null or c.workspace_id = ${workspaceId})
    order by w.name, c.name`;
  const batches = await tx<FormOptions["batches"]>`
    select id, title, campaign_id, status from batches where status in ('draft', 'ready')
      and (${workspaceId}::uuid is null or workspace_id = ${workspaceId})
    order by research_date desc, sequence desc limit 200`;
  const staff = await tx<FormOptions["staff"]>`
    select id, full_name from profiles where is_active and global_role in ('super_admin', 'operations') order by full_name`;
  return { campaigns, batches, staff };
}

const S = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Load a prospect into form values. With `asCopy`, ids and research-specific state are cleared. */
export async function loadProspectValues(tx: Tx, id: string, asCopy = false): Promise<(FormValues & { updatedAt: string; published: boolean; batchLocked: boolean }) | null> {
  const [p] = await tx<Record<string, unknown>[]>`select * from prospects where id = ${id}`;
  if (!p) return null;
  const contacts = await tx<Record<string, unknown>[]>`select * from prospect_contacts where prospect_id = ${id} order by sort, created_at`;
  const evidence = await tx<Record<string, unknown>[]>`select * from prospect_evidence where prospect_id = ${id} order by sort, created_at`;
  const [internal] = await tx<Record<string, unknown>[]>`select * from prospect_internal where prospect_id = ${id}`;
  const [score] = await tx<Record<string, unknown>[]>`select * from score_assessments where prospect_id = ${id} and is_current limit 1`;
  const pick = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, S(p[k])]));
  const values: FormValues = {
    id: asCopy ? undefined : String(p.id),
    lockVersion: asCopy ? undefined : Number(p.lock_version),
    workspaceId: String(p.workspace_id),
    campaignId: String(p.campaign_id),
    batchId: asCopy ? "" : S(p.batch_id),
    researchStatus: ["in_progress", "ready_for_review", "internally_reviewed"].includes(String(p.research_status)) ? String(p.research_status) : "ready_for_review",
    org: pick(["organisation_name", "website", "industry", "category", "country", "region", "city", "address", "description", "parent_company", "project_name"]) as FormValues["org"],
    research: pick(["opportunity_summary", "project_identified", "relevance", "why_now", "relevant_service", "business_requirement", "project_stage", "timeframe", "commercial_opportunity", "risks", "competitor_relationship", "needs_verification"]) as FormValues["research"],
    rationale: pick(["primary_reason", "positioning", "personalisation_angle", "value_proposition", "opening_approach", "client_service", "suggested_next_action", "objections"]) as FormValues["rationale"],
    findings: ((p.findings as { statement: string; basis: string; source?: string | null }[]) ?? []).map((f) => ({ statement: f.statement, basis: f.basis, source: S(f.source) })),
    priority: String(p.priority),
    confidence: String(p.confidence),
    contacts: contacts.map((c) => ({
      id: asCopy ? "" : String(c.id),
      full_name: S(c.full_name), job_title: S(c.job_title), department: S(c.department), email: S(c.email),
      verification_status: String(c.verification_status), profile_url: S(c.profile_url), phone: S(c.phone), source: S(c.source),
      relevance: S(c.relevance), is_primary: Boolean(c.is_primary), last_verified_on: S(c.last_verified_on),
    })),
    evidence: evidence.map((e) => ({
      id: asCopy ? "" : String(e.id),
      title: S(e.title), publication: S(e.publication), url: S(e.url), published_on: S(e.published_on), accessed_on: S(e.accessed_on),
      finding: S(e.finding), reliability: String(e.reliability), note: S(e.note),
    })),
    score: score
      ? {
          templateId: S(score.template_id),
          breakdownEstablished: Boolean(score.breakdown_established),
          criteria: ((score.criteria as { criterion_id: string | null; label: string; points: number; status: string; justification: string | null }[]) ?? []).map((c) => ({
            criterion_id: c.criterion_id ?? "", label: c.label, points: Number(c.points), status: c.status, justification: S(c.justification),
          })),
          overall: score.total === null ? "" : String(Number(score.total)),
          note: S(score.note),
          noScore: false,
        }
      : { templateId: "", breakdownEstablished: true, criteria: [], overall: "", note: "", noScore: true },
    internal: {
      assigned_researcher_id: S(internal?.assigned_researcher_id),
      research_completed_on: asCopy ? "" : S(internal?.research_completed_on),
      qa_status: asCopy ? "not_reviewed" : S(internal?.qa_status) || "not_reviewed",
      internal_priority: S(internal?.internal_priority),
      internal_notes: asCopy ? "" : S(internal?.internal_notes),
      info_required: asCopy ? "" : S(internal?.info_required),
    },
  };
  if (asCopy) values.org.organisation_name = `${values.org.organisation_name} (copy)`;
  return {
    ...values,
    updatedAt: String(p.updated_at),
    published: !asCopy && !!p.current_version_id,
    batchLocked: !asCopy && !!p.current_version_id,
  };
}
