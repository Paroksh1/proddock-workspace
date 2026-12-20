/**
 * The research output kit: JSON Schema, an example file and reusable instructions for the external
 * research environment. Served from the Import Research page and /api/research-kit; documented in
 * docs/RESEARCH-FORMAT.md. Version 2.0 is the canonical contract; version 1 files are still accepted.
 */
import { QC_FIELDS, RESEARCH_SCHEMA_ID, RESEARCH_SCHEMA_V2_ID, RESEARCH_SCHEMA_VERSION } from "./format";
import { ELIGIBILITY_STATUSES, PROVIDER_RECORDING_NOTES, REJECTION_CATEGORIES, VERIFICATION_STATUSES } from "./verification";
import type { QualificationPolicy } from "./policy";

const text = (description: string, maxLength = 8000) => ({ type: ["string", "null"], maxLength, description });
const level = (description: string) => ({ type: ["string", "null"], enum: ["high", "medium", "low", null], description });

export const RESEARCH_JSON_SCHEMA_V1 = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: RESEARCH_SCHEMA_ID,
  title: "ProdDock researched prospects",
  type: "object",
  required: ["schema", "prospects"],
  additionalProperties: false,
  properties: {
    schema: { const: RESEARCH_SCHEMA_ID },
    research_date: { type: ["string", "null"], format: "date", description: "YYYY-MM-DD, the day the research was done." },
    prospects: {
      type: "array",
      minItems: 1,
      maxItems: 500,
      items: {
        type: "object",
        required: ["organisation"],
        additionalProperties: false,
        properties: {
          ref: text("Your own stable reference for this record, e.g. GS-2026-12-08-01. Optional.", 120),
          organisation: {
            type: "object",
            required: ["name"],
            additionalProperties: false,
            properties: {
              name: { type: "string", minLength: 1, maxLength: 300, description: "Legal or trading name of the organisation." },
              website: text("Official website, e.g. https://example.com. Null if not found.", 500),
              industry: text("e.g. Real estate development.", 200),
              category: text("Organisation category, e.g. Private members' club.", 200),
              country: text("Country.", 120),
              region: text("State or region.", 120),
              city: text("City.", 120),
              address: text("Address or more precise location, e.g. Sector 88A, Gurugram.", 500),
              description: text("One or two sentences about the organisation."),
              parent_company: text("Parent or group company, if any.", 300),
            },
          },
          opportunity: {
            type: "object",
            additionalProperties: false,
            properties: {
              project_name: text("Specific project, development or facility, e.g. Club Elixir.", 300),
              details: text("What the project or opportunity is, from the sources."),
              why_selected: text("Why this organisation fits the client's services."),
              why_now: text("Why the timing is relevant now."),
              relevant_service: text("Which of the client's services is relevant.", 1000),
              business_requirement: text("The likely requirement or need."),
              project_stage: text("e.g. Proposed, under construction, operating.", 500),
              timeframe: text("e.g. Completion planned for 2032.", 500),
              commercial_opportunity: text("Size or nature of the commercial opportunity, if known."),
              risks: text("Risks and uncertainties."),
              competitor_relationship: text("Any known competitor or existing supplier relationship."),
              needs_verification: text("What must be confirmed before outreach."),
            },
          },
          outreach: {
            type: "object",
            additionalProperties: false,
            properties: {
              suggested_approach: text("Recommended opening approach for the first email."),
              positioning: text("How to position the client."),
              personalisation_angle: text("Specific detail to personalise the message."),
              value_proposition: text("The value to this prospect."),
              suggested_next_action: text("The next step to propose.", 1000),
              objections: text("Likely objections."),
            },
          },
          contacts: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: text("Person's full name. Null if only a role is known.", 200),
                job_title: text("Job title or role. Required when name is null.", 200),
                department: text("Department or team.", 200),
                email: { type: ["string", "null"], format: "email", maxLength: 254, description: "Business email ONLY if published in a source. Never guessed or constructed." },
                verification: { type: ["string", "null"], enum: ["verified_externally", "unverified", "role_based", "email_unavailable", "requires_verification", null], description: "Email status. email_unavailable when no email was found." },
                profile_url: text("Public profile link, if found.", 500),
                phone: text("Business phone, if published.", 60),
                source: text("Where the contact was found.", 500),
                notes: text("Why this contact is relevant, or who else to approach.", 2000),
                primary: { type: "boolean", description: "True for the main contact (at most one)." },
              },
            },
          },
          sources: {
            type: "array",
            maxItems: 40,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                title: text("Article or page title.", 400),
                publication: text("Publisher, e.g. The Realty Today.", 300),
                url: text("Link to the source.", 1000),
                published_on: { type: ["string", "null"], format: "date", description: "YYYY-MM-DD." },
                accessed_on: { type: ["string", "null"], format: "date", description: "YYYY-MM-DD." },
                finding: text("What this source establishes."),
                reliability: { type: ["string", "null"], enum: ["primary_source", "reputable_media", "secondary", "unverified", "not_assessed", null] },
              },
            },
          },
          findings: {
            type: "array",
            maxItems: 40,
            items: {
              type: "object",
              required: ["statement", "basis"],
              additionalProperties: false,
              properties: {
                statement: { type: "string", maxLength: 2000 },
                basis: { enum: ["confirmed", "reported", "hypothesis"], description: "confirmed = stated by the organisation; reported = from media; hypothesis = your inference." },
                source: text("Source title for this finding.", 300),
              },
            },
          },
          score: {
            type: ["object", "null"],
            additionalProperties: false,
            properties: {
              total: { type: ["number", "null"], description: "Overall fit score." },
              max: { type: ["number", "null"], description: "Maximum possible score." },
              breakdown: {
                type: "array",
                description: "Only criteria you actually assessed. Use the campaign scorecard's exact criterion names.",
                items: {
                  type: "object",
                  required: ["criterion", "status"],
                  additionalProperties: false,
                  properties: {
                    criterion: { type: "string", maxLength: 300 },
                    points: { type: ["number", "null"] },
                    status: { enum: ["awarded", "not_awarded", "unverified"] },
                    justification: text("Why.", 1000),
                  },
                },
              },
              note: text("Anything about how the score was reached.", 1000),
            },
          },
          priority: level("Outreach priority."),
          confidence: level("Research confidence: how sure you are of the facts."),
          internal_notes: text("Notes for ProdDock only. Never shown to the client."),
        },
      },
    },
  },
} as const;

