/**
 * Spreadsheet (CSV / XLSX) column mapping onto the research format.
 *
 * A flat spreadsheet can carry: organisation and location fields, one opportunity, up to three contacts
 * (contact_, contact2_, contact3_ columns), up to three sources (source_, source2_, source3_), an
 * overall score with its maximum, and a breakdown written as "Criterion: points; Criterion: points".
 * It cannot carry: findings with their basis, more than three contacts or sources, per-criterion
 * justifications, or source reliability notes. Use JSON for those.
 */
import { CONTACT_V2_EMPTY, SOURCE_V2_DEFAULT, emptyProspect, isoDate, normaliseEligibility, normaliseVerification, num, str, type ResearchProspect } from "./format";

/** First contact only: one verification record and one eligibility assessment per spreadsheet row. */
const assuranceFields = (): FieldDef[] => [
  F("contact_email_type", "Contact email type (named / role-based)", "Contacts", ["email type"]),
  F("contact_email_publication", "Contact email published or inferred", "Contacts", ["email publication", "published or inferred", "email source type"]),
  F("contact_email_source_url", "Where the contact email is published", "Contacts", ["email source", "email source url", "email found at"]),
  F("verification_provider", "Verification provider", "Contacts", ["verification provider", "verifier", "provider"]),
  F("verification_result", "Provider result (as reported)", "Contacts", ["provider result", "verification result"]),
  F("verification_status", "Verification status (normalised)", "Contacts", ["normalised status", "normalized status", "verification status"]),
  F("verified_at", "Verified at", "Contacts", ["verified at", "verification date", "checked at", "verified on"]),
  F("eligibility_status", "Eligibility status", "Contacts", ["eligibility", "eligibility status", "outreach eligibility"]),
  F("recipient_jurisdiction", "Recipient jurisdiction", "Contacts", ["jurisdiction", "recipient jurisdiction"]),
  F("eligibility_framework", "Eligibility framework", "Contacts", ["framework", "regulatory framework"]),
  F("eligibility_basis", "Eligibility basis", "Contacts", ["basis", "legal basis", "eligibility basis"]),
  F("eligibility_explanation", "Eligibility explanation", "Contacts", ["eligibility explanation", "eligibility notes"]),
  F("eligibility_source_url", "Eligibility source link", "Contacts", ["eligibility source", "eligibility evidence"]),
  F("eligibility_assessed_on", "Eligibility assessed on", "Contacts", ["assessed on", "assessment date"]),
];

export interface FieldDef {
  key: string;
  label: string;
  group: "Organisation" | "Opportunity" | "Outreach" | "Contacts" | "Sources" | "Score" | "Other";
  synonyms: string[];
}

const F = (key: string, label: string, group: FieldDef["group"], synonyms: string[] = []): FieldDef => ({ key, label, group, synonyms });

const contactFields = (n: "" | "2" | "3"): FieldDef[] => {
  const p = n ? `contact${n}_` : "contact_";
  const t = n ? ` ${n}` : "";
  return [
    F(`${p}name`, `Contact${t} name`, "Contacts", n ? [] : ["contact", "contact person", "decision maker", "relevant contact", "full name", "name of contact"]),
    F(`${p}title`, `Contact${t} job title`, "Contacts", n ? [] : ["job title", "title", "role", "designation", "position", "contact role"]),
    F(`${p}email`, `Contact${t} business email`, "Contacts", n ? [] : ["email", "business email", "email address", "e mail"]),
    F(`${p}verification`, `Contact${t} email verification`, "Contacts", n ? [] : ["verification", "email status", "email verification", "verified"]),
    F(`${p}profile_url`, `Contact${t} profile link`, "Contacts", n ? [] : ["linkedin", "linkedin url", "profile", "profile url"]),
    F(`${p}phone`, `Contact${t} phone`, "Contacts", n ? [] : ["phone", "telephone", "mobile"]),
  ];
};
const sourceFields = (n: "" | "2" | "3"): FieldDef[] => {
  const p = n ? `source${n}_` : "source_";
  const t = n ? ` ${n}` : "";
  return [
    F(`${p}title`, `Source${t} title`, "Sources", n ? [] : ["source", "sources", "source name", "evidence", "reference"]),
    F(`${p}url`, `Source${t} link`, "Sources", n ? [] : ["source link", "link", "article url", "reference url"]),
    F(`${p}publication`, `Source${t} publication`, "Sources", n ? [] : ["publication", "publisher", "media"]),
    F(`${p}date`, `Source${t} date`, "Sources", n ? [] : ["source date", "published", "publication date", "source published on", "date published"]),
  ];
};

