/** Shared prospect form model (safe to import on server and client). */
// ------------------------------------------------------------------------------------------------
// Types
// ------------------------------------------------------------------------------------------------
export type OrgKey = "organisation_name" | "website" | "industry" | "category" | "country" | "region" | "city" | "address" | "description" | "parent_company" | "project_name";
export type ResearchKey =
  | "opportunity_summary" | "project_identified" | "relevance" | "why_now" | "relevant_service" | "business_requirement"
  | "project_stage" | "timeframe" | "commercial_opportunity" | "risks" | "competitor_relationship" | "needs_verification";
export type RationaleKey = "primary_reason" | "positioning" | "personalisation_angle" | "value_proposition" | "opening_approach" | "client_service" | "suggested_next_action" | "objections";

export interface ContactValues {
  id: string;
  full_name: string;
  job_title: string;
  department: string;
  email: string;
  verification_status: string;
  profile_url: string;
  phone: string;
  source: string;
  relevance: string;
  is_primary: boolean;
  last_verified_on: string;
}
export interface EvidenceValues {
  id: string;
  title: string;
  publication: string;
  url: string;
  published_on: string;
  accessed_on: string;
  finding: string;
  reliability: string;
  note: string;
}
export interface CriterionValues {
  criterion_id: string;
  label: string;
  points: number;
  status: string;
  justification: string;
}
export interface FormValues {
  id?: string;
  lockVersion?: number;
  workspaceId: string;
  campaignId: string;
  batchId: string;
  researchStatus: string;
  org: Record<OrgKey, string>;
  research: Record<ResearchKey, string>;
  rationale: Record<RationaleKey, string>;
  findings: { statement: string; basis: string; source: string }[];
  priority: string;
  confidence: string;
  contacts: ContactValues[];
  evidence: EvidenceValues[];
  score: { templateId: string; breakdownEstablished: boolean; criteria: CriterionValues[]; overall: string; note: string; noScore: boolean };
  internal: {
    assigned_researcher_id: string;
    research_completed_on: string;
    qa_status: string;
    internal_priority: string;
    internal_notes: string;
    info_required: string;
  };
}
export interface TemplateOption {
  id: string;
  name: string;
  version: number;
  max_score: number;
  threshold: number;
  criteria: { id: string; label: string; description: string | null; points: number }[];
}
export interface FormOptions {
  campaigns: { id: string; name: string; workspace_id: string; workspace_name: string; is_sample: boolean; template: TemplateOption | null }[];
  batches: { id: string; title: string; campaign_id: string; status: string }[];
  staff: { id: string; full_name: string }[];
}

export const emptyContact = (primary: boolean): ContactValues => ({
  id: "", full_name: "", job_title: "", department: "", email: "", verification_status: "requires_verification", profile_url: "",
  phone: "", source: "", relevance: "", is_primary: primary, last_verified_on: "",
});
export const emptyEvidence = (): EvidenceValues => ({ id: "", title: "", publication: "", url: "", published_on: "", accessed_on: "", finding: "", reliability: "not_assessed", note: "" });

export function emptyValues(campaign: FormOptions["campaigns"][number] | undefined, batchId: string): FormValues {
  const blank = <K extends string>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, ""])) as Record<K, string>;
  return {
    workspaceId: campaign?.workspace_id ?? "",
    campaignId: campaign?.id ?? "",
    batchId,
    researchStatus: "ready_for_review",
    org: blank(["organisation_name", "website", "industry", "category", "country", "region", "city", "address", "description", "parent_company", "project_name"]),
    research: blank(["opportunity_summary", "project_identified", "relevance", "why_now", "relevant_service", "business_requirement", "project_stage", "timeframe", "commercial_opportunity", "risks", "competitor_relationship", "needs_verification"]),
    rationale: blank(["primary_reason", "positioning", "personalisation_angle", "value_proposition", "opening_approach", "client_service", "suggested_next_action", "objections"]),
    findings: [],
    priority: "medium",
    confidence: "medium",
    contacts: [emptyContact(true)],
    evidence: [],
    score: templateScore(campaign?.template ?? null),
    internal: { assigned_researcher_id: "", research_completed_on: "", qa_status: "not_reviewed", internal_priority: "", internal_notes: "", info_required: "" },
  };
}

export function templateScore(t: TemplateOption | null): FormValues["score"] {
  return {
    templateId: t?.id ?? "",
    breakdownEstablished: true,
    criteria: (t?.criteria ?? []).map((c) => ({ criterion_id: c.id, label: c.label, points: Number(c.points), status: "unverified", justification: "" })),
    overall: "",
    note: "",
    noScore: !t,
  };
}

