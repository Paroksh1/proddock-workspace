/**
 * The ProdDock research format (proddock.research.v1).
 *
 * One shared shape for every import method: pasted JSON, uploaded JSON, spreadsheets and parsed
 * research documents all become a list of ResearchProspect records, which are checked here and then
 * mapped onto the existing prospect model. Pure functions only: safe in the browser and the server.
 *
 * Imported content is treated as data. Nothing in it is executed, followed or fetched.
 */

import {
  parseEligibilityStatus, parseRejectionCategory, parseVerificationStatus, reconcileVerification,
  type EligibilityStatus, type RejectionCategory, type VerificationStatus,
} from "./verification";
import { deriveFooterType, domainOf } from "./policy";

/** Version 1 files: {"schema": "proddock.research.v1", "prospects": [...]}. Still accepted. */
export const RESEARCH_SCHEMA_ID = "proddock.research.v1";
/** The current canonical import contract. */
export const RESEARCH_SCHEMA_VERSION = "2.0";
export const RESEARCH_SCHEMA_V2_ID = "proddock.research.v2";

export type Verification = "verified_externally" | "unverified" | "role_based" | "email_unavailable" | "invalid" | "requires_verification";
export type Reliability = "primary_source" | "reputable_media" | "secondary" | "unverified" | "not_assessed";
export type Basis = "confirmed" | "reported" | "hypothesis";
export type Level = "high" | "medium" | "low";

export interface ResearchVerification {
  provider: string | null;
  /** The provider's own result, exactly as reported. */
  provider_result: string | null;
  /** The normalised status as supplied (null when missing or unsupported). */
  status: VerificationStatus | null;
  status_raw: string | null;
  verified_at: string | null;
  verified_at_raw: string | null;
  provider_reference: string | null;
  domain_status: string | null;
  mailbox_status: string | null;
  catch_all: boolean | null;
  risk_indicators: string[];
  evidence: string | null;
  evidence_url: string | null;
  provider_details: Record<string, unknown> | null;
}

export interface ResearchEligibility {
  recipient_jurisdiction: string | null;
  sender_jurisdiction: string | null;
  framework: string | null;
  status: EligibilityStatus | null;
  status_raw: string | null;
  basis: string | null;
  explanation: string | null;
  source_urls: string[];
  evidence: string | null;
  assessed_on: string | null;
  assessed_by: string | null;
  conditions: string | null;
  review_by: string | null;
  unresolved_concerns: string | null;
  human_review_required: boolean;
  client_visible: boolean;
}

export interface ResearchContact {
  name: string | null;
  job_title: string | null;
  department: string | null;
  email: string | null;
  /** Legacy (v1) self-reported verification label. Never treated as an external verification. */
  verification: Verification | null;
  profile_url: string | null;
  phone: string | null;
  source: string | null;
  notes: string | null;
  primary: boolean;
  role_status: "confirmed" | "probable" | "unconfirmed" | "outdated" | null;
  role_source: string | null;
  role_checked_on: string | null;
  email_type: "named" | "role_based" | null;
  email_discovery: {
    method: "published_source" | "provider_lookup" | "provider_pattern" | "client_supplied" | "direct_correspondence" | "other" | null;
    source_url: string | null;
    source_type: string | null;
    discovered_on: string | null;
    publication: "published" | "inferred" | "other_approved" | null;
    excerpt: string | null;
    notes: string | null;
    /** The footer type the researcher declares. Never stored as given: the CRM derives it from the source (see checkProspect). */
    privacy_footer_type: "A" | "B" | "C" | null;
  } | null;
  verifications: ResearchVerification[];
  eligibility: ResearchEligibility | null;
}

export interface ExcludedCandidate {
  organisation: string | null;
  website: string | null;
  project_name: string | null;
  category: RejectionCategory | null;
  category_raw: string | null;
  explanation: string | null;
  score: number | null;
  score_max: number | null;
  verification_outcome: string | null;
  eligibility_outcome: string | null;
  source: string | null;
  future_research_appropriate: boolean | null;
  revisit_on: string | null;
  research_date: string | null;
}

