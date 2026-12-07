import { z } from "zod";

/**
 * Accepts a string, null, or a missing key. Zod 4 only treats an object key as optional when its
 * schema starts with `.optional()`, so a union with z.undefined() would reject fields a browser
 * leaves out of a submission (disabled inputs, for example).
 */
const maybeString = () => z.string().nullable().optional();

/** Optional trimmed text: empty strings become null. */
export const optText = (max = 8000) =>
  maybeString()
    .transform((v) => {
      const t = (v ?? "").trim();
      return t.length ? t : null;
    })
    .pipe(z.string().max(max, `Keep this under ${max} characters.`).nullable());

export const reqText = (label: string, max = 500) =>
  z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max);

export const optDate = maybeString()
  .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null));

export const optUrl = maybeString()
  .transform((v) => (v ?? "").trim())
  .refine((v) => v === "" || /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}/i.test(v), "Enter a valid web address.")
  .transform((v) => (v === "" ? null : /^https?:\/\//i.test(v) ? v : `https://${v}`));

export const optEmail = maybeString()
  .transform((v) => (v ?? "").trim().toLowerCase())
  .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address.")
  .transform((v) => (v === "" ? null : v));

export const optUuid = maybeString()
  .transform((v) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null));

export const VERIFICATION = ["verified_externally", "unverified", "role_based", "email_unavailable", "invalid", "requires_verification"] as const;
export const RELIABILITY = ["primary_source", "reputable_media", "secondary", "unverified", "not_assessed"] as const;
export const BASIS = ["confirmed", "reported", "hypothesis"] as const;
export const LEVEL = ["high", "medium", "low"] as const;

export const contactSchema = z
  .object({
    id: optUuid,
    full_name: optText(200),
    job_title: optText(200),
    department: optText(200),
    email: optEmail,
    verification_status: z.enum(VERIFICATION).default("requires_verification"),
    profile_url: optUrl,
    phone: optText(60),
    source: optText(500),
    relevance: optText(2000),
    is_primary: z.boolean().default(false),
    last_verified_on: optDate,
  })
  .refine((c) => c.full_name || c.job_title, { message: "Give each contact a name or a job title.", path: ["full_name"] });

export const evidenceSchema = z.object({
  id: optUuid,
  title: reqText("Source title", 400),
  publication: optText(300),
  url: optUrl,
  published_on: optDate,
  accessed_on: optDate,
  finding: optText(4000),
  reliability: z.enum(RELIABILITY).default("not_assessed"),
  note: optText(2000),
});

export const findingSchema = z.object({
  statement: reqText("Finding", 2000),
  basis: z.enum(BASIS),
  source: optText(300),
});

export const criterionScoreSchema = z.object({
  criterion_id: optUuid,
  label: z.string().trim().min(1).max(300),
  points: z.coerce.number(),
  status: z.enum(["awarded", "not_awarded", "unverified"]),
  justification: optText(1000),
});

export const prospectSchema = z.object({
  id: optUuid,
  lockVersion: z.coerce.number().int().optional(),
  workspaceId: z.string().uuid(),
  campaignId: z.string().uuid({ error: "Choose a campaign." }),
  batchId: optUuid,
  saveMode: z.enum(["draft", "save"]),
  researchStatus: z.enum(["draft", "in_progress", "ready_for_review", "internally_reviewed"]).optional(),
  acknowledgeDuplicates: z.boolean().optional(),
  org: z.object({
    organisation_name: reqText("Organisation name", 300),
    website: optUrl,
    industry: optText(200),
    category: optText(200),
    country: optText(120),
    region: optText(120),
    city: optText(120),
    address: optText(500),
    description: optText(),
    parent_company: optText(300),
    project_name: optText(300),
  }),
  research: z.object({
    opportunity_summary: optText(),
    project_identified: optText(),
    relevance: optText(),
    why_now: optText(),
    relevant_service: optText(1000),
    business_requirement: optText(),
    project_stage: optText(500),
    timeframe: optText(500),
    commercial_opportunity: optText(),
    risks: optText(),
    competitor_relationship: optText(),
    needs_verification: optText(),
  }),
  findings: z.array(findingSchema).max(40).default([]),
  rationale: z.object({
    primary_reason: optText(),
    positioning: optText(),
    personalisation_angle: optText(),
    value_proposition: optText(),
    opening_approach: optText(),
    client_service: optText(1000),
    suggested_next_action: optText(1000),
    objections: optText(),
  }),
  priority: z.enum(LEVEL).default("medium"),
  confidence: z.enum(LEVEL).default("medium"),
  contacts: z.array(contactSchema).max(20).default([]),
  evidence: z.array(evidenceSchema).max(40).default([]),
  score: z.object({
    templateId: optUuid,
    breakdownEstablished: z.boolean().default(true),
    criteria: z.array(criterionScoreSchema).max(30).default([]),
    overall: z.union([z.coerce.number(), z.null()]).optional(),
    /** Maximum for an overall score when the campaign has no scorecard (e.g. "7/9" from imported research). */
    max: z.union([z.coerce.number().positive(), z.null()]).optional(),
    note: optText(1000),
    noScore: z.boolean().default(false),
  }),
  internal: z.object({
    assigned_researcher_id: optUuid,
    research_completed_on: optDate,
    qa_status: z.enum(["not_reviewed", "in_review", "passed", "needs_work"]).default("not_reviewed"),
    internal_priority: z.union([z.enum(["urgent", "high", "normal", "low"]), z.literal(""), z.null()]).transform((v) => v || null).optional(),
    internal_notes: optText(),
    info_required: optText(),
  }),
});

export type ProspectInput = z.input<typeof prospectSchema>;
export type ProspectData = z.output<typeof prospectSchema>;

export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export function firstZodError(err: z.ZodError): string {
  const i = err.issues[0];
  if (!i) return "Check the form.";
  return i.message;
}
