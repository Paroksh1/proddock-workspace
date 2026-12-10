/**
 * Import preview: the acceptance check applied to a research record before it is imported.
 *
 * This mirrors app.prospect_readiness() in the database so the administrator sees problems before
 * importing. The database check is authoritative: it runs again when the batch is published.
 */
import { webUrl, type ResearchContact, type ResearchProspect, type TemplateInfo } from "./format";
import type { QualificationPolicy } from "./policy";
import { POLICY_DEFAULTS, deriveFooterType, domainOf, geographyBlockReason, normJurisdiction, sourceBlockReason } from "./policy";
import { providerResultMeaning, reconcileVerification, type ReadinessState, type VerificationStatus } from "./verification";

export interface ContactCheck {
  ok: boolean;
  code: ReadinessState | "ok";
  reason: string | null;
  verification: VerificationStatus | null;
  verificationComplete: boolean;
}

export interface PreviewReadiness {
  state: ReadinessState;
  reason: string | null;
  /** Commercial qualification (score against the threshold, target profile, evidence). */
  commercial: "qualified" | "below_threshold" | "unscored" | "no_threshold" | "not_matching" | "incomplete" | "outside_geography";
  /** At least one contact with a complete, valid external verification that the policy accepts. */
  deliverable: boolean;
  /** The qualifying address (or the primary) has a complete documented eligibility assessment. */
  eligibilityDocumented: boolean;
  /** Index of the contact that satisfies every condition, if any. */
  contactIndex: number | null;
  /** Gate A, before duplicate / exclusion checks (those come from the server). */
  accepted: boolean;
}

function latest(c: ResearchContact) {
  return [...c.verifications].sort((a, b) => (Date.parse(b.verified_at ?? "") || 0) - (Date.parse(a.verified_at ?? "") || 0))[0] ?? null;
}

/**
 * One researched contact against the policy. orgDomain is the organisation's official website domain, used by the
 * official-website source rule (mirrors app.contact_readiness, which applies that rule after its own checks).
 */
export function checkContact(c: ResearchContact, pol: QualificationPolicy, now = Date.now(), orgDomain: string | null = null): ContactCheck {
  const core = checkContactCore(c, pol, now);
  if (!c.email || core.code === "outreach_blocked") return core;
  const d = c.email_discovery;
  const src = sourceBlockReason(pol, orgDomain, {
    method: d?.method ?? null, publication: d?.publication ?? null, source_url: d?.source_url ?? null, discovered_on: d?.discovered_on ?? null,
    footer_type: deriveFooterType(d, orgDomain), historical_approval: null,
  }, new Date(now).toISOString().slice(0, 10));
  return src ? { ...core, ok: false, code: "contact_unavailable", reason: src } : core;
}