export const TABLE_FIELDS: FieldDef[] = [
  F("ref", "Your reference", "Other", ["id", "ref", "reference", "prospect id", "record id"]),
  F("organisation_name", "Organisation name", "Organisation", ["organisation", "organization", "company", "company name", "organization name", "account", "prospect", "name"]),
  F("website", "Website", "Organisation", ["url", "web", "domain", "company website", "site"]),
  F("industry", "Industry", "Organisation", ["sector"]),
  F("category", "Category", "Organisation", ["organisation category", "organization category", "type", "segment", "organisation type"]),
  F("country", "Country", "Organisation"),
  F("region", "State or region", "Organisation", ["state", "region", "province"]),
  F("city", "City", "Organisation", ["town"]),
  F("address", "Address or location", "Organisation", ["location", "address", "full address"]),
  F("description", "Organisation description", "Organisation", ["description", "about", "company description", "short description"]),
  F("parent_company", "Parent company", "Organisation", ["parent", "group"]),
  F("project_name", "Project or opportunity name", "Opportunity", ["project", "project name", "development", "opportunity name", "specific project or development"]),
  F("details", "Project / opportunity details", "Opportunity", ["project details", "opportunity", "opportunity details", "opportunity summary", "summary", "details"]),
  F("why_selected", "Reason for selection", "Opportunity", ["why selected", "why we selected it", "reason", "reason for selection", "relevance", "why relevant", "rationale"]),
  F("why_now", "Why now", "Opportunity", ["timing", "why the timing is relevant"]),
  F("relevant_service", "Relevant client service", "Opportunity", ["service", "relevant service", "client service"]),
  F("project_stage", "Project stage", "Opportunity", ["stage"]),
  F("timeframe", "Timeframe", "Opportunity", ["timeline", "expected timeframe"]),
  F("risks", "Risks and uncertainties", "Opportunity", ["risks", "risk", "uncertainties"]),
  F("needs_verification", "Information requiring verification", "Opportunity", ["needs verification", "to verify", "verification needed", "open questions"]),
  F("suggested_approach", "Suggested outreach approach", "Outreach", ["approach", "suggested approach", "outreach approach", "opening approach"]),
  F("value_proposition", "Value proposition", "Outreach"),
  F("priority", "Priority (high / medium / low)", "Other"),
  F("confidence", "Research confidence (high / medium / low)", "Other", ["research confidence"]),
  ...contactFields(""), ...assuranceFields(), ...contactFields("2"), ...contactFields("3"),
  ...sourceFields(""), ...sourceFields("2"), ...sourceFields("3"),
  F("score", "Score", "Score", ["score", "fit score", "overall score", "total score", "points"]),
  F("score_max", "Maximum score", "Score", ["max score", "out of", "score max", "maximum"]),
  F("score_breakdown", "Score breakdown (Criterion: points; …)", "Score", ["breakdown", "score breakdown", "criteria"]),
  F("internal_notes", "Internal notes (never shown to the client)", "Other", ["internal notes", "notes", "internal note", "private notes"]),
];

const normH = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, " ").replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();

