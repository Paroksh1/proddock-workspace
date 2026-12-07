/**
 * The ProdDock research format (proddock.research.v1).
 *
 * One shared shape for every import method: pasted JSON, uploaded JSON, spreadsheets and parsed
 * research documents all become a list of ResearchProspect records, which are checked here and then
 * mapped onto the existing prospect model. Pure functions only: safe in the browser and the server.
 *
 * Imported content is treated as data. Nothing in it is executed, followed or fetched.
 */

export const RESEARCH_SCHEMA_ID = "proddock.research.v1";

export type Verification = "verified_externally" | "unverified" | "role_based" | "email_unavailable" | "invalid" | "requires_verification";
export type Reliability = "primary_source" | "reputable_media" | "secondary" | "unverified" | "not_assessed";
export type Basis = "confirmed" | "reported" | "hypothesis";
export type Level = "high" | "medium" | "low";

export interface ResearchContact {
  name: string | null;
  job_title: string | null;
  department: string | null;
  email: string | null;
  verification: Verification | null;
  profile_url: string | null;
  phone: string | null;
  source: string | null;
  notes: string | null;
  primary: boolean;
}

export interface ResearchSource {
  title: string | null;
  publication: string | null;
  url: string | null;
  published_on: string | null;
  accessed_on: string | null;
  finding: string | null;
  reliability: Reliability | null;
}

export interface ResearchFinding {
  statement: string;
  basis: Basis;
  source: string | null;
}

export interface ResearchCriterion {
  criterion: string;
  points: number | null;
  status: "awarded" | "not_awarded" | "unverified";
  justification: string | null;
}

export interface ResearchProspect {
  ref: string | null;
  organisation: {
    name: string | null;
    website: string | null;
    industry: string | null;
    category: string | null;
    country: string | null;
    region: string | null;
    city: string | null;
    address: string | null;
    description: string | null;
    parent_company: string | null;
  };
  opportunity: {
    project_name: string | null;
    details: string | null;
    why_selected: string | null;
    why_now: string | null;
    relevant_service: string | null;
    business_requirement: string | null;
    project_stage: string | null;
    timeframe: string | null;
    commercial_opportunity: string | null;
    risks: string | null;
    competitor_relationship: string | null;
    needs_verification: string | null;
  };
  outreach: {
    suggested_approach: string | null;
    positioning: string | null;
    personalisation_angle: string | null;
    value_proposition: string | null;
    suggested_next_action: string | null;
    objections: string | null;
  };
  contacts: ResearchContact[];
  sources: ResearchSource[];
  findings: ResearchFinding[];
  score: { total: number | null; max: number | null; breakdown: ResearchCriterion[]; note: string | null } | null;
  priority: Level | null;
  confidence: Level | null;
  internal_notes: string | null;
}

export interface Issue {
  level: "error" | "warning" | "info";
  field?: string;
  message: string;
}

// ------------------------------------------------------------------------------------------------
// Coercion helpers
// ------------------------------------------------------------------------------------------------

const MAX_TEXT = 8000;

/** Trimmed string or null. Numbers become strings; objects and arrays are not accepted as text. */
export function str(v: unknown, max = MAX_TEXT): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v !== "string") return null;
  const t = v.replace(/\u0000/g, "").trim();
  return t ? t.slice(0, max) : null;
}

export function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  const s = str(v);
  if (s === null) return null;
  const n = Number(s.replace(/[−–]/g, "-").replace(/\s*(pts?|points?)$/i, ""));
  return Number.isFinite(n) ? n : NaN;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** ISO date from "2026-09-10", "10 September 2026", "September 10, 2026" or "10/09/2026" (day first). */
