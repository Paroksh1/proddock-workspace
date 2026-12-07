/**
 * The research output kit: JSON Schema, an example file and reusable instructions for Claude.
 * Copied from the Import Research page; also reproduced in docs/RESEARCH-FORMAT.md.
 */
import { RESEARCH_SCHEMA_ID } from "./format";

const text = (description: string, maxLength = 8000) => ({ type: ["string", "null"], maxLength, description });
const level = (description: string) => ({ type: ["string", "null"], enum: ["high", "medium", "low", null], description });

export const RESEARCH_JSON_SCHEMA = {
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

export const EXAMPLE_RESEARCH = {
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

export function claudeInstructions(ctx: { client?: string; campaign?: string; services?: string | null; scorecard?: { label: string; points: number }[]; max?: number | null } = {}): string {
  const criteria = ctx.scorecard?.length
    ? ctx.scorecard.map((c) => `   - "${c.label}" (${c.points > 0 ? "+" : ""}${c.points})`).join("\n")
    : "   (No scorecard is set for this campaign. Give an overall score with its maximum only if one was requested.)";
  return `You are preparing researched B2B prospects for import into ProdDock Workspace${ctx.client ? ` for ${ctx.client}` : ""}${ctx.campaign ? ` (campaign: ${ctx.campaign})` : ""}.

Return ONLY one JSON object (no commentary, no Markdown fences) that follows the schema "${RESEARCH_SCHEMA_ID}" below.

Rules:
1. One entry in "prospects" per organisation researched. Include every prospect from this research.
2. Only include facts found in your sources. Never invent, guess or construct email addresses, names, phone numbers, dates, figures or URLs.
3. If something is unknown, use null (or leave the list empty). Do not write placeholder text such as "N/A", "TBC" or "unknown".
4. Contacts: give a person's name only if a source names them. If only a role is known, set "name" to null and give "job_title". Include a business email only if it is published; set "verification" accordingly ("email_unavailable" when none was found).
5. Sources: list every source used, with publication, URL and publication date (YYYY-MM-DD) where available.
6. Findings: mark each as "confirmed" (stated by the organisation), "reported" (media) or "hypothesis" (your inference).
7. Score each prospect against these criteria and only those you could actually assess:
${criteria}
   Put assessed criteria in "score.breakdown" using these exact names, and the total in "score.total"${ctx.max ? ` with "score.max": ${ctx.max}` : ""}. Each criterion is met in full or not at all: give its full points with "status": "awarded", or 0 with "not_awarded". If you did not assess a criterion, leave it out rather than guessing.
8. Put anything still uncertain in "opportunity.needs_verification" and "opportunity.risks".
9. "internal_notes" is private to ProdDock. Everything else may be shown to the client, so keep it professional and factual.
${ctx.services ? `10. The client's services: ${ctx.services}\n` : ""}
Schema:
${JSON.stringify(RESEARCH_JSON_SCHEMA)}

Example of the expected shape (illustrative values only, do not reuse them):
${JSON.stringify(EXAMPLE_RESEARCH, null, 2)}`;
}
