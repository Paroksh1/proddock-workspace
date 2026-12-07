/**
 * Matching externally prepared outreach messages (JSON or CSV) to prospects on the Outreach Desk.
 * Pure functions: no network, no AI. A message is matched by stable prospect ID first, then by a
 * recorded contact email, then by organisation name. Anything that does not resolve to exactly one
 * prospect is left for the admin to choose.
 */
import Papa from "papaparse";

export interface ImportedMessage {
  line: number;
  prospectId: string | null;
  organisation: string | null;
  email: string | null;
  subject: string | null;
  body: string | null;
}

export interface MatchTarget { id: string; name: string; emails: string[] }

export type MatchResult =
  | { message: ImportedMessage; status: "matched"; prospectId: string; by: "id" | "email" | "name" }
  | { message: ImportedMessage; status: "ambiguous"; candidates: string[]; reason: string }
  | { message: ImportedMessage; status: "unmatched"; reason: string };

const KEYS: Record<keyof Omit<ImportedMessage, "line">, string[]> = {
  prospectId: ["prospect_id", "prospectid", "id", "ref", "proddock_id"],
  organisation: ["organisation", "organisation_name", "organization", "organization_name", "company", "prospect", "org"],
  email: ["email", "recipient_email", "to", "contact_email", "recipient"],
  subject: ["subject", "email_subject", "subject_line"],
  body: ["body", "message", "email_body", "content", "text"],
};

const norm = (k: string) => k.trim().toLowerCase().replace(/[\s-]+/g, "_");
const clean = (v: unknown) => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\r\n/g, "\n").trim();
  return s ? s : null;
};

function fromRecord(rec: Record<string, unknown>, line: number): ImportedMessage {
  const byKey = new Map(Object.entries(rec).map(([k, v]) => [norm(k), v]));
  const pick = (field: keyof typeof KEYS) => {
    for (const k of KEYS[field]) if (byKey.has(k)) return clean(byKey.get(k));
    return null;
  };
  return { line, prospectId: pick("prospectId"), organisation: pick("organisation"), email: pick("email")?.toLowerCase() ?? null, subject: pick("subject"), body: pick("body") };
}

/** Accepts a JSON array, `{ messages: [...] }`, or CSV with a header row. At most 500 messages. */
export function parseMessages(text: string): { messages: ImportedMessage[]; error?: string } {
  const t = text.replace(/^﻿/, "").trim();
  if (!t) return { messages: [], error: "Nothing to read." };
  if (t.startsWith("[") || t.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(t.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    } catch (e) {
      return { messages: [], error: `This is not valid JSON: ${(e as Error).message}` };
    }
    const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { messages?: unknown }).messages) ? (data as { messages: unknown[] }).messages : null;
    if (!list) return { messages: [], error: "Expected a list of messages, or an object with a \"messages\" list." };
    if (list.length > 500) return { messages: [], error: "At most 500 messages at a time." };
    return { messages: list.filter((x) => x && typeof x === "object").map((x, i) => fromRecord(x as Record<string, unknown>, i + 1)) };
  }
  const parsed = Papa.parse<Record<string, string>>(t, { header: true, skipEmptyLines: "greedy" });
  if (!parsed.meta.fields?.length) return { messages: [], error: "The CSV needs a header row." };
  const fields = parsed.meta.fields.map(norm);
  if (!fields.some((f) => KEYS.body.includes(f) || KEYS.subject.includes(f))) return { messages: [], error: "No subject or body column was found." };
  if (parsed.data.length > 500) return { messages: [], error: "At most 500 messages at a time." };
  return { messages: parsed.data.map((r, i) => fromRecord(r, i + 2)) };
}

/** Lower-case, punctuation removed, common company suffixes dropped. */
export function normaliseOrg(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(private|pvt|limited|ltd|llp|llc|inc|incorporated|co|company|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchMessages(messages: ImportedMessage[], targets: MatchTarget[]): MatchResult[] {
  const byId = new Map(targets.map((t) => [t.id.toLowerCase(), t]));
  const byEmail = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();
  for (const t of targets) {
    for (const e of t.emails) {
      const k = e.toLowerCase();
      if (!byEmail.has(k)) byEmail.set(k, new Set());
      byEmail.get(k)!.add(t.id);
    }
    const n = normaliseOrg(t.name);
    if (n) {
      if (!byName.has(n)) byName.set(n, new Set());
      byName.get(n)!.add(t.id);
    }
  }
  const claimed = new Map<string, number>();
  const out: MatchResult[] = messages.map((m): MatchResult => {
    if (!m.body && !m.subject) return { message: m, status: "unmatched", reason: "No subject or body." };
    if (m.prospectId) {
      const t = byId.get(m.prospectId.toLowerCase());
      return t ? { message: m, status: "matched", prospectId: t.id, by: "id" } : { message: m, status: "unmatched", reason: "This prospect ID is not in the current list." };
    }
    const viaEmail = m.email ? [...(byEmail.get(m.email) ?? [])] : [];
    const viaName = m.organisation ? [...(byName.get(normaliseOrg(m.organisation)) ?? [])] : [];
    if (viaEmail.length === 1) {
      if (viaName.length && !viaName.includes(viaEmail[0]!)) return { message: m, status: "ambiguous", candidates: [...new Set([...viaEmail, ...viaName])], reason: "The email and the organisation name point to different prospects." };
      return { message: m, status: "matched", prospectId: viaEmail[0]!, by: "email" };
    }
    if (viaEmail.length > 1) return { message: m, status: "ambiguous", candidates: viaEmail, reason: "This email is recorded on more than one prospect." };
    if (viaName.length === 1) return { message: m, status: "matched", prospectId: viaName[0]!, by: "name" };
    if (viaName.length > 1) return { message: m, status: "ambiguous", candidates: viaName, reason: "More than one prospect has this name." };
    return { message: m, status: "unmatched", reason: m.email || m.organisation ? "No prospect in the list has this email or name." : "Give a prospect_id, email or organisation for each message." };
  });
  // Two messages for the same prospect: neither is applied automatically.
  out.forEach((r) => { if (r.status === "matched") claimed.set(r.prospectId, (claimed.get(r.prospectId) ?? 0) + 1); });
  return out.map((r) =>
    r.status === "matched" && (claimed.get(r.prospectId) ?? 0) > 1
      ? { message: r.message, status: "ambiguous", candidates: [r.prospectId], reason: "More than one message matches this prospect." }
      : r,
  );
}
