/**
 * External email verification and outreach eligibility vocabulary.
 *
 * The CRM records results produced by external providers and the external research process. It never
 * verifies an address or decides legal eligibility itself, and it never upgrades an unrecognised result
 * to "valid".
 */

export const VERIFICATION_STATUSES = [
  "valid", "invalid", "catch_all", "unknown", "risky", "disposable", "spam_trap", "abuse",
  "unverified", "verification_unavailable", "requires_reverification",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const VERIFICATION_LABEL: Record<VerificationStatus, string> = {
  valid: "Valid / deliverable",
  invalid: "Invalid / undeliverable",
  catch_all: "Catch-all / accept-all",
  unknown: "Unknown",
  risky: "Risky",
  disposable: "Disposable",
  spam_trap: "Spam trap",
  abuse: "Abuse",
  unverified: "Unverified",
  verification_unavailable: "Verification unavailable",
  requires_reverification: "Requires reverification",
};

export const ELIGIBILITY_STATUSES = ["not_assessed", "eligible", "conditional", "requires_review", "ineligible", "suppressed"] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];
export const ELIGIBILITY_LABEL: Record<EligibilityStatus, string> = {
  not_assessed: "Not assessed",
  eligible: "Eligible under documented assessment",
  conditional: "Conditional — requirements outstanding",
  requires_review: "Requires review",
  ineligible: "Ineligible",
  suppressed: "Suppressed / do not contact",
};

/**
 * Provider results we recognise, mapped to the normalised status they mean. Keys are lower-case with
 * spaces and hyphens folded to underscores. Anything not listed is "unrecognised".
 */
const PROVIDER_RESULTS: Record<string, VerificationStatus> = {
  valid: "valid", deliverable: "valid", ok: "valid", safe: "valid",
  invalid: "invalid", undeliverable: "invalid", bounce: "invalid", hard_bounce: "invalid", rejected: "invalid", bad: "invalid", mailbox_not_found: "invalid",
  catch_all: "catch_all", catchall: "catch_all", accept_all: "catch_all", acceptall: "catch_all", accept_all_unverifiable: "catch_all",
  unknown: "unknown", unverifiable: "unknown", unknown_error: "unknown",
  risky: "risky", accept_with_risk: "risky", do_not_mail: "risky", role: "risky",
  disposable: "disposable", temporary: "disposable",
  spamtrap: "spam_trap", spam_trap: "spam_trap",
  abuse: "abuse", complainer: "abuse",
  unverified: "unverified", not_verified: "unverified",
  unavailable: "verification_unavailable", verification_unavailable: "verification_unavailable", error: "verification_unavailable", timeout: "verification_unavailable",
  // Apollo.io Email Validation: "validated" = the validator confirmed the mailbox accepts mail. "not_validated"
  // also covers catch-all domains and checks with no verdict, so it is never valid (see AMBIGUOUS_RESULTS).
  validated: "valid", not_validated: "unknown",
  // Apollo.io's stored contact statuses are database labels with no check date, not a verification check.
  // "likely to engage", "extrapolated" and "guessed" never count; Apollo's stored "verified" is deliberately
  // left unrecognised so it can never be recorded as valid (record an Email Validation result instead).
  likely_to_engage: "unverified", extrapolated: "unverified", guessed: "unverified",
  update_required: "requires_reverification",
};

/**
 * Results that do not say which non-deliverable outcome occurred (Apollo's "not_validated" covers catch-all,
 * undeliverable and no-verdict checks). Any non-valid status is accepted with them without a mismatch warning.
 */
const AMBIGUOUS_RESULTS = new Set(["not_validated"]);

const key = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");

export function providerResultMeaning(result: string | null): VerificationStatus | null {
  if (!result) return null;
  return PROVIDER_RESULTS[key(result)] ?? null;
}

export function parseVerificationStatus(v: unknown): VerificationStatus | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const k = key(v);
  if ((VERIFICATION_STATUSES as readonly string[]).includes(k)) return k as VerificationStatus;
  if (k === "deliverable") return "valid";
  if (k === "undeliverable") return "invalid";
  if (k === "accept_all" || k === "catchall") return "catch_all";
  if (k === "unavailable") return "verification_unavailable";
  if (k === "spamtrap") return "spam_trap";
  return null;
}

