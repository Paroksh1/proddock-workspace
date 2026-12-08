/**
 * Local parser for text extracted from research documents (PDF, DOCX, TXT, Markdown).
 *
 * Two supported templates:
 *  1. ProdDock prospect pack: numbered entries "01  County Group  7/9", a location line
 *     ("Sector 88A, Gurugram | Residential development") and labelled paragraphs
 *     ("Project details:", "Why we selected it:", "Relevant contact:", "Suggested approach:", "Source:").
 *  2. Labelled Markdown/text: one heading per prospect ("## County Group") followed by "Label: value" lines.
 *
 * Anything that cannot be read with confidence is reported, never guessed. The text is data only.
 */
import { CONTACT_V2_EMPTY, SOURCE_V2_DEFAULT, emptyProspect, isoDate, isEmail, type Issue, type ResearchContact, type ResearchProspect, type ResearchSource } from "./format";

export interface TextParseResult {
  template: "prospect_pack" | "labelled" | null;
  prospects: ResearchProspect[];
  rowIssues: Issue[][];
  fileIssues: Issue[];
}

type Target =
  | "details" | "why_selected" | "why_now" | "contact" | "email" | "approach" | "source" | "website" | "location" | "category"
  | "service" | "risks" | "verify" | "score" | "stage" | "timeframe" | "industry" | "country" | "city" | "project" | "competitor"
  | "value" | "next_action" | "description";

const LABELS: [RegExp, Target][] = [
  [/^(project details|opportunity details|opportunity|project description|details)$/i, "details"],
  [/^(why we selected it|why selected|reason for selection|why relevant|selection reason|why this prospect|rationale)$/i, "why_selected"],
  [/^(why now|timing|why the timing is relevant)$/i, "why_now"],
  [/^(relevant contacts?|contacts?|decision makers?|key contacts?|primary contact)$/i, "contact"],
  [/^(business email|email|email address|contact email)$/i, "email"],
  [/^(suggested approach|outreach approach|approach|recommended approach|suggested outreach approach)$/i, "approach"],
  [/^(sources?|evidence|research sources?|references?)$/i, "source"],
  [/^(website|web|url|site)$/i, "website"],
  [/^(location|address)$/i, "location"],
  [/^(category|organisation category|organization category|type|organisation type|segment)$/i, "category"],
  [/^(relevant service|relevant client service|service|services)$/i, "service"],
  [/^(risks?|risks and uncertainties|uncertainties|concerns)$/i, "risks"],
  [/^(needs verification|to verify|information requiring verification|requires verification|verification needed|open questions)$/i, "verify"],
  [/^(score|fit score|total score)$/i, "score"],
  [/^(project stage|stage)$/i, "stage"],
  [/^(timeframe|timeline|expected timeframe)$/i, "timeframe"],
  [/^(industry|sector)$/i, "industry"],
  [/^country$/i, "country"],
  [/^city$/i, "city"],
  [/^(project name|project|development)$/i, "project"],
  [/^(competitor relationship|competitors?|existing supplier)$/i, "competitor"],
  [/^(value proposition)$/i, "value"],
  [/^(suggested next action|next action|next step)$/i, "next_action"],
  [/^(description|about|organisation description)$/i, "description"],
];

function labelOf(line: string): { target: Target; rest: string; label: string } | null {
  const cleaned = line.replace(/^[-*•\s]+/, "").replace(/\*\*/g, "").replace(/__/g, "");
  const m = cleaned.match(/^([A-Za-z][A-Za-z ’'()/&-]{1,45}?)\s*:\s*(.*)$/);
  if (!m) return null;
  const label = m[1]!.trim();
  for (const [re, target] of LABELS) if (re.test(label)) return { target, rest: m[2]!.trim(), label };
  return null;
}

const PACK_HEADER = /^(\d{1,2})\s+(.+?)\s+(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/;
const SCORE_ONLY = /^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/;
const MD_HEADING = /^#{1,4}\s+(?:\d{1,2}[.)]\s+)?(.+?)\s*$/;

/** Remove page furniture: page numbers, "Prepared for" footers and lines repeated on most pages. */
function cleanPages(pages: string[]): string[][] {
  const lineSets = pages.map((p) => p.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean));
  const counts = new Map<string, number>();
  for (const set of lineSets) for (const l of new Set(set)) counts.set(l, (counts.get(l) ?? 0) + 1);
  const repeated = (l: string) => pages.length >= 3 && (counts.get(l) ?? 0) >= Math.ceil(pages.length * 0.6) && l.length < 80;
  return lineSets.map((set) => set.filter((l) => !repeated(l) && !/^\d{1,3}\s*\/\s*\d{1,3}$/.test(l) && !/^prepared for\b/i.test(l) && !/^page \d+( of \d+)?$/i.test(l)));
}

/** Join "01" / "County Group" / "7/9" when a PDF puts them on separate lines. */
function mergeSplitHeaders(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]!, b = lines[i + 1], c = lines[i + 2];
    if (/^\d{1,2}$/.test(a) && b && c && SCORE_ONLY.test(c) && !labelOf(b)) {
      out.push(`${a} ${b} ${c}`);
      i += 2;
    } else if (/^\d{1,2}$/.test(a) && b && PACK_HEADER.test(`${a} ${b}`)) {
      out.push(`${a} ${b}`);
      i += 1;
    } else out.push(a);
  }
  return out;
}

const ROLE_WORDS = /\b(head|director|manager|team|committee|officer|lead|chair|president|vp|vice|ceo|cfo|coo|cto|founder|owner|partner|engineer|architect|department|division|procurement|projects?|amenities|operations|facilities|secretary|trustee)\b/i;

function looksLikePersonName(s: string): boolean {
  const t = s.replace(/\([^)]*\)/g, "").trim();
  if (!t || ROLE_WORDS.test(t) || /\d|@/.test(t)) return false;
  const words = t.split(/\s+/);
  return words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Z][\p{L}'’.-]*$/u.test(w));
}

