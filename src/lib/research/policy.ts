/**
 * Qualification & Outreach Policy: stored per campaign in campaigns.settings.qualification_policy.
 *
 * New campaigns start with the ProdDock standard policy. Campaigns created before the policy existed keep
 * their earlier rules until an administrator adopts it (a versioned settings change), so live work is
 * never silently changed. The database (app.prospect_readiness) reads the same keys and is authoritative.
 */

export interface QualificationPolicy {
  /** Commercial qualification */
  require_selection_evidence: boolean;
  require_relevant_contact: boolean;
  /** Email policy */
  require_verification: boolean;
  /** Fixed: only a valid / deliverable result counts as a successful verification. */
  accepted_statuses: ["valid"];
  allow_role_based: boolean;
  require_published_email: boolean;
  allow_inferred_email: boolean;
  /** Maximum verification age in days. The standard policy uses 30; null means no freshness policy (shown as a gap). */
  verification_max_age_days: number | null;
  /** Empty means any provider. */
  approved_providers: string[];
  /** Outreach eligibility policy */
  sender_jurisdiction: string | null;
  recipient_jurisdictions: string[];
  campaign_restrictions: string | null;
  require_eligibility: boolean;
  require_eligibility_evidence: boolean;
  eligibility_max_age_days: number | null;
  /** Research geography: countries new research may come from (empty = any) and countries paused for new research. */
  permitted_countries: string[];
  paused_countries: string[];
  /** Bookkeeping */
  adopted_on: string | null;
}

export const POLICY_DEFAULTS: QualificationPolicy = {
  require_selection_evidence: true,
  require_relevant_contact: true,
  require_verification: true,
  accepted_statuses: ["valid"],
  allow_role_based: true,
  require_published_email: false,
  allow_inferred_email: true,
  verification_max_age_days: 30,
  approved_providers: [],
  sender_jurisdiction: null,
  recipient_jurisdictions: [],
  campaign_restrictions: null,
  require_eligibility: true,
  require_eligibility_evidence: true,
  eligibility_max_age_days: null,
  permitted_countries: [],
  paused_countries: [],
  adopted_on: null,
};

/** Country / jurisdiction comparison key. Mirrors app.norm_jurisdiction() in the database. */
export function normJurisdiction(v: string | null | undefined): string | null {
  const k = (v ?? "").trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
  if (!k) return null;
  const syn: Record<string, string> = {
    us: "united states", usa: "united states", "united states of america": "united states", "u s": "united states",
    uk: "united kingdom", gb: "united kingdom", "great britain": "united kingdom", ca: "canada", in: "india",
  };
  return syn[k] ?? k;
}

/** Why new research from this country is outside the campaign's geography. Mirrors app.geography_block_reason(). */
export function geographyBlockReason(pol: Pick<QualificationPolicy, "permitted_countries" | "paused_countries">, country: string | null): string | null {
  const c = normJurisdiction(country);
  if (c && pol.paused_countries.map(normJurisdiction).includes(c)) return `New research in ${country} is paused for this campaign.`;
  if (pol.permitted_countries.length) {
    if (!c) return "The organisation's country is not recorded; this campaign researches only specific countries.";
    if (!pol.permitted_countries.map(normJurisdiction).includes(c)) return `${country} is outside this campaign's research geography (${pol.permitted_countries.join(", ")}).`;
  }
  return null;
}

const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).slice(0, 30) : []);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 2000) : null);

/** The stored policy merged over the ProdDock defaults. Null when the campaign has not adopted a policy. */
export function effectivePolicy(settings: Record<string, unknown> | null | undefined): QualificationPolicy | null {
  const raw = settings?.qualification_policy;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return normalisePolicy(raw as Record<string, unknown>);
}

export function normalisePolicy(r: Record<string, unknown>): QualificationPolicy {
  const d = POLICY_DEFAULTS;
  return {
    require_selection_evidence: bool(r.require_selection_evidence, d.require_selection_evidence),
    require_relevant_contact: bool(r.require_relevant_contact, d.require_relevant_contact),
    require_verification: bool(r.require_verification, d.require_verification),
    accepted_statuses: ["valid"],
    allow_role_based: bool(r.allow_role_based, d.allow_role_based),
    require_published_email: bool(r.require_published_email, d.require_published_email),
    allow_inferred_email: bool(r.allow_inferred_email, d.allow_inferred_email),
    verification_max_age_days: numOrNull(r.verification_max_age_days),
    approved_providers: list(r.approved_providers),
    sender_jurisdiction: text(r.sender_jurisdiction),
    recipient_jurisdictions: list(r.recipient_jurisdictions),
    campaign_restrictions: text(r.campaign_restrictions),
    require_eligibility: bool(r.require_eligibility, d.require_eligibility),
    require_eligibility_evidence: bool(r.require_eligibility_evidence, d.require_eligibility_evidence),
    eligibility_max_age_days: numOrNull(r.eligibility_max_age_days),
    permitted_countries: list(r.permitted_countries),
    paused_countries: list(r.paused_countries),
    adopted_on: text(r.adopted_on),
  };
}