export function isoDate(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/i);
  if (m) return valid(+m[3]!, monthOf(m[2]!), +m[1]!);
  m = s.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  if (m) return valid(+m[3]!, monthOf(m[1]!), +m[2]!);
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (m) return valid(+m[3]!, +m[2]!, +m[1]!);
  return null;
}
function monthOf(name: string) {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}
function valid(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
export const isEmail = (v: string) => EMAIL_RE.test(v);

/** Only http(s) web addresses are kept. "example.com" becomes "https://example.com". Anything else is rejected. */
export function webUrl(v: string | null): { url: string | null; bad: boolean } {
  if (!v) return { url: null, bad: false };
  const s = v.trim();
  if (/^https?:\/\/[^\s/$.?#][^\s]*\.[^\s]{2,}$/i.test(s)) return { url: s, bad: false };
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/[^\s]*)?$/i.test(s)) return { url: `https://${s}`, bad: false };
  return { url: null, bad: true };
}

/** Text that a spreadsheet would run as a formula, e.g. "=HYPERLINK(...)". */
export const looksLikeFormula = (v: string | null) => !!v && /^[=+@]\s*[A-Za-z_]+\s*\(/.test(v);

function pick<T extends string>(v: unknown, allowed: readonly T[], synonyms: Record<string, T> = {}): T | null {
  const s = str(v)?.toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return null;
  if ((allowed as readonly string[]).includes(s)) return s as T;
  return synonyms[s] ?? null;
}

const VERIFICATIONS = ["verified_externally", "unverified", "role_based", "email_unavailable", "invalid", "requires_verification"] as const;
const VERIFICATION_SYNONYMS: Record<string, Verification> = {
  verified: "verified_externally", confirmed: "verified_externally", valid: "verified_externally",
  not_verified: "unverified", role: "role_based", generic: "role_based", info_mailbox: "role_based",
  not_available: "email_unavailable", unavailable: "email_unavailable", none: "email_unavailable", no_email: "email_unavailable",
  needs_verification: "requires_verification", to_verify: "requires_verification", pending: "requires_verification",
};
const RELIABILITIES = ["primary_source", "reputable_media", "secondary", "unverified", "not_assessed"] as const;
const RELIABILITY_SYNONYMS: Record<string, Reliability> = {
  primary: "primary_source", official: "primary_source", company_website: "primary_source",
  media: "reputable_media", news: "reputable_media", press: "reputable_media", secondary_source: "secondary",
};
const BASES = ["confirmed", "reported", "hypothesis"] as const;
const BASIS_SYNONYMS: Record<string, Basis> = { verified: "confirmed", fact: "confirmed", inferred: "hypothesis", inference: "hypothesis", assumption: "hypothesis" };
const LEVELS = ["high", "medium", "low"] as const;

const KNOWN_KEYS = new Set(["ref", "organisation", "organization", "opportunity", "outreach", "contacts", "sources", "findings", "score", "priority", "confidence", "internal_notes"]);

// ------------------------------------------------------------------------------------------------
// Normalising raw JSON into ResearchProspect records
// ------------------------------------------------------------------------------------------------

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);

export function emptyProspect(): ResearchProspect {
  return {
    ref: null,
    organisation: { name: null, website: null, industry: null, category: null, country: null, region: null, city: null, address: null, description: null, parent_company: null },
    opportunity: { project_name: null, details: null, why_selected: null, why_now: null, relevant_service: null, business_requirement: null, project_stage: null, timeframe: null, commercial_opportunity: null, risks: null, competitor_relationship: null, needs_verification: null },
    outreach: { suggested_approach: null, positioning: null, personalisation_angle: null, value_proposition: null, suggested_next_action: null, objections: null },
    contacts: [], sources: [], findings: [], score: null, priority: null, confidence: null, internal_notes: null,
  };
}

export function normaliseProspect(raw: unknown): { prospect: ResearchProspect; issues: Issue[] } {
  const issues: Issue[] = [];
  const r = obj(raw);
  const p = emptyProspect();
  for (const k of Object.keys(r)) if (!KNOWN_KEYS.has(k)) issues.push({ level: "info", field: k, message: `Unknown field "${k.slice(0, 40)}" was ignored.` });

  p.ref = str(r.ref, 120);
  const o = obj(r.organisation ?? r.organization);
  p.organisation = {
    name: str(o.name, 300), website: str(o.website, 500), industry: str(o.industry, 200), category: str(o.category, 200),
    country: str(o.country, 120), region: str(o.region, 120), city: str(o.city, 120), address: str(o.address ?? o.location, 500),
    description: str(o.description), parent_company: str(o.parent_company, 300),
  };
  const op = obj(r.opportunity);
  p.opportunity = {
    project_name: str(op.project_name, 300), details: str(op.details ?? op.summary), why_selected: str(op.why_selected),
    why_now: str(op.why_now), relevant_service: str(op.relevant_service, 1000), business_requirement: str(op.business_requirement),
    project_stage: str(op.project_stage, 500), timeframe: str(op.timeframe, 500), commercial_opportunity: str(op.commercial_opportunity),
    risks: str(op.risks), competitor_relationship: str(op.competitor_relationship), needs_verification: str(op.needs_verification),
  };
  const ou = obj(r.outreach);
  p.outreach = {
    suggested_approach: str(ou.suggested_approach), positioning: str(ou.positioning), personalisation_angle: str(ou.personalisation_angle),
    value_proposition: str(ou.value_proposition), suggested_next_action: str(ou.suggested_next_action, 1000), objections: str(ou.objections),
  };
  p.contacts = arr(r.contacts).slice(0, 20).map((c) => {
    const x = obj(c);
    return {
      name: str(x.name ?? x.full_name, 200), job_title: str(x.job_title ?? x.title ?? x.role, 200), department: str(x.department, 200),
      email: str(x.email, 254)?.toLowerCase() ?? null,
      verification: pick(x.verification ?? x.verification_status ?? x.email_status, VERIFICATIONS, VERIFICATION_SYNONYMS),
      profile_url: str(x.profile_url ?? x.linkedin, 500), phone: str(x.phone, 60), source: str(x.source, 500),
      notes: str(x.notes ?? x.relevance, 2000), primary: x.primary === true || x.is_primary === true,
    };
  });
  if (arr(r.contacts).length > 20) issues.push({ level: "warning", field: "contacts", message: "Only the first 20 contacts are kept." });
  p.sources = arr(r.sources).slice(0, 40).map((s) => {
    const x = typeof s === "string" ? { title: s } : obj(s);
    return {
      title: str(x.title, 400), publication: str(x.publication, 300), url: str(x.url, 1000),
      published_on: isoDate(x.published_on ?? x.date), accessed_on: isoDate(x.accessed_on),
      finding: str(x.finding), reliability: pick(x.reliability, RELIABILITIES, RELIABILITY_SYNONYMS),
    };
  });
  p.findings = arr(r.findings).slice(0, 40).flatMap((f) => {
    const x = typeof f === "string" ? { statement: f } : obj(f);
    const statement = str(x.statement, 2000);
    if (!statement) return [];
    return [{ statement, basis: pick(x.basis, BASES, BASIS_SYNONYMS) ?? "reported", source: str(x.source, 300) }];
  });
  const sc = r.score;
  if (sc !== null && sc !== undefined && sc !== "") {
    const x = typeof sc === "object" ? obj(sc) : { total: sc };
    p.score = {
      total: num(x.total ?? x.overall), max: num(x.max ?? x.max_score),
      breakdown: arr(x.breakdown ?? x.criteria).slice(0, 30).flatMap((b) => {
        const y = obj(b);
        const criterion = str(y.criterion ?? y.label, 300);
        if (!criterion) return [];
        const status = pick(y.status, ["awarded", "not_awarded", "unverified"] as const, { yes: "awarded", met: "awarded", no: "not_awarded", not_met: "not_awarded", unknown: "unverified" });
        const points = num(y.points);
        return [{ criterion, points, status: status ?? (points !== null && !Number.isNaN(points) && points !== 0 ? "awarded" : "not_awarded"), justification: str(y.justification, 1000) }];
      }),
      note: str(x.note, 1000),
    };
  }
  p.priority = pick(r.priority, LEVELS);
  p.confidence = pick(r.confidence, LEVELS);
  p.internal_notes = str(r.internal_notes);
  return { prospect: p, issues };
}

/** Parse pasted or uploaded JSON. Accepts the full file object, a bare array, or a single prospect. */
export function parseResearchJson(text: string): { prospects: ResearchProspect[]; rowIssues: Issue[][]; fileIssues: Issue[]; researchDate: string | null } {
  const fileIssues: Issue[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, "").replace(/^```(?:json)?\s*|\s*```\s*$/g, ""));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid JSON";
    return { prospects: [], rowIssues: [], fileIssues: [{ level: "error", message: `This is not valid JSON: ${msg}` }], researchDate: null };
  }
  let list: unknown[];
  let researchDate: string | null = null;
  if (Array.isArray(data)) list = data;
  else if (data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).prospects)) {
    const d = data as Record<string, unknown>;
    list = d.prospects as unknown[];
    researchDate = isoDate(d.research_date);
    if (d.schema && d.schema !== RESEARCH_SCHEMA_ID) fileIssues.push({ level: "warning", message: `Schema "${String(d.schema).slice(0, 40)}" is not ${RESEARCH_SCHEMA_ID}; fields were read where they match.` });
  } else if (data && typeof data === "object") list = [data];
  else return { prospects: [], rowIssues: [], fileIssues: [{ level: "error", message: 'Expected an object with a "prospects" list.' }], researchDate: null };
  if (list.length === 0) fileIssues.push({ level: "error", message: "The JSON contains no prospects." });
  if (list.length > 500) fileIssues.push({ level: "error", message: `The JSON contains ${list.length} prospects; import up to 500 at a time.` });
  const rows = list.slice(0, 500).map(normaliseProspect);
  return { prospects: rows.map((r) => r.prospect), rowIssues: rows.map((r) => r.issues), fileIssues, researchDate };
}

