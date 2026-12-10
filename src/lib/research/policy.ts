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
  /**
   * Contact source and privacy controls (opt-in; off unless a campaign sets them).
   * official_website_source_only: only addresses published on the organisation's official website, with the exact
   * source URL, the original collection date and a privacy footer type (A, B or C) recorded.
   */
  official_website_source_only: boolean;
  /** Footer types the campaign accepts. Empty means A, B and C. B and C also need the client's written approval reference. */
  allowed_footer_types: FooterType[];
  /** No send-ready status until the privacy notice URL, sender identity, postal address, opt-out wording and footer text are set. */
  require_privacy_footer_config: boolean;
  /** No send-ready status until written client launch approval is recorded for the campaign. */
  require_launch_approval: boolean;
  /** Bookkeeping */
  adopted_on: string | null;
}

export type FooterType = "A" | "B" | "C";
export const FOOTER_TYPES: { type: FooterType; label: string }[] = [
  { type: "A", label: "A: published on the official website" },
  { type: "B", label: "B: historical provider discovery, later confirmed on the official website" },
  { type: "C", label: "C: historical job-posting discovery, later confirmed on the official website" },
];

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
  official_website_source_only: false,
  allowed_footer_types: [],
  require_privacy_footer_config: false,
  require_launch_approval: false,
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
const footerList = (v: unknown): FooterType[] =>
  [...new Set(list(v).map((x) => x.toUpperCase()).filter((x): x is FooterType => x === "A" || x === "B" || x === "C"))];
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
    official_website_source_only: bool(r.official_website_source_only, d.official_website_source_only),
    allowed_footer_types: footerList(r.allowed_footer_types),
    require_privacy_footer_config: bool(r.require_privacy_footer_config, d.require_privacy_footer_config),
    require_launch_approval: bool(r.require_launch_approval, d.require_launch_approval),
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
    official_website_source_only: on("official_website_source_only"),
    allowed_footer_types: (["A", "B", "C"] as FooterType[]).filter((f) => on(`footer_${f}`)).length === 3
      ? [] : (["A", "B", "C"] as FooterType[]).filter((f) => on(`footer_${f}`)),
    require_privacy_footer_config: on("require_privacy_footer_config"),
    require_launch_approval: on("require_launch_approval"),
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
  official_website_source_only: "Official-website-published addresses only (source URL, collection date, footer type)",
  allowed_footer_types: "Permitted privacy footer types",
  require_privacy_footer_config: "Privacy notice configuration required before send-ready",
  require_launch_approval: "Written client launch approval required before send-ready",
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
  if (p.official_website_source_only && p.allowed_footer_types.length === 0) gaps.push("All three privacy footer types (A, B, C) are permitted; restrict them if historical sources are not approved.");
  return gaps;
}

/** Bare domain from a URL or email address. Mirrors app.domain_of() in the database. */
export function domainOf(v: string | null | undefined): string | null {
  const s = (v ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^(.*@)?(www\.)?/, "").replace(/[/:?#].*$/, "");
  return s || null;
}

/**
 * The footer type an imported address takes from its recorded discovery. Historical types (B, C) are never
 * inferred: they need the client's written approval, recorded by an administrator.
 */
export function deriveFooterType(
  d: { method: string | null; publication: string | null; source_url: string | null; source_type: string | null } | null | undefined,
  /** The organisation's official website domain. When given (null = no website recorded), the source page must be on it. */
  orgDomain?: string | null,
): FooterType | null {
  if (!d || d.method !== "published_source" || d.publication !== "published") return null;
  if (!/^https?:\/\//i.test(d.source_url ?? "") || /job/i.test(d.source_type ?? "")) return null;
  if (orgDomain !== undefined && !onDomain(d.source_url, orgDomain)) return null;
  return "A";
}

/** Whether a web address is on the given domain or one of its subdomains. */
export function onDomain(url: string | null | undefined, domain: string | null): boolean {
  const host = domainOf(url);
  return !!host && !!domain && (host === domain || host.endsWith(`.${domain}`));
}

/** Why an address does not meet the official-website source rule. Mirrors app.source_block_reason(). */
export function sourceBlockReason(
  pol: Pick<QualificationPolicy, "official_website_source_only" | "allowed_footer_types">,
  orgDomain: string | null,
  c: { method: string | null; publication: string | null; source_url: string | null; discovered_on: string | null; footer_type: FooterType | null; historical_approval: string | null },
  today = new Date().toISOString().slice(0, 10),
): string | null {
  if (!pol.official_website_source_only) return null;
  const types = pol.allowed_footer_types.length ? pol.allowed_footer_types : (["A", "B", "C"] as FooterType[]);
  if (c.publication !== "published" || !["published_source", "provider_lookup"].includes(c.method ?? ""))
    return "Only addresses published on the organisation's official website are permitted; this address is not recorded as published there.";
  if (!c.source_url?.trim()) return "The exact official website page where this address is published is not recorded.";
  if (!/^https?:\/\//i.test(c.source_url)) return "The recorded source is not a web address on the organisation's official website.";
  if (!orgDomain) return "The organisation's official website is not recorded, so the address source cannot be confirmed as official.";
  const host = domainOf(c.source_url);
  if (host !== orgDomain && !(host ?? "").endsWith(`.${orgDomain}`)) return `The source page (${host}) is not on the organisation's official website (${orgDomain}).`;
  if (!c.discovered_on) return "The original collection date of this address is not recorded.";
  if (c.discovered_on > today) return "The recorded collection date is in the future.";
  if (!c.footer_type) return "The privacy footer type (A, B or C) for this address is not recorded.";
  if (!types.includes(c.footer_type)) return `Privacy footer type ${c.footer_type} is not permitted for this campaign.`;
  if (c.footer_type === "A" && c.method !== "published_source")
    return "Footer type A applies only to addresses found on the official website; record the historical source type (B or C).";
  if (c.footer_type !== "A" && (c.historical_approval ?? "").trim().length < 5)
    return `A historical (type ${c.footer_type}) address needs the client's written approval to retain it recorded.`;
  return null;
}