export const EXAMPLE_RESEARCH_V1 = {
  schema: RESEARCH_SCHEMA_ID,
  research_date: "2026-12-08",
  prospects: [
    {
      ref: "GS-2026-12-08-01",
      organisation: { name: "Example Developers Ltd", website: "https://example.com", industry: "Real estate development", category: "Residential development", country: "India", region: "Haryana", city: "Gurugram", address: "Sector 00, Gurugram", description: null, parent_company: null },
      opportunity: {
        project_name: "Example Residences",
        details: "Launch coverage describes a clubhouse with two padel courts and a tennis court; completion planned for 2029.",
        why_selected: "Named racket-sports amenities match the client's court installation services.",
        why_now: "The project is pre-construction, so court specifications are not yet fixed.",
        relevant_service: "Padel and tennis court construction", business_requirement: null, project_stage: "Launched, pre-construction", timeframe: "Completion 2029",
        commercial_opportunity: null, risks: "Procurement may already be assigned to a main contractor.", competitor_relationship: null,
        needs_verification: "Whether the court package has been tendered.",
      },
      outreach: { suggested_approach: "Offer early technical input on court layout and surfaces.", positioning: null, personalisation_angle: "Reference the two planned padel courts.", value_proposition: null, suggested_next_action: "Short call with the projects team.", objections: null },
      contacts: [
        { name: "Jane Example", job_title: "Head of Projects", department: null, email: null, verification: "email_unavailable", profile_url: null, phone: null, source: "Company website, leadership page", notes: null, primary: true },
        { name: null, job_title: "Procurement team", department: "Procurement", email: "procurement@example.com", verification: "role_based", profile_url: null, phone: null, source: "Company website, contact page", notes: null, primary: false },
      ],
      sources: [
        { title: "Example Residences launch", publication: "Example Realty News", url: "https://news.example.com/article", published_on: "2026-11-20", accessed_on: "2026-12-08", finding: "Two padel courts and a tennis court planned.", reliability: "reputable_media" },
      ],
      findings: [{ statement: "Two padel courts are planned in the clubhouse.", basis: "reported", source: "Example Residences launch" }],
      score: { total: 7, max: 9, breakdown: [], note: "Overall score; breakdown not assessed." },
      priority: "high",
      confidence: "medium",
      internal_notes: null,
    },
  ],
};