export function parseEligibilityStatus(v: unknown): EligibilityStatus | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const k = key(v);
  if ((ELIGIBILITY_STATUSES as readonly string[]).includes(k)) return k as EligibilityStatus;
  const syn: Record<string, EligibilityStatus> = {
    eligible_under_documented_assessment: "eligible", documented_eligible: "eligible",
    conditional_requirements_outstanding: "conditional", review: "requires_review", review_required: "requires_review",
    do_not_contact: "suppressed", not_eligible: "ineligible",
  };
  return syn[k] ?? null;
}

/**
 * Decide the status to record for an imported verification. The supplied status must be a supported
 * value. A "valid" status is only kept when the provider's own result is recognised as deliverable;
 * otherwise it is recorded as unknown, with a warning, so it never counts as successful.
 */
export function reconcileVerification(status: VerificationStatus | null, providerResult: string | null): { status: VerificationStatus; warning?: string; error?: string } {
  const meaning = providerResultMeaning(providerResult);
  if (!status && !meaning) {
    return { status: "unverified", error: providerResult ? `Provider result "${providerResult.slice(0, 60)}" is not recognised and no supported status was given.` : "Verification status is missing or not a supported value." };
  }
  const s = status ?? meaning!;
  if (s === "valid" && meaning !== "valid") {
    return {
      status: "unknown",
      warning: providerResult
        ? `Provider result "${providerResult.slice(0, 60)}" is not a recognised deliverable result, so the verification is recorded as Unknown, not Valid.`
        : "No provider result was given, so the verification is recorded as Unknown, not Valid.",
    };
  }
  const ambiguous = !!providerResult && AMBIGUOUS_RESULTS.has(key(providerResult));
  if (meaning && meaning !== s && !ambiguous && !(s === "requires_reverification" || s === "unverified")) {
    return { status: s, warning: `Provider result "${providerResult!.slice(0, 60)}" usually means ${VERIFICATION_LABEL[meaning]}, but the record says ${VERIFICATION_LABEL[s]}. Check the record.` };
  }
  return { status: s };
}

/**
 * How to record results from providers whose wording needs care. Shown in the research instructions and the
 * campaign context export. Whether a provider counts at all is each campaign's "approved_providers" setting.
 */
export const PROVIDER_RECORDING_NOTES: readonly string[] = [
  "Apollo.io: only an Apollo Email Validation check is a verification. Record \"provider\": \"Apollo.io\" and the validation_status word for word as \"provider_result\" (\"validated\" or \"not_validated\"). Only \"validated\" may be recorded as \"valid\". Record \"not_validated\" as \"unknown\", or as \"catch_all\" (with \"catch_all\": true) or \"invalid\" only when Apollo says so; it never counts. \"verified_at\" is when the validation ran, as an ISO 8601 date-time where Apollo gives one; \"provider_reference\" is Apollo's request id and that address's record id, as \"request_id:record_id\"; put the validator Apollo names in \"provider_details\" as {\"validator\": \"…\"}. A bulk validation is still recorded once per address, each with its own record id.",
  "Apollo.io search and enrichment results, including Apollo's stored email status (\"verified\", \"unverified\", \"likely to engage\", \"unavailable\"), are discovery data, not verification: never record them in \"verifications\" as valid. An address found through Apollo is \"email_discovery\" method \"provider_lookup\"; where the campaign requires official-website sources or published addresses, the address must still be found on the organisation's own website and recorded as \"published_source\" with that page.",
];

export const READINESS_STATES = [
  "research_incomplete", "qualification_failed", "contact_unavailable", "verification_failed", "verification_incomplete",
  "eligibility_review_required", "duplicate_or_excluded", "qualified_for_client_review", "awaiting_client_approval",
  "awaiting_draft_approval", "approved_ready_for_outreach", "reverification_required", "outreach_blocked",
] as const;
export type ReadinessState = (typeof READINESS_STATES)[number];