// ------------------------------------------------------------------------------------------------
// Checks and mapping onto the prospect model
// ------------------------------------------------------------------------------------------------

export interface TemplateInfo {
  id: string;
  max_score: number;
  threshold: number;
  criteria: { id: string; label: string; points: number }[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Stable identity of an imported record within a campaign (used to make re-imports safe). */
export function fingerprintSource(p: ResearchProspect): string {
  const host = (webUrl(p.organisation.website).url ?? "").replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0]!.toLowerCase();
  return [norm(p.organisation.name ?? ""), host, norm(p.opportunity.project_name ?? "")].join("|");
}

function matchCriteria(p: ResearchProspect, template: TemplateInfo | null) {
  if (!p.score || p.score.breakdown.length === 0) return null;
  if (!template) return { matched: null, unmatched: [] as string[], partial: [] as string[], totalMismatch: false, awarded: 0 };
  const byLabel = new Map(template.criteria.map((c) => [norm(c.label), c]));
  const matched: { id: string; label: string; points: number; status: ResearchCriterion["status"]; justification: string | null }[] = [];
  const unmatched: string[] = [];
  /** Criteria are met in full or not at all; a partial award ("2 of 3") cannot be carried onto the scorecard. */
  const partial: string[] = [];
  for (const b of p.score.breakdown) {
    const c = byLabel.get(norm(b.criterion));
    if (!c) unmatched.push(b.criterion);
    else if (b.points !== null && !Number.isNaN(b.points) && b.points !== 0 && b.points !== c.points) partial.push(`${c.label} (${b.points} of ${c.points})`);
    else matched.push({ id: c.id, label: c.label, points: c.points, status: b.points === 0 && b.status === "awarded" ? "not_awarded" : b.status, justification: b.justification });
  }
  // The supplied total must agree with what the scorecard would award, or the breakdown is not used.
  const awarded = matched.filter((x) => x.status === "awarded").reduce((sum, x) => sum + x.points, 0);
  const totalMismatch = !partial.length && !unmatched.length && p.score.total !== null && !Number.isNaN(p.score.total) && p.score.total !== awarded;
  return { matched, unmatched, partial, totalMismatch, awarded };
}

/** Errors block the row from being imported; warnings and info do not. */
export function checkProspect(p: ResearchProspect, template: TemplateInfo | null): Issue[] {
  const out: Issue[] = [];
  const err = (field: string, message: string) => out.push({ level: "error", field, message });
  const warn = (field: string, message: string) => out.push({ level: "warning", field, message });
  const info = (field: string, message: string) => out.push({ level: "info", field, message });

  if (!p.organisation.name) err("organisation.name", "Organisation name is missing.");
  if (webUrl(p.organisation.website).bad) err("organisation.website", "Website is not a valid web address.");
  for (const [i, c] of p.contacts.entries()) {
    if (!c.name && !c.job_title) err(`contacts.${i}`, `Contact ${i + 1} has neither a name nor a job title.`);
    if (c.email && !isEmail(c.email)) err(`contacts.${i}.email`, `Contact ${i + 1}: "${c.email.slice(0, 60)}" is not a valid email address.`);
    if (webUrl(c.profile_url).bad) err(`contacts.${i}.profile_url`, `Contact ${i + 1}: profile link is not a valid web address.`);
    if (c.email && (c.verification === null || c.verification === "unverified" || c.verification === "requires_verification"))
      warn(`contacts.${i}.email`, `Email for ${c.name ?? c.job_title} is not verified.`);
  }
  if (p.contacts.filter((c) => c.primary).length > 1) err("contacts", "More than one contact is marked primary.");
  for (const [i, s] of p.sources.entries()) {
    if (!s.title && !s.url) err(`sources.${i}`, `Source ${i + 1} has no title or link.`);
    if (webUrl(s.url).bad) err(`sources.${i}.url`, `Source ${i + 1}: link is not a valid web address.`);
  }
  const texts: [string, string | null][] = [
    ["organisation.name", p.organisation.name], ["opportunity.details", p.opportunity.details], ["opportunity.why_selected", p.opportunity.why_selected],
    ["outreach.suggested_approach", p.outreach.suggested_approach], ["internal_notes", p.internal_notes],
  ];
  for (const [f, v] of texts) if (looksLikeFormula(v)) err(f, "This text looks like a spreadsheet formula. Remove the leading = + or @.");

  if (p.score) {
    const { total, max } = p.score;
    if (total !== null && Number.isNaN(total)) err("score.total", "Score is not a number.");
    if (max !== null && (Number.isNaN(max) || max <= 0)) err("score.max", "Maximum score must be a positive number.");
    // A score on the document's own scale (e.g. 7/10 against a scorecard out of 6) is kept as given, not rescaled.
    const ownScale = max !== null && !Number.isNaN(max) && max > 0;
    const cap = ownScale ? max : template ? template.max_score : null;
    if (total !== null && !Number.isNaN(total) && cap !== null && total > cap) err("score.total", `Score ${total} is above the maximum of ${cap}.`);
    if (total !== null && !Number.isNaN(total) && total < -100) err("score.total", "Score is out of range.");
    if (template && max !== null && !Number.isNaN(max) && max !== template.max_score)
      warn("score.max", `Score is out of ${max} but the campaign scorecard is out of ${template.max_score}. It is kept as ${total}/${max}, separate from the scorecard; rescore it if needed.`);
    for (const b of p.score.breakdown) if (b.points !== null && Number.isNaN(b.points)) err("score.breakdown", `Points for "${b.criterion}" are not a number.`);
    const m = matchCriteria(p, template);
    if (m && m.unmatched.length) warn("score.breakdown", `Criteria not on the campaign scorecard: ${m.unmatched.slice(0, 3).join(", ")}${m.unmatched.length > 3 ? "…" : ""}. The overall score is used; the breakdown is kept in the score note.`);
    else if (m && m.partial.length) warn("score.breakdown", `Scorecard criteria are met in full or not at all, but partial points were given: ${m.partial.slice(0, 3).join(", ")}. The overall score is used; the breakdown is kept in the score note.`);
    else if (m && m.totalMismatch) warn("score.breakdown", `The breakdown adds up to ${m.awarded} on the scorecard but the total given is ${total}. The total is used; the breakdown is kept in the score note.`);
    const t = template && total !== null && !Number.isNaN(total) && (max === null || max === template.max_score) ? total : null;
    if (t !== null && template && t < template.threshold) warn("score.total", `Score ${t} is below the campaign threshold of ${template.threshold}.`);
    if (total === null && p.score.breakdown.length === 0) info("score", "No score given.");
    if (total === null && template && m && (m.unmatched.length > 0 || m.partial.length > 0))
      warn("score", "No overall score was given and the breakdown does not match the scorecard, so the prospect is imported unscored.");
  } else info("score", "No score given.");

  if (!p.opportunity.why_selected) warn("opportunity.why_selected", "No reason for selection.");
  if (p.contacts.length === 0) warn("contacts", "No contact recorded.");
  else if (!p.contacts.some((c) => c.email)) info("contacts", "No business email provided.");
  if (p.sources.length === 0) warn("sources", "No research source.");
  if (!p.opportunity.details && !p.opportunity.project_name) info("opportunity.details", "No opportunity details.");
  if (!p.organisation.city && !p.organisation.country && !p.organisation.address && !p.organisation.region) info("organisation.city", "No location.");
  if (p.opportunity.needs_verification) warn("opportunity.needs_verification", "Research notes items that still need verification.");
  return out;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === "error");

export interface MapContext {
  workspaceId: string;
  campaignId: string;
  batchId: string | null;
  researcherId: string | null;
  researchDate: string | null;
  template: TemplateInfo | null;
}

/** Map a checked record onto the existing prospect form input (saveProspect's input shape). */
export function toProspectInput(p: ResearchProspect, ctx: MapContext) {
  const m = matchCriteria(p, ctx.template);
  const fullyMatched = !!m?.matched && m.matched.length > 0 && m.unmatched.length === 0 && m.partial.length === 0 && !m.totalMismatch;
  const breakdownText = p.score?.breakdown.length
    ? "Breakdown as supplied: " + p.score.breakdown.map((b) => `${b.criterion} ${b.points ?? "?"} (${b.status.replace("_", " ")})`).join("; ") + "."
    : null;
  let score;
  if (!p.score || (p.score.total === null && !fullyMatched && !(p.score.breakdown.length && !ctx.template))) {
    score = { templateId: null, breakdownEstablished: true, criteria: [], overall: null, max: null, note: null, noScore: true };
  } else if (fullyMatched) {
    // Points always come from the campaign scorecard; the record supplies the assessment.
    score = {
      templateId: ctx.template!.id, breakdownEstablished: true, overall: null, max: null, noScore: false,
      criteria: ctx.template!.criteria.map((c) => {
        const hit = m!.matched!.find((x) => x.id === c.id);
        return { criterion_id: c.id, label: c.label, points: c.points, status: hit?.status ?? "unverified", justification: hit?.justification ?? (hit ? null : "Not assessed in the imported research.") };
      }),
      note: p.score.note,
    };
  } else if (p.score.total === null && p.score.breakdown.length && !ctx.template) {
    score = {
      templateId: null, breakdownEstablished: true, overall: null, max: p.score.max, noScore: false, note: p.score.note,
      criteria: p.score.breakdown.map((b) => ({ criterion_id: null, label: b.criterion, points: b.points ?? 0, status: b.status, justification: b.justification })),
    };
  } else {
    const notes = [p.score.note, "Overall score imported; a per-criterion breakdown was not established.", m && (m.unmatched.length || m.partial.length || m.totalMismatch) ? breakdownText : null].filter(Boolean);
    score = { templateId: null, breakdownEstablished: false, criteria: [], overall: p.score.total, max: p.score.max, note: notes.join(" ").slice(0, 1000), noScore: false };
  }

  const contacts = p.contacts.map((c, i) => ({
    id: null, full_name: c.name, job_title: c.job_title, department: c.department, email: c.email,
    verification_status: c.verification ?? (c.email ? "unverified" : "email_unavailable"),
    profile_url: webUrl(c.profile_url).url, phone: c.phone, source: c.source, relevance: c.notes,
    is_primary: p.contacts.some((x) => x.primary) ? c.primary : i === 0, last_verified_on: null,
  }));
  const evidence = p.sources.map((s) => ({
    id: null, title: s.title ?? s.publication ?? s.url ?? "Source", publication: s.publication, url: webUrl(s.url).url,
    published_on: s.published_on, accessed_on: s.accessed_on, finding: s.finding, reliability: s.reliability ?? "not_assessed", note: null,
  }));
  return {
    id: null,
    workspaceId: ctx.workspaceId,
    campaignId: ctx.campaignId,
    batchId: ctx.batchId,
    saveMode: "save" as const,
    researchStatus: "ready_for_review" as const,
    acknowledgeDuplicates: true,
    org: {
      organisation_name: p.organisation.name ?? "", website: webUrl(p.organisation.website).url, industry: p.organisation.industry,
      category: p.organisation.category, country: p.organisation.country, region: p.organisation.region, city: p.organisation.city,
      address: p.organisation.address, description: p.organisation.description, parent_company: p.organisation.parent_company,
      project_name: p.opportunity.project_name,
    },
    research: {
      opportunity_summary: p.opportunity.details, project_identified: null, relevance: p.opportunity.why_selected, why_now: p.opportunity.why_now,
      relevant_service: p.opportunity.relevant_service, business_requirement: p.opportunity.business_requirement, project_stage: p.opportunity.project_stage,
      timeframe: p.opportunity.timeframe, commercial_opportunity: p.opportunity.commercial_opportunity, risks: p.opportunity.risks,
      competitor_relationship: p.opportunity.competitor_relationship, needs_verification: p.opportunity.needs_verification,
    },
    rationale: {
      primary_reason: null, positioning: p.outreach.positioning, personalisation_angle: p.outreach.personalisation_angle,
      value_proposition: p.outreach.value_proposition, opening_approach: p.outreach.suggested_approach, client_service: null,
      suggested_next_action: p.outreach.suggested_next_action, objections: p.outreach.objections,
    },
    findings: p.findings,
    priority: p.priority ?? "medium",
    confidence: p.confidence ?? "medium",
    contacts,
    evidence,
    score,
    internal: {
      assigned_researcher_id: ctx.researcherId, research_completed_on: ctx.researchDate, qa_status: "not_reviewed" as const,
      internal_priority: null, internal_notes: p.internal_notes, info_required: null,
    },
  };
}

/** Fill empty fields from batch-level defaults. Returns a new record; fields already set are kept. */
export interface BatchDefaults {
  country?: string;
  region?: string;
  city?: string;
  industry?: string;
  category?: string;
  relevant_service?: string;
  priority?: Level | "";
  confidence?: Level | "";
}
export function applyDefaults(p: ResearchProspect, d: BatchDefaults): ResearchProspect {
  const v = (x: string | undefined) => (x && x.trim() ? x.trim() : null);
  return {
    ...p,
    organisation: {
      ...p.organisation,
      country: p.organisation.country ?? v(d.country), region: p.organisation.region ?? v(d.region), city: p.organisation.city ?? v(d.city),
      industry: p.organisation.industry ?? v(d.industry), category: p.organisation.category ?? v(d.category),
    },
    opportunity: { ...p.opportunity, relevant_service: p.opportunity.relevant_service ?? v(d.relevant_service) },
    priority: p.priority ?? (d.priority || null),
    confidence: p.confidence ?? (d.confidence || null),
  };
}