export function parseContacts(text: string, issues: Issue[]): ResearchContact[] {
  const emails = text.match(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/gi) ?? [];
  const withoutEmails = text.replace(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/gi, "").replace(/\s+/g, " ").trim();
  const [first = "", ...rest] = withoutEmails.split(/;\s*/);
  const notes = rest.join("; ").replace(/\.$/, "").trim() || null;
  const firstClean = first.replace(/\.$/, "").trim();
  const comma = firstClean.indexOf(",");
  const contact: ResearchContact = { name: null, job_title: null, department: null, email: null, verification: null, profile_url: null, phone: null, source: null, notes, primary: true, ...CONTACT_V2_EMPTY };
  if (comma > 0 && looksLikePersonName(firstClean.slice(0, comma))) {
    contact.name = firstClean.slice(0, comma).trim();
    contact.job_title = firstClean.slice(comma + 1).trim() || null;
  } else if (looksLikePersonName(firstClean)) {
    contact.name = firstClean;
  } else if (firstClean) {
    contact.job_title = firstClean.slice(0, 200);
    issues.push({ level: "info", field: "contacts", message: "Contact is a role, not a named person." });
  }
  if (emails.length) {
    const e = emails[0]!.toLowerCase();
    if (isEmail(e)) {
      contact.email = e;
      contact.verification = /\bverified\b/i.test(text) && !/\bunverified|not verified\b/i.test(text) ? "verified_externally" : "requires_verification";
    }
    if (emails.length > 1) issues.push({ level: "warning", field: "contacts", message: "Several email addresses were found for one contact; only the first was used." });
  }
  if (!contact.name && !contact.job_title) return [];
  return [contact];
}

export function parseSources(text: string): ResearchSource[] {
  return text
    .split(/;\s*/)
    .map((part) => part.replace(/\.$/, "").trim())
    .filter(Boolean)
    .map((part) => {
      const url = part.match(/https?:\/\/\S+/)?.[0]?.replace(/[),.]+$/, "") ?? null;
      const noUrl = part.replace(/https?:\/\/\S+/, "").trim().replace(/[,–-]\s*$/, "").trim();
      const m = noUrl.match(/^(.*?),\s*([^,]*\d{4})$/);
      const publication = (m ? m[1]! : noUrl).trim() || null;
      const date = m ? isoDate(m[2]!.trim()) : null;
      return { title: noUrl || url, publication, url, published_on: date, accessed_on: null, finding: null, reliability: null, ...SOURCE_V2_DEFAULT };
    });
}