export const READINESS_LABEL: Record<ReadinessState, string> = {
  research_incomplete: "Research incomplete",
  qualification_failed: "Qualification failed",
  contact_unavailable: "Contact unavailable",
  verification_failed: "Verification failed",
  verification_incomplete: "Verification incomplete",
  eligibility_review_required: "Eligibility review required",
  duplicate_or_excluded: "Duplicate or excluded",
  qualified_for_client_review: "Qualified for client review",
  awaiting_client_approval: "Awaiting client approval",
  awaiting_draft_approval: "Awaiting draft approval",
  approved_ready_for_outreach: "Approved and ready for outreach",
  reverification_required: "Reverification required",
  outreach_blocked: "Outreach blocked",
};

export const READINESS_TONE: Record<ReadinessState, "positive" | "caution" | "negative" | "muted" | "info"> = {
  research_incomplete: "caution",
  qualification_failed: "negative",
  contact_unavailable: "negative",
  verification_failed: "negative",
  verification_incomplete: "caution",
  eligibility_review_required: "caution",
  duplicate_or_excluded: "negative",
  qualified_for_client_review: "positive",
  awaiting_client_approval: "info",
  awaiting_draft_approval: "info",
  approved_ready_for_outreach: "positive",
  reverification_required: "caution",
  outreach_blocked: "negative",
};

export interface Readiness {
  enforced: boolean;
  state: ReadinessState;
  reason: string | null;
  publish_ok: boolean;
  outreach_ok: boolean;
  contact_id: string | null;
  email: string | null;
  verification_id: string | null;
  eligibility_id: string | null;
  threshold: number | null;
  /** Conditions recorded on the qualifying eligibility assessment, to observe when sending. */
  conditions?: string | null;
  flags: ("legacy_record" | "verification_not_documented" | "eligibility_not_recorded")[];
}

export const FLAG_LABEL: Record<Readiness["flags"][number], string> = {
  legacy_record: "Legacy research record",
  verification_not_documented: "External verification not documented",
  eligibility_not_recorded: "Eligibility assessment not recorded",
};

export const REJECTION_CATEGORIES = [
  "below_threshold", "no_evidence", "no_decision_maker", "no_usable_email", "invalid_email", "catch_all_email",
  "verification_unavailable", "eligibility_unresolved", "ineligible", "existing_client", "duplicate",
  "restricted_competitor", "suppressed_contact", "other",
] as const;
export type RejectionCategory = (typeof REJECTION_CATEGORIES)[number];
export const REJECTION_LABEL: Record<RejectionCategory, string> = {
  below_threshold: "Below commercial threshold",
  no_evidence: "No evidence-backed opportunity",
  no_decision_maker: "No suitable decision-maker",
  no_usable_email: "No usable business email",
  invalid_email: "Invalid email",
  catch_all_email: "Catch-all email",
  verification_unavailable: "Verification unavailable",
  eligibility_unresolved: "Outreach eligibility unresolved",
  ineligible: "Outreach ineligible",
  existing_client: "Existing client",
  duplicate: "Duplicate organisation",
  restricted_competitor: "Restricted competitor",
  suppressed_contact: "Suppressed contact",
  other: "Other",
};
/** Categories that are not temporary research failures. A revisit date never makes them eligible. */
export const PERMANENT_REJECTIONS: RejectionCategory[] = ["existing_client", "restricted_competitor", "suppressed_contact"];

export function parseRejectionCategory(v: unknown): RejectionCategory | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const k = key(v);
  if ((REJECTION_CATEGORIES as readonly string[]).includes(k)) return k as RejectionCategory;
  const syn: Record<string, RejectionCategory> = {
    below_commercial_threshold: "below_threshold", low_score: "below_threshold", no_evidence_backed_opportunity: "no_evidence",
    no_suitable_decision_maker: "no_decision_maker", no_contact: "no_decision_maker", no_email: "no_usable_email",
    no_usable_business_email: "no_usable_email", catch_all: "catch_all_email", outreach_eligibility_unresolved: "eligibility_unresolved",
    outreach_ineligible: "ineligible", duplicate_organisation: "duplicate", competitor: "restricted_competitor", suppressed: "suppressed_contact",
    opt_out: "suppressed_contact",
  };
  return syn[k] ?? null;
}