/** Numbers as reported by the external research run. Missing values stay null; nothing is derived. */
export const QC_FIELDS = [
  ["organisations_researched", "Organisations researched"],
  ["relevant_organisations", "Relevant organisations identified"],
  ["emails_discovered", "Emails discovered"],
  ["emails_verified", "Emails successfully verified"],
  ["invalid_emails", "Invalid emails"],
  ["catch_all_emails", "Catch-all emails"],
  ["unknown_or_risky_emails", "Unknown or risky emails"],
  ["organisations_excluded", "Organisations excluded"],
  ["duplicates_removed", "Duplicates removed"],
  ["replacements_researched", "Replacement prospects researched"],
  ["final_accepted", "Final accepted prospects"],
  ["verification_credits_used", "Verification credits consumed"],
  ["unresolved_eligibility_issues", "Unresolved eligibility issues"],
] as const;
export type QcNumbers = Partial<Record<(typeof QC_FIELDS)[number][0], number | null>>;
export interface QcReport {
  numbers: QcNumbers;
  technical_limitations: string | null;
  shortfall_reason: string | null;
  notes: string | null;
}

export interface ResearchRun {
  external_run_id: string | null;
  research_date: string | null;
  prepared_by: string | null;
  /** Development/test data. Imported only where illustrative imports are enabled. */
  illustrative: boolean;
}

export interface ResearchSource {
  title: string | null;
  publication: string | null;
  url: string | null;
  published_on: string | null;
  accessed_on: string | null;
  finding: string | null;
  reliability: Reliability | null;
  /** v2: internal sources are kept for ProdDock only and never reach the client. */
  visibility: "client" | "internal";
  related_kind: "prospect" | "contact" | "verification" | "eligibility" | "criterion";
  /** Contact number (1-based) or criterion label the source supports. */
  related_ref: string | null;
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
  /** v2: recorded commercial qualification */
  qualification: { matches_target_profile: boolean | null; reasoning: string | null };
  /** v2: the research run's own duplicate / exclusion screening result (internal). */
  screening: string | null;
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

const KNOWN_KEYS = new Set(["ref", "organisation", "organization", "opportunity", "outreach", "contacts", "sources", "findings", "score", "priority", "confidence", "internal_notes", "qualification", "screening"]);

/** ISO timestamp from a date or date-time. Returns null for anything that does not parse. */
export function isoTimestamp(v: unknown): string | null {
  const s = str(v, 60);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isoDate(s) ? `${s}T00:00:00.000Z` : null;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.test(s)) {
    const d = isoDate(s);
    return d ? `${d}T00:00:00.000Z` : null;
  }
  const t = new Date(/[Zz]|[+-]\d{2}:?\d{2}$/.test(s) ? s.replace(" ", "T") : `${s.replace(" ", "T")}Z`);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

const yes = (v: unknown): boolean | null => (v === true || v === "true" || v === "yes" ? true : v === false || v === "false" || v === "no" ? false : null);
const SECRET_KEY = /(api|secret|token|password|credential|auth|key)/i;
/** Small provider detail objects only, without anything that looks like a credential. */
function providerDetails(v: unknown): Record<string, unknown> | null {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o) return null;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o).slice(0, 20)) {
    if (SECRET_KEY.test(k)) continue;
    if (typeof x === "string") out[k.slice(0, 60)] = x.slice(0, 300);
    else if (typeof x === "number" || typeof x === "boolean" || x === null) out[k.slice(0, 60)] = x;
  }
  return Object.keys(out).length ? out : null;
}