/** Read the policy section of the campaign form ("qp.*" fields). */
export function policyFromForm(fd: FormData, previous: QualificationPolicy | null): { policy: QualificationPolicy; error?: string } {
  const on = (k: string) => fd.get(`qp.${k}`) === "on";
  const days = (k: string): { v: number | null; error?: string } => {
    const raw = String(fd.get(`qp.${k}`) ?? "").trim();
    if (!raw) return { v: null };
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 3650) return { v: null, error: "Freshness and review periods must be a whole number of days between 1 and 3650, or left blank." };
    return { v: n };
  };
  const lines = (k: string) => String(fd.get(`qp.${k}`) ?? "").split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 30);
  const age = days("verification_max_age_days");
  if (age.error) return { policy: previous ?? POLICY_DEFAULTS, error: age.error };
  const eAge = days("eligibility_max_age_days");
  if (eAge.error) return { policy: previous ?? POLICY_DEFAULTS, error: eAge.error };
  const policy: QualificationPolicy = {
    require_selection_evidence: on("require_selection_evidence"),
    require_relevant_contact: on("require_relevant_contact"),
    require_verification: on("require_verification"),
    accepted_statuses: ["valid"],
    allow_role_based: on("allow_role_based"),
    require_published_email: on("require_published_email"),
    allow_inferred_email: on("allow_inferred_email"),
    verification_max_age_days: age.v,
    approved_providers: lines("approved_providers"),
    sender_jurisdiction: text(fd.get("qp.sender_jurisdiction")),
    recipient_jurisdictions: lines("recipient_jurisdictions"),
    campaign_restrictions: text(fd.get("qp.campaign_restrictions")),
    require_eligibility: on("require_eligibility"),
    require_eligibility_evidence: on("require_eligibility_evidence"),
    eligibility_max_age_days: eAge.v,
    permitted_countries: lines("permitted_countries"),
    paused_countries: lines("paused_countries"),
    adopted_on: previous?.adopted_on ?? new Date().toISOString().slice(0, 10),
  };
  if (policy.require_published_email && !policy.allow_inferred_email) {
    /* consistent: published only */
  }
  return { policy };
}

/** Labels for the version history when policy keys change. */
export const POLICY_LABELS: Record<keyof QualificationPolicy, string> = {
  require_selection_evidence: "Evidence-backed selection reason required",
  require_relevant_contact: "Relevant business contact required",
  require_verification: "Successful external verification required",
  accepted_statuses: "Accepted verification statuses",
  allow_role_based: "Role-based business addresses permitted",
  require_published_email: "Publicly published business email required",
  allow_inferred_email: "Inferred business email permitted",
  verification_max_age_days: "Verification freshness (days)",
  approved_providers: "Approved verification providers",
  sender_jurisdiction: "Sender jurisdiction",
  recipient_jurisdictions: "Target recipient jurisdictions",
  campaign_restrictions: "Campaign-specific restrictions",
  require_eligibility: "Documented eligibility assessment required",
  require_eligibility_evidence: "Supporting eligibility evidence required",
  eligibility_max_age_days: "Eligibility review period (days)",
  permitted_countries: "Research geography: permitted countries",
  paused_countries: "Research geography: paused countries",
  adopted_on: "Policy adopted",
};

export function policyChanges(a: QualificationPolicy | null, b: QualificationPolicy | null): string[] {
  if (!a && !b) return [];
  if (!a && b) return ["Qualification & Outreach Policy adopted"];
  if (a && !b) return ["Qualification & Outreach Policy removed"];
  return (Object.keys(POLICY_LABELS) as (keyof QualificationPolicy)[])
    .filter((k) => k !== "adopted_on" && JSON.stringify(a![k]) !== JSON.stringify(b![k]))
    .map((k) => `Policy: ${POLICY_LABELS[k]}`);
}

/** Configuration gaps worth showing on the campaign page. Nothing is invented to fill them. */
export function policyGaps(p: QualificationPolicy | null, hasThreshold: boolean): string[] {
  if (!p) return ["The Qualification & Outreach Policy has not been adopted. Earlier rules still apply to this campaign."];
  const gaps: string[] = [];
  if (!hasThreshold) gaps.push("No qualification threshold: set a scorecard threshold or a minimum qualification score.");
  if (p.require_verification && p.verification_max_age_days === null) gaps.push("No verification freshness period is set, so verification age is not checked.");
  if (p.require_eligibility && !p.sender_jurisdiction) gaps.push("Sender jurisdiction is not recorded.");
  if (p.require_eligibility && p.recipient_jurisdictions.length === 0) gaps.push("Target recipient jurisdictions are not recorded.");
  return gaps;
}