/** Suggest a field for each header (exact key, label or synonym). Each field is used once. */
export function autoMap(headers: string[]): Record<number, string> {
  const map: Record<number, string> = {};
  const used = new Set<string>();
  const index = new Map<string, string>();
  for (const f of TABLE_FIELDS) {
    for (const s of [f.key, f.label, ...f.synonyms]) if (!index.has(normH(s))) index.set(normH(s), f.key);
  }
  // Older ProdDock template column names.
  const legacy: Record<string, string> = { contact_title: "contact_title", source_published_on: "source_date", overall_score: "score", opportunity_summary: "details", relevance: "why_selected", contact_verification: "contact_verification" };
  headers.forEach((h, i) => {
    const n = normH(h);
    const key = legacy[h.trim().toLowerCase()] ?? index.get(n) ?? index.get(n.replace(/ \(.*$/, ""));
    if (key && !used.has(key)) {
      map[i] = key;
      used.add(key);
    }
  });
  return map;
}

/** Turn mapped spreadsheet rows into research records. Unmapped columns are ignored. */
export function tableToResearch(rows: string[][], mapping: Record<number, string>): ResearchProspect[] {
  return rows.map((row) => {
    const v = (key: string) => {
      const col = Object.entries(mapping).find(([, k]) => k === key)?.[0];
      return col === undefined ? null : str(row[Number(col)]);
    };
    const p = emptyProspect();
    p.ref = v("ref");
    p.organisation = {
      name: v("organisation_name"), website: v("website"), industry: v("industry"), category: v("category"), country: v("country"),
      region: v("region"), city: v("city"), address: v("address"), description: v("description"), parent_company: v("parent_company"),
    };
    p.opportunity = {
      ...p.opportunity,
      project_name: v("project_name"), details: v("details"), why_selected: v("why_selected"), why_now: v("why_now"),
      relevant_service: v("relevant_service"), project_stage: v("project_stage"), timeframe: v("timeframe"), risks: v("risks"),
      needs_verification: v("needs_verification"),
    };
    p.outreach = { ...p.outreach, suggested_approach: v("suggested_approach"), value_proposition: v("value_proposition") };
    const lvl = (x: string | null) => (x && ["high", "medium", "low"].includes(x.toLowerCase()) ? (x.toLowerCase() as "high") : null);
    p.priority = lvl(v("priority"));
    p.confidence = lvl(v("confidence"));
    for (const n of ["", "2", "3"]) {
      const pre = n ? `contact${n}_` : "contact_";
      const name = v(`${pre}name`), title = v(`${pre}title`), email = v(`${pre}email`);
      if (!name && !title && !email) continue;
      const ver = v(`${pre}verification`)?.toLowerCase().replace(/[\s-]+/g, "_") ?? null;
      const allowed = ["verified_externally", "unverified", "role_based", "email_unavailable", "invalid", "requires_verification"];
      const syn: Record<string, string> = { verified: "verified_externally", yes: "verified_externally", no: "unverified", not_verified: "unverified" };
      p.contacts.push({
        name, job_title: title ?? (name ? null : email ? "Business email" : null), department: null, email: email?.toLowerCase() ?? null,
        verification: (ver && (allowed.includes(ver) ? ver : syn[ver])) as never ?? null,
        profile_url: v(`${pre}profile_url`), phone: v(`${pre}phone`), source: null, notes: null, primary: p.contacts.length === 0, ...CONTACT_V2_EMPTY,
      });
    }
    const first = p.contacts[0];
    if (first?.email) {
      const et = v("contact_email_type")?.toLowerCase().replace(/[\s-]+/g, "_") ?? null;
      first.email_type = et === "named" || et === "role_based" ? et : et === "role" || et === "generic" ? "role_based" : null;
      const pub = v("contact_email_publication")?.toLowerCase() ?? null;
      const publication = pub ? (pub.startsWith("pub") ? "published" : pub.startsWith("inf") ? "inferred" : "other_approved") : null;
      if (publication || v("contact_email_source_url")) {
        first.email_discovery = { method: null, source_url: v("contact_email_source_url"), source_type: null, discovered_on: null, publication, excerpt: null, notes: null, privacy_footer_type: null };
      }
      if (v("verification_provider") || v("verification_result") || v("verification_status")) {
        first.verifications = [normaliseVerification({ provider: v("verification_provider"), provider_result: v("verification_result"), status: v("verification_status"), verified_at: v("verified_at") })];
      }
      if (v("eligibility_status")) {
        const src = v("eligibility_source_url");
        first.eligibility = normaliseEligibility({ status: v("eligibility_status"), recipient_jurisdiction: v("recipient_jurisdiction"), framework: v("eligibility_framework"),
          basis: v("eligibility_basis"), explanation: v("eligibility_explanation"), source_urls: src ? [src] : [], assessed_on: v("eligibility_assessed_on") });
      }
    }
    for (const n of ["", "2", "3"]) {
      const pre = n ? `source${n}_` : "source_";
      const title = v(`${pre}title`), url = v(`${pre}url`);
      if (!title && !url) continue;
      p.sources.push({ title: title ?? url, publication: v(`${pre}publication`), url, published_on: isoDate(v(`${pre}date`)), accessed_on: null, finding: null, reliability: null, ...SOURCE_V2_DEFAULT });
    }
    const total = v("score"), max = v("score_max"), breakdown = v("score_breakdown");
    if (total || breakdown) {
      const m = total?.match(/^\s*(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/);
      p.score = {
        total: m ? Number(m[1]) : num(total), max: m ? Number(m[2]) : num(max),
        breakdown: (breakdown ?? "").split(/;\s*/).flatMap((part) => {
          const x = part.match(/^(.+?)\s*[:=]\s*(-?\d+(?:\.\d+)?)/);
          if (!x) return [];
          const pts = Number(x[2]);
          return [{ criterion: x[1]!.trim(), points: pts, status: pts !== 0 ? ("awarded" as const) : ("not_awarded" as const), justification: null }];
        }),
        note: null,
      };
    }
    p.internal_notes = v("internal_notes");
    return p;
  });
}

/** CSV template header row (first contact and source only, to keep it readable). */
export const TEMPLATE_COLUMNS = TABLE_FIELDS.filter((f) => !/^(contact3_|source3_)/.test(f.key)).map((f) => f.key);