export function normaliseVerification(x: Record<string, unknown>): ResearchVerification {
  const statusRaw = str(x.status ?? x.normalised_status ?? x.normalized_status, 60);
  const atRaw = str(x.verified_at ?? x.verification_date ?? x.date, 60);
  return {
    provider: str(x.provider, 120), provider_result: str(x.provider_result ?? x.provider_status ?? x.result, 200),
    status: parseVerificationStatus(statusRaw), status_raw: statusRaw,
    verified_at: isoTimestamp(atRaw), verified_at_raw: atRaw,
    provider_reference: str(x.provider_reference ?? x.reference, 200), domain_status: str(x.domain_status, 120),
    mailbox_status: str(x.mailbox_status, 120), catch_all: yes(x.catch_all),
    risk_indicators: arr(x.risk_indicators).map((r) => str(r, 120)).filter((r): r is string => !!r).slice(0, 10),
    evidence: str(x.evidence, 2000), evidence_url: str(x.evidence_url, 1000), provider_details: providerDetails(x.provider_details),
  };
}

export function normaliseEligibility(x: Record<string, unknown>): ResearchEligibility {
  const statusRaw = str(x.status, 60);
  return {
    recipient_jurisdiction: str(x.recipient_jurisdiction, 120), sender_jurisdiction: str(x.sender_jurisdiction, 120),
    framework: str(x.framework ?? x.regulatory_framework, 300), status: parseEligibilityStatus(statusRaw), status_raw: statusRaw,
    basis: str(x.basis ?? x.legal_basis ?? x.eligibility_basis, 500), explanation: str(x.explanation, 4000),
    source_urls: arr(x.source_urls).map((u) => str(u, 1000)).filter((u): u is string => !!u).slice(0, 10),
    evidence: str(x.evidence, 4000), assessed_on: isoDate(x.assessed_on), assessed_by: str(x.assessed_by, 200),
    conditions: str(x.conditions, 2000), review_by: isoDate(x.review_by ?? x.expires_on), unresolved_concerns: str(x.unresolved_concerns, 2000),
    human_review_required: x.human_review_required === true, client_visible: x.client_visible === true,
  };
}

const ROLE_STATUS = ["confirmed", "probable", "unconfirmed", "outdated"] as const;
const DISCOVERY = ["published_source", "provider_lookup", "provider_pattern", "client_supplied", "direct_correspondence", "other"] as const;
const PUBLICATION = ["published", "inferred", "other_approved"] as const;

// ------------------------------------------------------------------------------------------------
// Normalising raw JSON into ResearchProspect records
// ------------------------------------------------------------------------------------------------

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);

/** The fields a contact gains in schema 2.0, all empty. */
export const CONTACT_V2_EMPTY: Pick<ResearchContact, "role_status" | "role_source" | "role_checked_on" | "email_type" | "email_discovery" | "verifications" | "eligibility"> = {
  role_status: null, role_source: null, role_checked_on: null, email_type: null, email_discovery: null, verifications: [], eligibility: null,
};
export const SOURCE_V2_DEFAULT: Pick<ResearchSource, "visibility" | "related_kind" | "related_ref"> = { visibility: "client", related_kind: "prospect", related_ref: null };

export function emptyProspect(): ResearchProspect {
  return {
    qualification: { matches_target_profile: null, reasoning: null }, screening: null,
    ref: null,
    organisation: { name: null, website: null, industry: null, category: null, country: null, region: null, city: null, address: null, description: null, parent_company: null },
    opportunity: { project_name: null, details: null, why_selected: null, why_now: null, relevant_service: null, business_requirement: null, project_stage: null, timeframe: null, commercial_opportunity: null, risks: null, competitor_relationship: null, needs_verification: null },
    outreach: { suggested_approach: null, positioning: null, personalisation_angle: null, value_proposition: null, suggested_next_action: null, objections: null },
    contacts: [], sources: [], findings: [], score: null, priority: null, confidence: null, internal_notes: null,
  };
}