function checkContactCore(c: ResearchContact, pol: QualificationPolicy, now: number): ContactCheck {
  const fail = (code: ReadinessState, reason: string, verification: VerificationStatus | null = null, complete = false): ContactCheck =>
    ({ ok: false, code, reason, verification, verificationComplete: complete });
  if (!c.email) return fail("contact_unavailable", "No business email address.");
  if (c.role_status === "outdated") return fail("contact_unavailable", "The contact's role is no longer current.");
  if (pol.require_relevant_contact && c.role_status !== "confirmed")
    return fail("contact_unavailable", `The contact's current role is not confirmed (recorded as ${c.role_status ?? "not checked"}).`);
  if (pol.require_relevant_contact && (!c.role_source || !c.role_checked_on))
    return fail("contact_unavailable", "The contact's role confirmation has no source and date recorded.");
  const d = c.email_discovery;
  if (!d?.method || !(d.source_url || d.source_type || d.excerpt))
    return fail("contact_unavailable", "How this email address was obtained is not recorded (discovery method and source).");
  if (c.email_type === "role_based" && !pol.allow_role_based) return fail("contact_unavailable", "Role-based addresses are not permitted.");
  const pub = c.email_discovery?.publication ?? null;
  if (pol.require_published_email && pub !== "published")
    return fail("contact_unavailable", pub === "inferred" ? "Inferred address; a publicly published address is required." : "A publicly published address is required; no publication source is recorded.");
  if (!pol.allow_inferred_email && pub === "inferred") return fail("contact_unavailable", "Inferred addresses are not permitted.");

  const v = latest(c);
  let status: VerificationStatus | null = null;
  let complete = false;
  if (v) {
    status = v.status || v.provider_result ? reconcileVerification(v.status, v.provider_result).status : null;
    complete = !!(v.provider && v.provider_result && v.verified_at);
  }
  if (pol.require_verification) {
    if (!v || (!v.status && !v.provider_result)) return fail("verification_incomplete", "External verification not documented.");
    if (!complete) return fail("verification_incomplete", "Verification record is incomplete.", status, false);
    if (!v!.provider_reference && !v!.evidence && !v!.evidence_url)
      return fail("verification_incomplete", "The verification record has no supporting evidence (provider reference, evidence note or link).", status, false);
    if (status === "requires_reverification") return fail("reverification_required", "Reverification requested.", status, true);
    if (status === "unverified") return fail("verification_incomplete", "Recorded as unverified.", status, true);
    if (status !== "valid") return fail("verification_failed", `Verification result: ${String(status).replace(/_/g, " ")}.`, status, true);
    // A "valid" status must agree with everything else the provider reported (mirrors app.contact_readiness).
    const adverse = (x: string | null | undefined) => { const m = providerResultMeaning(x ?? null); return m !== null && m !== "valid"; };
    if (providerResultMeaning(v.provider_result) !== "valid") return fail("verification_failed", `Provider result "${v.provider_result}" does not mean deliverable.`, status, true);
    if (v.catch_all) return fail("verification_failed", "The provider reported catch-all / accept-all.", status, true);
    if (adverse(v.mailbox_status)) return fail("verification_failed", `Mailbox reported as "${v.mailbox_status}".`, status, true);
    if (adverse(v.domain_status)) return fail("verification_failed", `Domain reported as "${v.domain_status}".`, status, true);
    const roleFlag = (r: string) => ["role", "role_account", "role_based"].includes(r.trim().toLowerCase().replace(/[\s-]+/g, "_"));
    const flag = v.risk_indicators.find((r) => adverse(r) && !(roleFlag(r) && pol.allow_role_based));
    if (flag) return fail("verification_failed", `The provider flagged "${flag}".`, status, true);
    if (pol.approved_providers.length && !pol.approved_providers.map((x) => x.toLowerCase()).includes((v.provider ?? "").toLowerCase()))
      return fail("verification_failed", `${v.provider} is not an approved provider.`, status, true);
    if (pol.verification_max_age_days && Date.parse(v.verified_at!) < now - pol.verification_max_age_days * 86_400_000)
      return fail("reverification_required", `Verification older than ${pol.verification_max_age_days} days.`, status, true);
  }
  if (pol.require_eligibility) {
    const e = c.eligibility;
    if (!e || !e.status || e.status === "not_assessed") return fail("eligibility_review_required", "Eligibility assessment not recorded.", status, complete);
    if (e.assessed_on && Date.parse(e.assessed_on) > now + 86_400_000)
      return fail("eligibility_review_required", "The eligibility assessment is dated in the future.", status, complete);
    if (e.status === "ineligible" || e.status === "suppressed") return fail("outreach_blocked", e.status === "ineligible" ? "Assessed as ineligible." : "Assessed as suppressed / do not contact.", status, complete);
    if (e.status !== "eligible") return fail("eligibility_review_required", `Eligibility is ${e.status.replace(/_/g, " ")}.`, status, complete);
    if (e.human_review_required || e.unresolved_concerns) return fail("eligibility_review_required", "Eligibility has unresolved concerns.", status, complete);
    if (!e.basis || !e.explanation || !e.assessed_on || !e.recipient_jurisdiction) return fail("eligibility_review_required", "Eligibility assessment is incomplete.", status, complete);
    if (pol.recipient_jurisdictions.length && !pol.recipient_jurisdictions.map(normJurisdiction).includes(normJurisdiction(e.recipient_jurisdiction)))
      return fail("eligibility_review_required", `Recipient jurisdiction ${e.recipient_jurisdiction} is not one this campaign permits.`, status, complete);
    if (pol.sender_jurisdiction && normJurisdiction(e.sender_jurisdiction) !== normJurisdiction(pol.sender_jurisdiction))
      return fail("eligibility_review_required", `The assessment's sender jurisdiction (${e.sender_jurisdiction ?? "not recorded"}) does not match the campaign's (${pol.sender_jurisdiction}).`, status, complete);
    if (pol.require_eligibility_evidence && e.source_urls.length === 0 && !e.evidence) return fail("eligibility_review_required", "Eligibility has no supporting evidence (add a source link).", status, complete);
    const today = new Date(now).toISOString().slice(0, 10);
    if (e.review_by && e.review_by < today) return fail("eligibility_review_required", "Eligibility review date has passed.", status, complete);
    if (pol.eligibility_max_age_days && Date.parse(e.assessed_on) < now - pol.eligibility_max_age_days * 86_400_000)
      return fail("eligibility_review_required", `Eligibility older than ${pol.eligibility_max_age_days} days.`, status, complete);
  }
  return { ok: true, code: "ok", reason: null, verification: status, verificationComplete: complete };
}