function applyField(p: ResearchProspect, target: Target, value: string, issues: Issue[]) {
  const v = value.trim();
  if (!v) return;
  switch (target) {
    case "details": p.opportunity.details = join(p.opportunity.details, v); break;
    case "why_selected": p.opportunity.why_selected = join(p.opportunity.why_selected, v); break;
    case "why_now": p.opportunity.why_now = join(p.opportunity.why_now, v); break;
    case "contact": p.contacts.push(...parseContacts(v, issues).map((c) => ({ ...c, primary: p.contacts.length === 0 && c.primary }))); break;
    case "email": {
      const e = v.match(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i)?.[0]?.toLowerCase();
      if (!e) { issues.push({ level: "warning", field: "contacts", message: `"${v.slice(0, 60)}" is not an email address and was not used.` }); break; }
      if (p.contacts[0] && !p.contacts[0].email) { p.contacts[0].email = e; p.contacts[0].verification = "requires_verification"; }
      else p.contacts.push({ name: null, job_title: "Business email", department: null, email: e, verification: "requires_verification", profile_url: null, phone: null, source: null, notes: null, primary: p.contacts.length === 0, ...CONTACT_V2_EMPTY });
      break;
    }
    case "approach": p.outreach.suggested_approach = join(p.outreach.suggested_approach, v); break;
    case "source": p.sources.push(...parseSources(v)); break;
    case "website": p.organisation.website = v.split(/\s+/)[0]!; break;
    case "location": applyLocation(p, v, issues); break;
    case "category": p.organisation.category = v; break;
    case "service": p.opportunity.relevant_service = v; break;
    case "risks": p.opportunity.risks = join(p.opportunity.risks, v); break;
    case "verify": p.opportunity.needs_verification = join(p.opportunity.needs_verification, v); break;
    case "score": {
      const m = v.match(/(-?\d+(?:\.\d+)?)\s*(?:\/|out of)\s*(\d+(?:\.\d+)?)/i) ?? v.match(/^(-?\d+(?:\.\d+)?)$/);
      if (m) p.score = { total: Number(m[1]), max: m[2] ? Number(m[2]) : null, breakdown: [], note: null };
      else issues.push({ level: "warning", field: "score", message: `Score "${v.slice(0, 30)}" could not be read.` });
      break;
    }
    case "stage": p.opportunity.project_stage = v; break;
    case "timeframe": p.opportunity.timeframe = v; break;
    case "industry": p.organisation.industry = v; break;
    case "country": p.organisation.country = v; break;
    case "city": p.organisation.city = v; break;
    case "project": p.opportunity.project_name = v; break;
    case "competitor": p.opportunity.competitor_relationship = v; break;
    case "value": p.outreach.value_proposition = v; break;
    case "next_action": p.outreach.suggested_next_action = v; break;
    case "description": p.organisation.description = v; break;
  }
}

const join = (a: string | null, b: string) => (a ? `${a} ${b}` : b);

/** "Sector 88A, Gurugram | Residential development" or "Raheja Vistas, Pune". */
const LINK = /\s*<(https?:\/\/[^\s<>]+)>/g;
const LINK_PART = /^(.*?)\s*<(https?:\/\/[^\s<>]+)>$/;

/** "Research source 1 <url> | Research source 2 <url>": every part is a link. Generic link labels become the site name. */
function sourcesFromLinkLine(line: string): ResearchSource[] | null {
  const parts = line.split(/\s*[|·;]\s*/).map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0 || !parts.every((x) => LINK_PART.test(x))) return null;
  return parts.map((x) => {
    const [, label = "", url = ""] = x.match(LINK_PART)!;
    const generic = !label || /^(research\s+)?(source|link|reference|evidence)s?\s*\d*$/i.test(label);
    let host = url;
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep the url */ }
    return { title: generic ? host : label, publication: null, url, published_on: null, accessed_on: null, finding: null, reliability: null, ...SOURCE_V2_DEFAULT };
  });
}

/** Common country names at the end of a location line ("Florida, USA"). */
const COUNTRY = /^(usa|u\.s\.a\.?|us|united states( of america)?|canada|uk|u\.k\.|united kingdom|great britain|england|scotland|wales|northern ireland|ireland|india|australia|new zealand|uae|united arab emirates|singapore|germany|france|spain|portugal|italy|netherlands|belgium|switzerland|sweden|norway|denmark|mexico|brazil|south africa|japan|china)$/i;

function applyLocation(p: ResearchProspect, line: string, issues: Issue[]) {
  const [left = "", ...right] = line.split("|").map((s) => s.trim());
  if (right.length && !p.organisation.category) p.organisation.category = right.join(" | ");
  const parts = left.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return;
  if (parts.length > 1 && COUNTRY.test(parts[parts.length - 1]!)) {
    // "Florida, USA" / "Ontario, Canada": a region and a country, not a city.
    // "Austin, Texas, USA": the part before the country is the region, the one before that the city.
    p.organisation.country = p.organisation.country ?? parts.pop()!;
    p.organisation.region = p.organisation.region ?? parts.pop()!;
    if (parts.length) p.organisation.city = p.organisation.city ?? parts[parts.length - 1]!;
    p.organisation.address = p.organisation.address ?? left;
    return;
  }
  p.organisation.city = parts[parts.length - 1]!;
  if (parts.length > 1) {
    if (right.length) p.organisation.address = left;
    else if (!p.opportunity.project_name) {
      p.opportunity.project_name = parts.slice(0, -1).join(", ");
      issues.push({ level: "info", field: "opportunity.project_name", message: `"${p.opportunity.project_name}" was read as the project name from the location line. Check it.` });
    }
  }
}