function contactV2(x: Record<string, unknown>): Pick<ResearchContact, "role_status" | "role_source" | "role_checked_on" | "email_type" | "email_discovery" | "verifications" | "eligibility"> {
  // Accepts the file shape (role_verification {...}) and the already-normalised shape (role_status, ...),
  // because the server normalises rows a second time; without this the role check was silently dropped.
  const rv = x.role_verification && typeof x.role_verification === "object"
    ? obj(x.role_verification) : { status: x.role_status, source: x.role_source, checked_on: x.role_checked_on };
  const d = x.email_discovery === undefined || x.email_discovery === null ? null : obj(x.email_discovery);
  const verList = x.verifications ?? x.verification_records ?? (x.email_verification && typeof x.email_verification === "object" ? [x.email_verification] : []);
  return {
    role_status: pick(rv.status, ROLE_STATUS, { verified: "confirmed", likely: "probable", outdated_role: "outdated", former: "outdated" }),
    role_source: str(rv.source, 500), role_checked_on: isoDate(rv.checked_on),
    email_type: pick(x.email_type, ["named", "role_based"] as const, { named_business: "named", personal_business: "named", role: "role_based", generic: "role_based", departmental: "role_based", role_based_business: "role_based" }),
    email_discovery: d ? {
      method: pick(d.method, DISCOVERY, { published: "published_source", website: "published_source", provider: "provider_lookup", pattern: "provider_pattern", inferred: "provider_pattern", client: "client_supplied" }),
      source_url: str(d.source_url, 1000), source_type: str(d.source_type, 120), discovered_on: isoDate(d.discovered_on),
      publication: pick(d.publication, PUBLICATION, { publicly_published: "published", public: "published", provider_inferred: "inferred", approved: "other_approved" }),
      excerpt: str(d.excerpt ?? d.source_excerpt, 1000), notes: str(d.notes, 1000),
      privacy_footer_type: (pick(d.privacy_footer_type, ["a", "b", "c"] as const, { type_a: "a", type_b: "b", type_c: "c", footer_a: "a", footer_b: "b", footer_c: "c" })?.toUpperCase() ?? null) as "A" | "B" | "C" | null,
    } : null,
    verifications: arr(verList).slice(0, 10).map((v) => normaliseVerification(obj(v))),
    eligibility: x.eligibility && typeof x.eligibility === "object" ? normaliseEligibility(obj(x.eligibility)) : null,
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
      notes: str(x.notes ?? x.relevance ?? x.decision_relevance, 2000),
      primary: x.primary === true || x.is_primary === true || str(x.role_type ?? x.contact_role, 20)?.toLowerCase() === "primary",
      ...contactV2(x),
    };
  });
  if (arr(r.contacts).length > 20) issues.push({ level: "warning", field: "contacts", message: "Only the first 20 contacts are kept." });
  p.sources = arr(r.sources).slice(0, 40).map((s) => {
    const x = typeof s === "string" ? { title: s } : obj(s);
    return {
      title: str(x.title, 400), publication: str(x.publication, 300), url: str(x.url, 1000),
      published_on: isoDate(x.published_on ?? x.date), accessed_on: isoDate(x.accessed_on),
      finding: str(x.finding), reliability: pick(x.reliability, RELIABILITIES, RELIABILITY_SYNONYMS),
      visibility: str(x.visibility, 20)?.toLowerCase() === "internal" ? "internal" : "client",
      related_kind: pick(obj(x.related_to).kind ?? x.related_kind, ["prospect", "contact", "verification", "eligibility", "criterion"] as const) ?? "prospect",
      related_ref: str(obj(x.related_to).contact ?? obj(x.related_to).criterion ?? x.related_ref, 300),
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
  const q = obj(r.qualification);
  p.qualification = { matches_target_profile: yes(q.matches_target_profile), reasoning: str(q.reasoning, 4000) };
  p.screening = typeof r.screening === "object" && r.screening !== null
    ? Object.entries(obj(r.screening)).slice(0, 10).map(([k, v]) => `${k.replace(/_/g, " ")}: ${str(v, 500) ?? "not stated"}`).join("\n").slice(0, 3000) || null
    : str(r.screening, 3000);
  return { prospect: p, issues };
}

function normaliseCandidate(raw: unknown, researchDate: string | null): ExcludedCandidate {
  const x = typeof raw === "string" ? { organisation: raw } : obj(raw);
  const catRaw = str(x.category ?? x.rejection_category ?? x.reason_code, 80);
  const score = num(x.score);
  const max = num(x.score_max ?? x.max);
  return {
    organisation: str(x.organisation ?? x.organization ?? x.name, 300), website: webUrl(str(x.website, 500)).url,
    project_name: str(x.project_name ?? x.project, 300), category: parseRejectionCategory(catRaw), category_raw: catRaw,
    explanation: str(x.explanation ?? x.reason, 2000), score: score === null || Number.isNaN(score) ? null : score,
    score_max: max === null || Number.isNaN(max) ? null : max, verification_outcome: str(x.verification_outcome, 200),
    eligibility_outcome: str(x.eligibility_outcome, 200), source: str(x.source ?? x.evidence, 1000),
    future_research_appropriate: yes(x.future_research_appropriate), revisit_on: isoDate(x.revisit_on),
    research_date: isoDate(x.research_date) ?? researchDate,
  };
}

function normaliseQc(raw: unknown): QcReport | null {
  if (!raw || typeof raw !== "object") return null;
  const x = obj(raw);
  const numbers: QcNumbers = {};
  for (const [k] of QC_FIELDS) {
    const v = num(x[k]);
    numbers[k] = v === null || Number.isNaN(v) || v < 0 ? null : v;
  }
  return { numbers, technical_limitations: str(x.technical_limitations, 3000), shortfall_reason: str(x.shortfall_reason, 3000), notes: str(x.notes, 3000) };
}

export interface ParsedResearch {
  prospects: ResearchProspect[];
  rowIssues: Issue[][];
  fileIssues: Issue[];
  researchDate: string | null;
  schemaVersion: "1" | "2.0";
  run: ResearchRun | null;
  qc: QcReport | null;
  candidates: ExcludedCandidate[];
}

/**
 * Parse pasted or uploaded JSON. Accepts the current contract (schema_version "2.0" with
 * accepted_prospects and internal_quality_control), version 1 files ({"schema": ..., "prospects": [...]}),
 * a bare array, or a single prospect.
 */
export function parseResearchJson(text: string): ParsedResearch {
  const fileIssues: Issue[] = [];
  const empty = (issue: Issue): ParsedResearch => ({ prospects: [], rowIssues: [], fileIssues: [issue], researchDate: null, schemaVersion: "1", run: null, qc: null, candidates: [] });
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, "").replace(/^```(?:json)?\s*|\s*```\s*$/g, ""));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid JSON";
    return empty({ level: "error", message: `This is not valid JSON: ${msg}` });
  }
  let list: unknown[];
  let researchDate: string | null = null;
  let schemaVersion: ParsedResearch["schemaVersion"] = "1";
  let run: ResearchRun | null = null;
  let qc: QcReport | null = null;
  let candidates: ExcludedCandidate[] = [];
  const d = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (Array.isArray(data)) list = data;
  else if (d && (Array.isArray(d.accepted_prospects) || d.schema_version !== undefined || d.schema === RESEARCH_SCHEMA_V2_ID)) {
    schemaVersion = "2.0";
    const ver = str(d.schema_version, 20);
    if (ver && ver !== RESEARCH_SCHEMA_VERSION) fileIssues.push({ level: "warning", message: `schema_version "${ver.slice(0, 20)}" is not ${RESEARCH_SCHEMA_VERSION}; fields were read where they match.` });
    if (!Array.isArray(d.accepted_prospects)) return empty({ level: "error", message: 'Expected an "accepted_prospects" list.' });
    list = d.accepted_prospects;
    const rr = obj(d.research_run);
    run = { external_run_id: str(rr.external_run_id, 200), research_date: isoDate(rr.research_date), prepared_by: str(rr.prepared_by, 200), illustrative: rr.illustrative === true };
    researchDate = run.research_date;
    if (!run.external_run_id) fileIssues.push({ level: "warning", message: "research_run.external_run_id is missing, so repeated imports of this run cannot be recognised by its identifier." });
    const iqc = obj(d.internal_quality_control);
    qc = normaliseQc(iqc.summary);
    candidates = arr(iqc.excluded_candidates).slice(0, 1000).map((c) => normaliseCandidate(c, researchDate));
    if (arr(iqc.excluded_candidates).length > 1000) fileIssues.push({ level: "warning", message: "Only the first 1,000 excluded candidates are kept." });
    for (const k of Object.keys(d)) if (!["schema", "schema_version", "research_run", "accepted_prospects", "internal_quality_control"].includes(k))
      fileIssues.push({ level: "info", message: `Unknown top-level field "${k.slice(0, 40)}" was ignored.` });
  } else if (d && Array.isArray(d.prospects)) {
    list = d.prospects as unknown[];
    researchDate = isoDate(d.research_date);
    if (d.schema && d.schema !== RESEARCH_SCHEMA_ID) fileIssues.push({ level: "warning", message: `Schema "${String(d.schema).slice(0, 40)}" is not ${RESEARCH_SCHEMA_ID}; fields were read where they match.` });
  } else if (d) list = [data];
  else return empty({ level: "error", message: 'Expected an object with an "accepted_prospects" list.' });
  if (list.length === 0 && candidates.length === 0) fileIssues.push({ level: "error", message: "The JSON contains no prospects." });
  if (list.length > 500) fileIssues.push({ level: "error", message: `The JSON contains ${list.length} prospects; import up to 500 at a time.` });
  const rows = list.slice(0, 500).map(normaliseProspect);
  return { prospects: rows.map((r) => r.prospect), rowIssues: rows.map((r) => r.issues), fileIssues, researchDate, schemaVersion, run, qc, candidates };
}