// ------------------------------------------------------------------------------------------------
// Version 2.0: accepted prospects, nested verification and eligibility, internal quality control
// ------------------------------------------------------------------------------------------------
const v1Prospect = RESEARCH_JSON_SCHEMA_V1.properties.prospects.items;
const v1Contact = v1Prospect.properties.contacts.items;
const v1Source = v1Prospect.properties.sources.items;
const date = (description: string) => ({ type: ["string", "null"], format: "date", description });
const bool = (description: string) => ({ type: ["boolean", "null"], description });

const verificationSchema = {
  type: "object",
  required: ["provider", "provider_result", "status", "verified_at"],
  additionalProperties: false,
  properties: {
    provider: text("The external verification provider, e.g. ZeroBounce, Hunter or Apollo.io, written the same way as in the campaign's approved providers. Required for the record to count.", 120),
    provider_result: text("The provider's result exactly as it reported it, e.g. \"valid\", \"deliverable\", \"catch-all\", or Apollo.io Email Validation's \"validated\" / \"not_validated\". Required.", 200),
    status: { type: "string", enum: [...VERIFICATION_STATUSES], description: "Normalised status. Only \"valid\" counts as a successful verification, and only when provider_result is a recognised deliverable result." },
    verified_at: { type: ["string", "null"], description: "When the provider performed the check: ISO 8601 date-time (preferred) or YYYY-MM-DD. Never the import date." },
    provider_reference: text("Provider request or evidence identifier. At least one of provider_reference, evidence or evidence_url is required for the record to count.", 200),
    domain_status: text("Domain status reported by the provider, if any.", 120),
    mailbox_status: text("Mailbox status reported by the provider, if any.", 120),
    catch_all: bool("True if the provider reported the domain as catch-all / accept-all."),
    risk_indicators: { type: "array", maxItems: 10, items: { type: "string", maxLength: 120 }, description: "e.g. role_account, recent_domain." },
    evidence: text("Short note of the verification evidence (no API keys, no full payloads).", 2000),
    evidence_url: text("Link to a stored verification report, if any.", 1000),
    provider_details: { type: ["object", "null"], description: "Optional small key/value detail from the provider (e.g. sub_status). Keys that look like credentials are dropped." },
  },
} as const;

const eligibilitySchema = {
  type: "object",
  required: ["status"],
  additionalProperties: false,
  properties: {
    recipient_jurisdiction: text("Recipient country or jurisdiction, e.g. United Kingdom.", 120),
    sender_jurisdiction: text("Sender's jurisdiction, e.g. India.", 120),
    framework: text("Regulatory framework identified, e.g. UK PECR and UK GDPR, CASL, CAN-SPAM.", 300),
    status: { type: "string", enum: [...ELIGIBILITY_STATUSES], description: "eligible = eligible under a documented assessment. Use conditional or requires_review when anything is outstanding." },
    basis: text("The consent or other basis relied on, in the framework's own terms.", 500),
    explanation: text("Why the outreach was assessed as eligible or ineligible."),
    source_urls: { type: "array", maxItems: 10, items: { type: "string", maxLength: 1000 }, description: "Supporting sources, e.g. the page where the business email is published." },
    evidence: text("Relevant excerpts or references."),
    assessed_on: date("YYYY-MM-DD the assessment was made. Never a future date."),
    assessed_by: text("Who or what made the assessment, e.g. \"External research run\".", 200),
    conditions: text("Conditions or restrictions that apply.", 2000),
    review_by: date("Review or expiry date, if any."),
    unresolved_concerns: text("Anything not resolved. Any value here blocks outreach readiness.", 2000),
    human_review_required: { type: "boolean", description: "True if a person must review this before outreach." },
    client_visible: { type: "boolean", description: "True if the explanation may be shown to the client. The status and date are always summarised." },
  },
} as const;