/**
 * policy null = the campaign has not adopted the policy: the standard policy is applied for information
 * and "accepted" reflects it, but the import is not restricted by it.
 */
export function previewReadiness(p: ResearchProspect, policy: QualificationPolicy | null, template: TemplateInfo | null, minScore: number | null, now = Date.now()): PreviewReadiness {
  const pol = policy ?? POLICY_DEFAULTS;
  let commercial: PreviewReadiness["commercial"] = "qualified";
  let state: ReadinessState | null = null;
  let reason: string | null = null;
  const total = p.score?.total ?? null;
  const ownScale = p.score?.max != null && template && p.score.max !== template.max_score;
  const threshold = template && !ownScale ? template.threshold : minScore;
  const hasEvidence = p.sources.some((s) => s.title || webUrl(s.url).url);
  const geo = geographyBlockReason(pol, p.organisation.country);
  if (geo) {
    commercial = "outside_geography"; state = "qualification_failed"; reason = geo;
  } else if (pol.require_selection_evidence && (!p.opportunity.why_selected || !hasEvidence)) {
    commercial = "incomplete"; state = "research_incomplete"; reason = "An evidence-backed reason for selection is required.";
  } else if (p.qualification.matches_target_profile === false) {
    commercial = "not_matching"; state = "qualification_failed"; reason = "Does not match the target customer profile.";
  } else if (p.qualification.matches_target_profile === null && policy) {
    commercial = "incomplete"; state = "research_incomplete"; reason = "Target profile match is not recorded.";
  } else if (total === null || Number.isNaN(total)) {
    commercial = "unscored"; state = "qualification_failed"; reason = "Not scored.";
  } else if (threshold === null) {
    commercial = "no_threshold"; state = "qualification_failed"; reason = "No qualification threshold is set for this campaign.";
  } else if (total < threshold) {
    commercial = "below_threshold"; state = "qualification_failed"; reason = `Score ${total} is below the threshold of ${threshold}.`;
  }

  const order = p.contacts.map((c, i) => ({ c, i })).sort((a, b) => Number(b.c.primary) - Number(a.c.primary));
  const orgDomain = domainOf(p.organisation.website);
  const checks = order.map(({ c, i }) => ({ i, r: checkContact(c, pol, now, orgDomain) }));
  const good = checks.find((x) => x.r.ok) ?? null;
  const firstFail = checks.find((x) => !x.r.ok && p.contacts[x.i]!.email) ?? null;
  const deliverable = checks.some((x) => x.r.verification === "valid" && x.r.verificationComplete);
  const focus = good ?? firstFail;
  const fc = focus ? p.contacts[focus.i]! : null;
  const e = fc?.eligibility;
  const eligibilityDocumented = !!good || (!!e && e.status === "eligible" && !!e.basis && !!e.explanation && !!e.assessed_on && !!e.recipient_jurisdiction);
  if (!state && !good) {
    if (!p.contacts.some((c) => c.email)) { state = "contact_unavailable"; reason = "No relevant business contact with an email address."; }
    else { state = firstFail!.r.code as ReadinessState; reason = firstFail!.r.reason; }
  }
  return { state: state ?? "qualified_for_client_review", reason, commercial, deliverable, eligibilityDocumented, contactIndex: good?.i ?? null, accepted: !state };
}