export function parseResearchText(input: string | string[]): TextParseResult {
  const pages = Array.isArray(input) ? input : input.split("\f");
  const fileIssues: Issue[] = [];
  const cleaned = cleanPages(pages).map(mergeSplitHeaders);
  const packHeaders = cleaned.flat().filter((l) => PACK_HEADER.test(l)).length;
  const mdHeaders = cleaned.flat().filter((l) => MD_HEADING.test(l)).length;
  const template: TextParseResult["template"] = packHeaders > 0 ? "prospect_pack" : mdHeaders > 0 ? "labelled" : null;
  if (!template) {
    return {
      template, prospects: [], rowIssues: [],
      fileIssues: [{ level: "error", message: "No prospect records were recognised in this document. Paste the research as JSON (recommended), or edit the extracted text so each prospect starts with a heading such as \"## Organisation name\" followed by \"Label: value\" lines." }],
    };
  }

  const prospects: ResearchProspect[] = [];
  const rowIssues: Issue[][] = [];
  let cur: ResearchProspect | null = null;
  let issues: Issue[] = [];
  let field: Target | null = null;
  let buffer = "";
  let expectLocation = false;
  let skippedPreamble = 0;

  const flush = () => {
    if (cur && field) applyField(cur, field, buffer, issues);
    field = null;
    buffer = "";
  };
  const finish = () => {
    flush();
    if (cur) {
      prospects.push(cur);
      rowIssues.push(issues);
    }
    cur = null;
    issues = [];
  };

  for (const [pi, lines] of cleaned.entries()) {
    // A field never continues across a page break: headings at the top of a page are not research.
    if (pi > 0 && cur && field) {
      // Sources and contacts are usually one line; prose fields that stop mid-sentence get a warning.
      const ended = /[.)”"]$/.test(buffer.trim()) || field === "source" || field === "contact" || field === "website" || field === "email";
      flush();
      if (!ended) issues.push({ level: "warning", message: `Text at the end of page ${pi} may continue on the next page. Check it against the document.` });
    }
    let atPageTop = pi > 0;
    for (const rawLine of lines) {
      // A line made only of links ("Research source 1 <https://…> | Research source 2 <https://…>") is the sources.
      const linkSources = cur && !(atPageTop && !field) ? sourcesFromLinkLine(rawLine) : null;
      if (linkSources) {
        flush();
        expectLocation = false;
        cur!.sources.push(...linkSources);
        continue;
      }
      const sourceField = field === "source" || labelOf(rawLine.replace(LINK, ""))?.target === "source";
      const line = rawLine.replace(LINK, sourceField ? " $1" : "").replace(/\s{2,}/g, " ").trim();
      if (!line) continue;
      const pack = template === "prospect_pack" ? line.match(PACK_HEADER) : null;
      const md = template === "labelled" ? line.match(MD_HEADING) : null;
      if (pack || md) {
        finish();
        cur = emptyProspect();
        if (pack) {
          cur.ref = pack[1]!;
          cur.organisation.name = pack[2]!.trim();
          cur.score = { total: Number(pack[3]), max: Number(pack[4]), breakdown: [], note: null };
          expectLocation = true;
        } else {
          cur.organisation.name = md![1]!.replace(/\*\*/g, "").trim();
          expectLocation = false;
        }
        atPageTop = false;
        continue;
      }
      if (!cur || (atPageTop && !field)) {
        const lab = cur ? labelOf(line) : null;
        if (!lab) { skippedPreamble++; continue; }
      }
      atPageTop = false;
      const lab = labelOf(line);
      if (lab) {
        flush();
        expectLocation = false;
        field = lab.target;
        buffer = lab.rest;
        continue;
      }
      if (expectLocation) {
        applyLocation(cur!, line, issues);
        expectLocation = false;
        continue;
      }
      if (field) buffer = join(buffer, line);
      else issues.push({ level: "info", message: `Unlabelled text was not imported: "${line.slice(0, 80)}${line.length > 80 ? "…" : ""}"` });
    }
  }
  finish();

  if (skippedPreamble) fileIssues.push({ level: "info", message: `${skippedPreamble} line(s) of introduction, headings or criteria outside the prospect entries were not imported.` });
  if (template === "prospect_pack") {
    fileIssues.push({ level: "info", message: "Read as a ProdDock prospect pack. Scores are overall scores; a per-criterion breakdown is not stated in this format and has not been reconstructed." });
  }
  for (const [i, p] of prospects.entries()) {
    if (!p.opportunity.details && !p.opportunity.why_selected && !p.outreach.suggested_approach)
      rowIssues[i]!.push({ level: "warning", message: "No labelled research fields were found for this prospect." });
  }
  return { template, prospects, rowIssues, fileIssues };
}