const contactV2 = {
  ...v1Contact,
  properties: {
    ...v1Contact.properties,
    email: { type: ["string", "null"], format: "email", maxLength: 254, description: "Business email only. Never a personal address. Never constructed without recording how it was obtained." },
    verification: { ...v1Contact.properties.verification, description: "Version 1 field. Ignored for verification in 2.0: use verifications instead." },
    role_type: { type: ["string", "null"], enum: ["primary", "alternative", null], description: "Primary or alternative contact. Same as primary: true." },
    decision_relevance: text("Why this contact is the right person (decision-making relevance).", 2000),
    role_verification: {
      type: ["object", "null"], additionalProperties: false,
      properties: {
        status: { type: ["string", "null"], enum: ["confirmed", "probable", "unconfirmed", "outdated", null] },
        source: text("Where the current role was checked. Required with status \"confirmed\".", 500),
        checked_on: date("YYYY-MM-DD the role was checked. Required with status \"confirmed\"."),
      },
    },
    email_type: { type: ["string", "null"], enum: ["named", "role_based", null], description: "named = an individual's business address; role_based = e.g. projects@." },
    email_discovery: {
      type: ["object", "null"], additionalProperties: false,
      properties: {
        method: { type: ["string", "null"], enum: ["published_source", "provider_lookup", "provider_pattern", "client_supplied", "direct_correspondence", "other", null], description: "Required for the contact to qualify, together with at least one of source_url, source_type or excerpt." },
        source_url: text("Where the address was found: the exact page. For official-website sourcing, a page on the organisation's own website (same domain as organisation.website, or a subdomain).", 1000),
        source_type: text("e.g. company website, press release, provider database.", 120),
        discovered_on: date("YYYY-MM-DD the address was first collected (the original collection date). Never in the future."),
        publication: { type: ["string", "null"], enum: ["published", "inferred", "other_approved", null], description: "published = publicly listed in the source; inferred = produced by a provider pattern; other_approved = another approved method." },
        excerpt: text("The relevant source excerpt or evidence reference.", 1000),
        notes: text("Source restrictions or other notes.", 1000),
        privacy_footer_type: {
          type: ["string", "null"], enum: ["A", "B", "C", null],
          description: "Optional cross-check. The CRM derives the privacy footer type from this record and never stores the value given here: A is recorded when method is published_source, publication is published and source_url is on the organisation's own website (not a job posting). B and C are historical types recorded only by ProdDock with the client's written approval; new research uses A.",
        },
      },
    },
    verifications: { type: "array", maxItems: 10, items: verificationSchema, description: "External verification records for this exact address, oldest to newest. Do not copy a verification from another address." },
    eligibility: { anyOf: [eligibilitySchema, { type: "null" }], description: "Documented outreach eligibility assessment for this exact address." },
  },
} as const;

const sourceV2 = {
  ...v1Source,
  properties: {
    ...v1Source.properties,
    visibility: { type: ["string", "null"], enum: ["client", "internal", null], description: "internal = ProdDock only (e.g. legal uncertainty, failed discovery). Default client." },
    related_to: {
      type: ["object", "null"], additionalProperties: false,
      properties: {
        kind: { enum: ["prospect", "contact", "verification", "eligibility", "criterion"] },
        contact: { type: ["integer", "null"], minimum: 1, description: "Contact number in this record (1 = first)." },
        criterion: text("Scorecard criterion name.", 300),
      },
    },
  },
} as const;

const prospectV2 = {
  ...v1Prospect,
  properties: {
    ...v1Prospect.properties,
    contacts: { ...v1Prospect.properties.contacts, items: contactV2 },
    sources: { ...v1Prospect.properties.sources, items: sourceV2 },
    qualification: {
      type: ["object", "null"], additionalProperties: false,
      properties: {
        matches_target_profile: bool("Whether the organisation matches the campaign's target customer profile."),
        reasoning: text("Brief qualification reasoning (shown to the client)."),
      },
    },
    screening: {
      type: ["object", "null"], additionalProperties: { type: ["string", "null"] },
      description: "The research run's own duplicate and exclusion screening, e.g. {\"duplicate_check\": \"No match\", \"exclusion_check\": \"Not an existing client\"}. Internal.",
    },
  },
} as const;