/** Obvious contradictions in an external QC report. Categories are not assumed to be mutually exclusive. */
export function qcFlags(qc: QcReport | null, acceptedSupplied: number, candidatesSupplied: number): string[] {
  if (!qc) return [];
  const n = qc.numbers;
  const out: string[] = [];
  const gt = (a: keyof QcNumbers, b: keyof QcNumbers, msg: string) => {
    if (n[a] != null && n[b] != null && n[a]! > n[b]!) out.push(msg);
  };
  gt("emails_verified", "emails_discovered", "More emails are reported as verified than were discovered.");
  gt("invalid_emails", "emails_discovered", "More invalid emails are reported than were discovered.");
  gt("catch_all_emails", "emails_discovered", "More catch-all emails are reported than were discovered.");
  gt("unknown_or_risky_emails", "emails_discovered", "More unknown or risky emails are reported than were discovered.");
  gt("relevant_organisations", "organisations_researched", "More relevant organisations are reported than were researched.");
  gt("final_accepted", "organisations_researched", "More prospects were accepted than organisations researched.");
  gt("organisations_excluded", "organisations_researched", "More organisations were excluded than researched.");
  if (n.final_accepted != null && n.final_accepted !== acceptedSupplied)
    out.push(`The report says ${n.final_accepted} accepted prospects, but the file contains ${acceptedSupplied}.`);
  if (n.organisations_excluded != null && candidatesSupplied > 0 && n.organisations_excluded !== candidatesSupplied)
    out.push(`The report says ${n.organisations_excluded} organisations were excluded, but ${candidatesSupplied} excluded candidates are listed.`);
  return out;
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
    // Version 1 files only: in 2.0 the verification records themselves are checked below.
    if (c.email && !c.verifications.length && (c.verification === null || c.verification === "unverified" || c.verification === "requires_verification"))
      warn(`contacts.${i}.email`, `Email for ${c.name ?? c.job_title} is not verified.`);
  }
  if (p.contacts.filter((c) => c.primary).length > 1) err("contacts", "More than one contact is marked primary.");
  const now = Date.now();
  for (const [i, c] of p.contacts.entries()) {
    const who = c.name ?? c.job_title ?? `Contact ${i + 1}`;
    if (webUrl(c.email_discovery?.source_url ?? null).bad) err(`contacts.${i}.email_discovery.source_url`, `${who}: email source link is not a valid web address.`);
    // The privacy footer type is derived from the recorded source, never taken from the file; a declared value is cross-checked.
    const declared = c.email_discovery?.privacy_footer_type ?? null;
    if (declared && c.email) {
      const f = `contacts.${i}.email_discovery.privacy_footer_type`;
      if (declared !== "A")
        warn(f, `${who}: footer type ${declared} is for historical records only and is not set by an import; ProdDock records it with the client's written approval.`);
      else if (deriveFooterType(c.email_discovery, domainOf(p.organisation.website)) !== "A")
        warn(f, `${who}: footer type A is declared, but the recorded source does not show the address published on the organisation's own website, so no footer type will be recorded.`);
    }
    if ((c.verifications.length || c.eligibility) && !c.email) err(`contacts.${i}`, `${who}: verification or eligibility is recorded but there is no email address.`);
    for (const [j, v] of c.verifications.entries()) {
      const f = `contacts.${i}.verifications.${j}`;
      if (v.status_raw && !v.status) err(f, `${who}: verification status "${v.status_raw.slice(0, 40)}" is not a supported value.`);
      if (v.verified_at_raw && !v.verified_at) err(f, `${who}: verification date "${v.verified_at_raw.slice(0, 40)}" is not a valid date or time.`);
      if (v.verified_at && Date.parse(v.verified_at) > now + 86_400_000) err(f, `${who}: verification date is in the future.`);
      if (webUrl(v.evidence_url).bad) err(f, `${who}: verification evidence link is not a valid web address.`);
      if (!v.status_raw && !v.provider_result) { err(f, `${who}: a verification record needs a status or the provider's result.`); continue; }
      const rec = reconcileVerification(v.status, v.provider_result);
      if (rec.warning) warn(f, `${who}: ${rec.warning}`);
      if (!v.provider || !v.provider_result || !v.verified_at)
        warn(f, `${who}: verification record is incomplete (${[!v.provider && "provider", !v.provider_result && "provider result", !v.verified_at && "verification date"].filter(Boolean).join(", ")} missing). It is kept but does not count as a successful verification.`);
    }
    const e = c.eligibility;
    if (e) {
      const f = `contacts.${i}.eligibility`;
      if (e.status_raw && !e.status) err(f, `${who}: eligibility status "${e.status_raw.slice(0, 40)}" is not a supported value.`);
      if (!e.status_raw) err(f, `${who}: the eligibility assessment has no status.`);
      for (const u of e.source_urls) if (webUrl(u).bad) err(f, `${who}: eligibility source "${u.slice(0, 60)}" is not a valid web address.`);
      if (e.assessed_on && Date.parse(e.assessed_on) > now + 86_400_000) err(f, `${who}: the eligibility assessment date is in the future.`);
      if (e.status === "eligible" && (!e.basis || !e.explanation || !e.assessed_on || !e.recipient_jurisdiction))
        warn(f, `${who}: the eligibility assessment is incomplete (jurisdiction, basis, explanation and date are required), so it will need review.`);
    }
    for (const [f, v] of [["email_source_notes", c.email_discovery?.notes ?? null], ["eligibility", c.eligibility?.explanation ?? null]] as const)
      if (looksLikeFormula(v)) err(`contacts.${i}.${f}`, `${who}: text looks like a spreadsheet formula.`);
  }
  for (const [i, s] of p.sources.entries())
    if (s.related_kind === "contact" && s.related_ref && !(Number(s.related_ref) >= 1 && Number(s.related_ref) <= p.contacts.length))
      warn(`sources.${i}.related_to`, `Source ${i + 1} refers to contact ${s.related_ref.slice(0, 20)}, which is not in this record; it is linked to the prospect instead.`);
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