const candidateSchema = {
  type: "object",
  required: ["organisation", "category"],
  additionalProperties: false,
  properties: {
    organisation: { type: "string", minLength: 1, maxLength: 300 },
    website: text("Website or domain.", 500),
    project_name: text("Relevant project or opportunity.", 300),
    category: { type: "string", enum: [...REJECTION_CATEGORIES] },
    explanation: text("Why it was rejected.", 2000),
    score: { type: ["number", "null"] },
    score_max: { type: ["number", "null"] },
    verification_outcome: text("e.g. catch-all, invalid.", 200),
    eligibility_outcome: text("e.g. unresolved.", 200),
    source: text("Source or evidence reference.", 1000),
    future_research_appropriate: bool("False for permanent reasons (existing client, competitor, suppression)."),
    revisit_on: date("Optional revisit date. Never makes a suppression eligible."),
    research_date: date("Defaults to the run's research date."),
  },
} as const;

export const RESEARCH_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: RESEARCH_SCHEMA_V2_ID,
  title: "ProdDock research import (schema version 2.0)",
  type: "object",
  required: ["schema_version", "research_run", "accepted_prospects"],
  additionalProperties: false,
  properties: {
    schema_version: { const: RESEARCH_SCHEMA_VERSION },
    research_run: {
      type: "object", required: ["external_run_id", "research_date"], additionalProperties: false,
      properties: {
        external_run_id: { type: "string", minLength: 1, maxLength: 200, description: "Stable identifier of this research run. Re-importing the same run is recognised." },
        research_date: { type: "string", format: "date" },
        prepared_by: text("e.g. ProdDock external research environment.", 200),
        illustrative: { type: "boolean", description: "True only for development/example data. Illustrative files are refused outside development." },
      },
    },
    accepted_prospects: { type: "array", maxItems: 500, items: prospectV2, description: "Only prospects that passed the external acceptance check." },
    internal_quality_control: {
      type: "object", additionalProperties: false, description: "Private to ProdDock. Never shown to the client.",
      properties: {
        summary: {
          type: "object", additionalProperties: false, description: "As reported by the research run. Use null for anything not counted; do not estimate.",
          properties: {
            ...Object.fromEntries(QC_FIELDS.map(([k, label]) => [k, { type: ["integer", "null"], minimum: 0, description: label }])),
            technical_limitations: text("Technical limitations encountered.", 3000),
            shortfall_reason: text("Reason for any research shortfall.", 3000),
            notes: text("Other notes.", 3000),
          },
        },
        excluded_candidates: { type: "array", maxItems: 1000, items: candidateSchema },
      },
    },
  },
} as const;

const illustrativeVerification = (email: string, at: string) => ({
  provider: "ExampleVerify (illustrative)", provider_result: "deliverable", status: "valid", verified_at: at,
  provider_reference: "ILLUSTRATIVE-0001", domain_status: "valid", mailbox_status: "exists", catch_all: false, risk_indicators: [],
  evidence: `Illustrative record for ${email}. Not a real verification.`, evidence_url: null, provider_details: null,
});

/** Example of the 2.0 shape. Every value is illustrative; the file is marked so it cannot be imported in production. */
export const EXAMPLE_RESEARCH = {
  schema_version: RESEARCH_SCHEMA_VERSION,
  research_run: { external_run_id: "example-run-2026-12-08", research_date: "2026-12-08", prepared_by: "External research environment (example)", illustrative: true },
  accepted_prospects: [
    {
      ref: "EX-2026-12-08-01",
      organisation: { name: "Example Developers Ltd", website: "https://example.com", industry: "Real estate development", category: "Residential development", country: "United Kingdom", region: "Greater London", city: "London", address: null, description: null, parent_company: null },
      opportunity: {
        project_name: "Example Residences", details: "Launch coverage describes a clubhouse with two padel courts; completion planned for 2029.",
        why_selected: "Named racket-sports amenities match the client's court installation services.", why_now: "Pre-construction, so court specifications are not yet fixed.",
        relevant_service: "Padel court construction", business_requirement: null, project_stage: "Launched, pre-construction", timeframe: "Completion 2029",
        commercial_opportunity: null, risks: "Procurement may already sit with a main contractor.", competitor_relationship: null, needs_verification: null,
      },
      outreach: { suggested_approach: "Offer early technical input on court layout.", positioning: null, personalisation_angle: "Reference the two planned padel courts.", value_proposition: null, suggested_next_action: "Short call with the projects team.", objections: null },
      qualification: { matches_target_profile: true, reasoning: "Residential developer with a named racket-sports amenity in the client's target region." },
      contacts: [
        {
          name: null, job_title: "Projects team", department: "Projects", email: "projects@example.com", verification: null, profile_url: null, phone: null,
          source: "Company website, contact page", notes: null, primary: true, role_type: "primary", decision_relevance: "Published contact for development projects.",
          role_verification: { status: "confirmed", source: "https://example.com/contact", checked_on: "2026-12-08" },
          email_type: "role_based",
          email_discovery: { method: "published_source", source_url: "https://example.com/contact", source_type: "official website", discovered_on: "2026-12-08", publication: "published", excerpt: "Projects enquiries: projects@example.com (mailto link on the contact page)", notes: null, privacy_footer_type: "A" },
          verifications: [illustrativeVerification("projects@example.com", "2026-12-08T09:30:00Z")],
          eligibility: {
            recipient_jurisdiction: "United Kingdom", sender_jurisdiction: "India", framework: "UK PECR and UK GDPR (corporate subscriber)",
            status: "eligible", basis: "Legitimate interests; corporate subscriber address published for business enquiries",
            explanation: "Role-based corporate address published for project enquiries; the message relates to the team's function.",
            source_urls: ["https://example.com/contact"], evidence: "Contact page lists the address for project enquiries.", assessed_on: "2026-12-08",
            assessed_by: "External research run", conditions: "Include an opt-out in every message.", review_by: null, unresolved_concerns: null,
            human_review_required: false, client_visible: true,
          },
        },
      ],
      sources: [
        { title: "Example Residences launch", publication: "Example Realty News", url: "https://news.example.com/article", published_on: "2026-11-20", accessed_on: "2026-12-08", finding: "Two padel courts planned.", reliability: "reputable_media", visibility: "client", related_to: null },
        { title: "Example Developers contact page", publication: "Example Developers", url: "https://example.com/contact", published_on: null, accessed_on: "2026-12-08", finding: "Publishes projects@ for project enquiries.", reliability: "primary_source", visibility: "client", related_to: { kind: "contact", contact: 1, criterion: null } },
      ],
      findings: [{ statement: "Two padel courts are planned in the clubhouse.", basis: "reported", source: "Example Residences launch" }],
      score: { total: 8, max: 10, breakdown: [], note: "Overall score on the campaign scorecard." },
      priority: "high", confidence: "medium", internal_notes: null,
      screening: { duplicate_check: "No match in the supplied research context.", exclusion_check: "Not an existing client or competitor." },
    },
  ],
  internal_quality_control: {
    summary: {
      organisations_researched: 3, relevant_organisations: 2, emails_discovered: 2, emails_verified: 1, invalid_emails: 0, catch_all_emails: 1,
      unknown_or_risky_emails: 0, organisations_excluded: 2, duplicates_removed: 0, replacements_researched: 1, final_accepted: 1,
      verification_credits_used: 2, unresolved_eligibility_issues: 0, technical_limitations: null, shortfall_reason: "Illustrative run.", notes: null,
    },
    excluded_candidates: [
      { organisation: "Example Catch-All Homes", website: "https://example.org", project_name: null, category: "catch_all_email", explanation: "Only address found is on a catch-all domain.", score: 7, score_max: 10, verification_outcome: "catch-all", eligibility_outcome: null, source: null, future_research_appropriate: true, revisit_on: null, research_date: null },
      { organisation: "Example Small Builders", website: "https://example.net", project_name: null, category: "below_threshold", explanation: "No racket-sports amenity identified.", score: 3, score_max: 10, verification_outcome: null, eligibility_outcome: null, source: null, future_research_appropriate: false, revisit_on: null, research_date: null },
    ],
  },
};

export interface InstructionContext {
  client?: string;
  campaign?: string;
  services?: string | null;
  scorecard?: { label: string; points: number }[];
  max?: number | null;
  threshold?: number | null;
  policy?: QualificationPolicy | null;
}

/** The reusable output instructions for the external research environment, for this campaign. */
export function claudeInstructions(ctx: InstructionContext = {}): string {
  // Generic instructions (no campaign given): the campaign's research context is the authority.
  const generic = ctx.policy === undefined && !ctx.campaign;
  const criteria = generic
    ? "   Use the scorecard in the campaign's research context (\"scoring.criteria\", \"scoring.threshold\", \"scoring.max_score\"). If the context has no scorecard, give an overall score with its maximum only if one was requested."
    : ctx.scorecard?.length
    ? ctx.scorecard.map((c) => `   - "${c.label}" (${c.points > 0 ? "+" : ""}${c.points})`).join("\n")
    : "   (No scorecard is set for this campaign. Give an overall score with its maximum only if one was requested.)";
  const p = ctx.policy;
  const policyLines = p ? [
    `   - Successful external verification required: ${p.require_verification ? "yes (only a valid / deliverable provider result counts)" : "no"}.`,
    `   - Role-based business addresses: ${p.allow_role_based ? "permitted when relevant and verified" : "not permitted"}.`,
    `   - Publicly published address required: ${p.require_published_email ? "yes" : "no"}. Provider-inferred addresses: ${p.allow_inferred_email ? "permitted" : "not permitted"}.`,
    `   - Verification freshness: ${p.verification_max_age_days ? `at most ${p.verification_max_age_days} days old` : "not set by ProdDock"}.`,
    p.approved_providers.length ? `   - Approved verification providers: ${p.approved_providers.join(", ")}.` : "   - Any verification provider is accepted.",
    `   - Documented outreach eligibility assessment required: ${p.require_eligibility ? "yes, for the same address that was verified" : "no"}${p.require_eligibility_evidence ? ", with supporting evidence" : ""}.`,
    `   - Relevant contact required: ${p.require_relevant_contact ? "yes; the contact's current role must be confirmed (role_verification.status \"confirmed\" with a source and date)" : "no"}.`,
    `   - Sender jurisdiction: ${p.sender_jurisdiction ? `${p.sender_jurisdiction} (the assessment must record the same sender jurisdiction)` : "not recorded by ProdDock"}. Target recipient jurisdictions: ${p.recipient_jurisdictions.length ? `${p.recipient_jurisdictions.join(", ")} only` : "not recorded by ProdDock"}.`,
    p.permitted_countries?.length ? `   - Research geography: new prospects only from ${p.permitted_countries.join(", ")}. Organisations elsewhere go to excluded_candidates (category "other", explanation "outside campaign geography").` : null,
    p.paused_countries?.length ? `   - Paused for new research: ${p.paused_countries.join(", ")}. Do not research new prospects there.` : null,
    p.official_website_source_only ? `   - Official-website sources only: accept an address only if it is published on the organisation's own website. Record "email_discovery" with "method": "published_source", "publication": "published", "source_url": the exact page on the organisation's own website (the domain of organisation.website or a subdomain), "source_type": "official website", "discovered_on": the date you collected it, and "excerpt": the text or mailto link showing the address. The CRM then records privacy footer type A automatically. Addresses found only through an email-finding service, a job posting, a directory or a pattern do not qualify for new research (list the organisation in excluded_candidates); a provider such as Hunter may be used for verification only.` : null,
    p.campaign_restrictions ? `   - Campaign restrictions: ${p.campaign_restrictions}` : null,
  ].filter(Boolean).join("\n") : generic
    ? "   - Apply the \"qualification_policy\" in the campaign's research context exactly as given (verification freshness, approved providers, jurisdictions, research geography and paused countries, restrictions). If it is not adopted, still record verification and eligibility where you have them."
    : "   - This campaign has not adopted the qualification policy; still record verification and eligibility where you have them.";
  return `You are preparing researched B2B prospects for import into ProdDock Workspace${ctx.client ? ` for ${ctx.client}` : ""}${ctx.campaign ? ` (campaign: ${ctx.campaign})` : ""}.

${generic ? `These are ProdDock's generic instructions. The campaign's research context JSON supplied with them is authoritative for targeting, scoring, policy, geography, exclusions and history: where it differs from anything here, follow the context.\n\n` : ""}Return ONLY one JSON object (no commentary, no Markdown fences) with "schema_version": "${RESEARCH_SCHEMA_VERSION}", following the schema below.

Rules:
1. "accepted_prospects" holds only organisations that pass every acceptance condition below. Put every other organisation you evaluated in "internal_quality_control.excluded_candidates" with a category and a short explanation.
2. Only include facts found in your sources. Never invent, guess or construct names, email addresses, phone numbers, dates, figures, URLs, provider results or eligibility conclusions. Unknown means null.
3. Use only business contact details. Never collect personal email addresses or private contact information.
4. Contacts: name a person only if a source names them; otherwise set "name" to null and give "job_title" or the department. Record how each email was obtained in "email_discovery" (a method and where it came from: a source link, source type or excerpt) and whether it is publicly published or provider-inferred. A contact without this record does not qualify. For "role_verification" "confirmed", give the source and the date checked. These are different things: do not call an inferred address published.
5. Verification: record each external verification you actually performed in "verifications" for that exact address, with the provider, the provider's own result word for word, the normalised status, the time the provider checked it, and its evidence (a provider reference, an evidence note or a link; a record without any of these does not count). Catch-all, unknown, risky and unavailable are NOT successful. A "valid" status is refused when anything else the provider reported contradicts it (catch-all domain, a mailbox or domain status that is not deliverable, or a risk indicator such as disposable or spam trap): record those fields exactly as reported. Never copy a verification from one address to another.
${PROVIDER_RECORDING_NOTES.map((n) => `   - ${n}`).join("\n")}
6. Eligibility: record a documented outreach eligibility assessment for the same address: recipient and sender jurisdiction, framework, basis, explanation, sources and date. Use "conditional" or "requires_review" whenever anything is outstanding, and say what in "unresolved_concerns". Use "conditions" only for conditions that apply when sending (e.g. include an opt-out). A published business email or a valid verification does not by itself make outreach eligible.
7. Acceptance conditions for this campaign. A prospect is accepted only when: it matches the target profile ("qualification.matches_target_profile": true); its score meets the threshold${ctx.threshold != null ? ` (${ctx.threshold})` : ""}; it has a specific, evidence-backed reason for selection; and at least one relevant contact's address has both a successful verification and an eligible assessment. Policy:
${policyLines}
8. Score each prospect against these criteria only:
${criteria}
   Put assessed criteria in "score.breakdown" using these exact names and the total in "score.total"${ctx.max ? ` with "score.max": ${ctx.max}` : ""}. Each criterion is met in full or not at all. Do not invent criteria or change weights.
9. Sources: list every source with publication, URL and dates. Mark legal uncertainty, provider troubleshooting and failed discovery attempts "visibility": "internal".
10. Avoid every organisation, domain and address in the research context's exclusions, suppressions, existing research and rejected history unless it is a genuinely different opportunity (say so).
11. "internal_quality_control.summary": report the run's own counts; use null for anything you did not count. Do not estimate.
12. "internal_notes", "screening" and internal sources are private to ProdDock. Everything else may be shown to the client, so keep it professional and factual.
${ctx.services ? `13. The client's services: ${ctx.services}\n` : ""}
Schema:
${JSON.stringify(RESEARCH_JSON_SCHEMA)}

Example of the expected shape (illustrative values only; the example is marked "illustrative": true and must not be reused):
${JSON.stringify(EXAMPLE_RESEARCH, null, 2)}`;
}
