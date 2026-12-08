"use server";
import { revalidatePath } from "next/cache";
import { randomUUID, createHash } from "node:crypto";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage, type Tx } from "@/lib/db";
import type { ActionResult } from "@/lib/action";
import { rateLimit } from "@/lib/rate-limit";
import { parseVerificationStatus, parseEligibilityStatus, reconcileVerification } from "@/lib/research/verification";
import Papa from "papaparse";

const parseCsv = (text: string): string[][] => Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" }).data;

const UUID = /^[0-9a-f-]{36}$/i;
const str = (fd: FormData, k: string, max = 2000) => {
  const v = String(fd.get(k) ?? "").trim();
  return v ? v.slice(0, max) : null;
};
const httpUrl = (v: string | null) => (v && /^https?:\/\/\S+$/i.test(v) ? v : null);
const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const isoTime = (v: string | null) => {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

async function contactFor(tx: Tx, prospectId: string, contactId: string) {
  const [c] = await tx<{ id: string; email: string | null; workspace_id: string; organisation_name: string; published: boolean }[]>`
    select pc.id, pc.email, p.workspace_id, p.organisation_name, p.current_version_id is not null as published
    from prospect_contacts pc join prospects p on p.id = pc.prospect_id where pc.id = ${contactId} and pc.prospect_id = ${prospectId}`;
  return c ?? null;
}

async function afterChange(tx: Tx, prospectId: string) {
  await tx`select app.refresh_change_flags(${prospectId}::uuid) where exists (select 1 from prospects where id = ${prospectId} and current_version_id is not null)`;
}

/**
 * Record an external verification result that a ProdDock team member obtained outside the CRM.
 * The CRM never contacts a provider: this stores what the provider reported, with its date.
 * A complete record needs the provider, the provider's own result and when it was checked.
 */
export async function recordVerification(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const prospectId = String(fd.get("prospectId") ?? "");
  const contactId = String(fd.get("contactId") ?? "");
  if (!UUID.test(prospectId) || !UUID.test(contactId)) return { ok: false, error: "Choose the contact." };
  const provider = str(fd, "provider", 120);
  const providerResult = str(fd, "providerResult", 120);
  const verifiedAt = isoTime(str(fd, "verifiedAt", 40));
  const fieldErrors: Record<string, string> = {};
  if (!provider) fieldErrors.provider = "Name the verification provider.";
  if (!providerResult) fieldErrors.providerResult = "Enter the result exactly as the provider reported it.";
  if (!verifiedAt) fieldErrors.verifiedAt = "Enter when the provider performed the check.";
  else if (Date.parse(verifiedAt) > Date.now() + 5 * 60_000) fieldErrors.verifiedAt = "The check date cannot be in the future.";
  const status = parseVerificationStatus(fd.get("status"));
  if (!status) fieldErrors.status = "Choose the normalised status.";
  if (Object.keys(fieldErrors).length) return { ok: false, error: "Complete the verification record.", fieldErrors };
  const rec = reconcileVerification(status, providerResult);
  if (rec.error) return { ok: false, error: rec.error };
  try {
    return await asUser(user.id, async (tx) => {
      const c = await contactFor(tx, prospectId, contactId);
      if (!c) return { ok: false, error: "Contact not found." };
      if (!c.email) return { ok: false, error: "This contact has no email address to verify." };
      await tx`insert into email_verifications (workspace_id, prospect_id, contact_id, email, provider, provider_result, status, verified_at,
                 provider_reference, evidence, evidence_url, origin, dedupe_key, recorded_by)
               values (${c.workspace_id}, ${prospectId}, ${contactId}, ${c.email}, ${provider}, ${providerResult}, ${rec.status}, ${verifiedAt},
                 ${str(fd, "reference", 200)}, ${str(fd, "evidence")}, ${httpUrl(str(fd, "evidenceUrl", 500))}, 'manual', ${`manual:${randomUUID()}`}, ${user.id})`;
      await tx`select app.log_event(${c.workspace_id}::uuid, 'verification.recorded', 'prospect', ${prospectId}::uuid,
        ${`External verification recorded for ${c.email}: ${provider} reported "${providerResult}" (${rec.status}).`}, null, null, false)`;
      await afterChange(tx, prospectId);
      revalidatePath(`/admin/prospects/${prospectId}`);
      return { ok: true, message: rec.warning ? `Recorded as ${rec.status}. ${rec.warning}` : "Verification recorded." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

/** Record a documented outreach eligibility assessment for one address. Not a legal determination. */
export async function recordEligibility(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const prospectId = String(fd.get("prospectId") ?? "");
  const contactId = String(fd.get("contactId") ?? "");
  if (!UUID.test(prospectId) || !UUID.test(contactId)) return { ok: false, error: "Choose the contact." };
  const status = parseEligibilityStatus(fd.get("status"));
  const jurisdiction = str(fd, "jurisdiction", 120);
  const basis = str(fd, "basis", 500);
  const explanation = str(fd, "explanation", 4000);
  const assessedOn = isoDate(str(fd, "assessedOn", 10));
  const fieldErrors: Record<string, string> = {};
  if (!status) fieldErrors.status = "Choose the assessment outcome.";
  if (!jurisdiction) fieldErrors.jurisdiction = "Enter the recipient's jurisdiction.";
  if (status && status !== "not_assessed" && !basis) fieldErrors.basis = "Record the basis relied on.";
  if (status && status !== "not_assessed" && !explanation) fieldErrors.explanation = "Explain the assessment.";
  if (!assessedOn) fieldErrors.assessedOn = "Enter the assessment date.";
  else if (assessedOn > new Date().toISOString().slice(0, 10)) fieldErrors.assessedOn = "The assessment date cannot be in the future.";
  if (Object.keys(fieldErrors).length) return { ok: false, error: "Complete the eligibility assessment.", fieldErrors };
  const urls = String(fd.get("sourceUrls") ?? "").split(/\s+/).map((u) => httpUrl(u.trim())).filter((u): u is string => !!u).slice(0, 10);
  const visibility = fd.get("clientVisible") === "on" ? "client" : "internal";
  try {
    return await asUser(user.id, async (tx) => {
      const c = await contactFor(tx, prospectId, contactId);
      if (!c) return { ok: false, error: "Contact not found." };
      if (!c.email) return { ok: false, error: "This contact has no email address to assess." };
      await tx`insert into eligibility_assessments (workspace_id, prospect_id, contact_id, email, recipient_jurisdiction, sender_jurisdiction, framework,
                 status, basis, explanation, source_urls, evidence, assessed_on, assessed_by, origin, conditions, review_by, unresolved_concerns,
                 human_review_required, visibility, dedupe_key, recorded_by)
               values (${c.workspace_id}, ${prospectId}, ${contactId}, ${c.email}, ${jurisdiction}, ${str(fd, "senderJurisdiction", 120)}, ${str(fd, "framework", 200)},
                 ${status}, ${basis}, ${explanation}, ${urls}, ${str(fd, "evidence")}, ${assessedOn}, ${user.fullName}, 'manual', ${str(fd, "conditions")},
                 ${isoDate(str(fd, "reviewBy", 10))}, ${str(fd, "unresolvedConcerns")}, ${fd.get("humanReview") === "on"}, ${visibility},
                 ${`manual:${randomUUID()}`}, ${user.id})`;
      await tx`select app.log_event(${c.workspace_id}::uuid, 'eligibility.recorded', 'prospect', ${prospectId}::uuid,
        ${`Outreach eligibility assessment recorded for ${c.email}: ${status} (${jurisdiction}).`}, null, null, false)`;
      await afterChange(tx, prospectId);
      revalidatePath(`/admin/prospects/${prospectId}`);
      return { ok: true, message: "Eligibility assessment recorded." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

/** Commercial qualification fields that sit outside the scorecard. */
export async function saveQualification(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const prospectId = String(fd.get("prospectId") ?? "");
  if (!UUID.test(prospectId)) return { ok: false, error: "Prospect not found." };
  const match = String(fd.get("targetProfileMatch") ?? "");
  if (!["matches", "does_not_match", ""].includes(match)) return { ok: false, error: "Choose whether it matches the target profile." };
  try {
    return await asUser(user.id, async (tx) => {
      const [p] = await tx<{ workspace_id: string }[]>`
        update prospects set target_profile_match = ${match || null}, qualification_reasoning = ${str(fd, "reasoning", 4000)}
        where id = ${prospectId} returning workspace_id`;
      if (!p) return { ok: false, error: "Prospect not found." };
      await tx`select app.log_event(${p.workspace_id}::uuid, 'prospect.qualification', 'prospect', ${prospectId}::uuid,
        ${`Target profile match set to ${match || "not recorded"}.`}, null, null, false)`;
      await afterChange(tx, prospectId);
      revalidatePath(`/admin/prospects/${prospectId}`);
      return { ok: true, message: "Saved." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export interface BulkUpdateResult {
  verifications: number;
  assessments: number;
  duplicates: number;
  unmatched: { line: number; email: string }[];
  errors: { line: number; message: string }[];
}

const COLS = {
  email: ["email", "email address", "address"],
  provider: ["provider", "verification provider"],
  provider_result: ["provider result", "provider_result", "result"],
  status: ["status", "verification status", "normalised status", "normalized status"],
  verified_at: ["verified at", "verified_at", "checked at", "verification date"],
  reference: ["reference", "provider reference", "provider_reference"],
  eligibility_status: ["eligibility status", "eligibility_status", "eligibility"],
  jurisdiction: ["recipient jurisdiction", "jurisdiction", "recipient_jurisdiction"],
  framework: ["framework"],
  basis: ["basis", "eligibility basis"],
  explanation: ["explanation", "eligibility explanation"],
  assessed_on: ["assessed on", "assessed_on", "assessment date"],
} as const;

/**
 * Bulk import of verification and eligibility updates for contacts already in the CRM
 * (spec §22). CSV with a header row. Each row applies only to contacts with exactly that email
 * address in the chosen campaign; nothing is inherited by other addresses at the same company.
 * Re-importing the same file is idempotent.
 */
export async function importVerificationUpdates(input: { campaignId: string; csv: string; filename?: string | null }): Promise<ActionResult<BulkUpdateResult>> {
  const user = await requireStaff();
  if (!rateLimit(`verif-import:${user.id}`, 20, 60_000).allowed) return { ok: false, error: "Too many imports. Try again in a minute." };
  if (!UUID.test(input.campaignId ?? "")) return { ok: false, error: "Choose a campaign." };
  if (typeof input.csv !== "string" || !input.csv.trim()) return { ok: false, error: "Paste or choose a CSV file." };
  if (input.csv.length > 2_000_000) return { ok: false, error: "The file is too large (2 MB at most)." };
  const table = parseCsv(input.csv);
  if (table.length < 2) return { ok: false, error: "The file needs a header row and at least one data row." };
  const header = table[0]!.map((h) => h.trim().toLowerCase());
  const col = (k: keyof typeof COLS) => header.findIndex((h) => (COLS[k] as readonly string[]).includes(h));
  const idx = Object.fromEntries(Object.keys(COLS).map((k) => [k, col(k as keyof typeof COLS)])) as Record<keyof typeof COLS, number>;
  if (idx.email < 0) return { ok: false, error: "The file needs an \"email\" column." };
  if (idx.provider_result < 0 && idx.eligibility_status < 0) return { ok: false, error: "The file needs verification columns (provider, provider result, verified at) or eligibility columns (eligibility status, jurisdiction, basis, explanation, assessed on)." };
  if (table.length > 5001) return { ok: false, error: "Import up to 5,000 rows at a time." };
  const fileHash = createHash("sha256").update(input.csv).digest("hex").slice(0, 16);
  const out: BulkUpdateResult = { verifications: 0, assessments: 0, duplicates: 0, unmatched: [], errors: [] };
  try {
    await asUser(user.id, async (tx) => {
      const [c] = await tx<{ workspace_id: string; name: string }[]>`select workspace_id, name from campaigns where id = ${input.campaignId}`;
      if (!c) throw new Error("NOT_FOUND: campaign");
      const touched = new Set<string>();
      for (let i = 1; i < table.length; i++) {
        const row = table[i]!;
        const get = (k: keyof typeof COLS) => (idx[k] >= 0 ? (row[idx[k]] ?? "").trim() || null : null);
        const email = get("email");
        if (!email) continue;
        if (/^[=+\-@]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { out.errors.push({ line: i + 1, message: `"${email.slice(0, 80)}" is not an email address.` }); continue; }
        const contacts = await tx<{ id: string; prospect_id: string; email: string }[]>`
          select pc.id, pc.prospect_id, pc.email from prospect_contacts pc join prospects p on p.id = pc.prospect_id
          where p.campaign_id = ${input.campaignId} and p.archived_at is null and pc.email_normalized = ${email.toLowerCase()}`;
        if (contacts.length === 0) { out.unmatched.push({ line: i + 1, email }); continue; }

        if (get("provider_result") || get("provider") || get("verified_at")) {
          const provider = get("provider"), result = get("provider_result"), at = isoTime(get("verified_at"));
          if (!provider || !result || !at) { out.errors.push({ line: i + 1, message: "Verification needs the provider, the provider's result and the check date." }); }
          else if (Date.parse(at) > Date.now() + 5 * 60_000) { out.errors.push({ line: i + 1, message: "The verification date is in the future." }); }
          else {
            const raw = get("status");
            const st = raw ? parseVerificationStatus(raw) : null;
            if (raw && !st) out.errors.push({ line: i + 1, message: `Unsupported verification status "${raw.slice(0, 40)}".` });
            else {
              const rec = reconcileVerification(st, result);
              if (rec.error) out.errors.push({ line: i + 1, message: rec.error });
              else for (const ct of contacts) {
                const key = `bulk:${createHash("sha256").update([ct.id, provider, result, at].join("|")).digest("hex").slice(0, 32)}`;
                const ins = await tx`insert into email_verifications (workspace_id, prospect_id, contact_id, email, provider, provider_result, status, verified_at,
                    provider_reference, evidence, origin, dedupe_key, recorded_by)
                  values (${c.workspace_id}, ${ct.prospect_id}, ${ct.id}, ${ct.email}, ${provider}, ${result}, ${rec.status}, ${at},
                    ${get("reference")}, ${`Bulk update${input.filename ? ` from ${input.filename.slice(0, 120)}` : ""} (${fileHash}).`}, 'import', ${key}, ${user.id})
                  on conflict (workspace_id, dedupe_key) do nothing`;
                if (ins.count) { out.verifications++; touched.add(ct.prospect_id); } else out.duplicates++;
              }
            }
          }
        }

        const eraw = get("eligibility_status");
        if (eraw) {
          const est = parseEligibilityStatus(eraw);
          const on = isoDate(get("assessed_on"));
          const jur = get("jurisdiction");
          if (!est) out.errors.push({ line: i + 1, message: `Unsupported eligibility status "${eraw.slice(0, 40)}".` });
          else if (!on || !jur || (est !== "not_assessed" && (!get("basis") || !get("explanation")))) out.errors.push({ line: i + 1, message: "Eligibility needs the status, jurisdiction, basis, explanation and assessment date." });
          else if (on > new Date().toISOString().slice(0, 10)) out.errors.push({ line: i + 1, message: "The assessment date is in the future." });
          else for (const ct of contacts) {
            const key = `bulk:${createHash("sha256").update([ct.id, est, jur, on, get("basis") ?? ""].join("|")).digest("hex").slice(0, 32)}`;
            const ins = await tx`insert into eligibility_assessments (workspace_id, prospect_id, contact_id, email, recipient_jurisdiction, framework, status,
                basis, explanation, assessed_on, assessed_by, origin, dedupe_key, recorded_by)
              values (${c.workspace_id}, ${ct.prospect_id}, ${ct.id}, ${ct.email}, ${jur}, ${get("framework")}, ${est}, ${get("basis")}, ${get("explanation")},
                ${on}, ${user.fullName}, 'import', ${key}, ${user.id})
              on conflict (workspace_id, dedupe_key) do nothing`;
            if (ins.count) { out.assessments++; touched.add(ct.prospect_id); } else out.duplicates++;
          }
        }
      }
      for (const pid of touched) await afterChange(tx, pid);
      await tx`select app.log_event(${c.workspace_id}::uuid, 'verification.bulk_import', 'campaign', ${input.campaignId}::uuid,
        ${`Bulk verification update for ${c.name}: ${out.verifications} verification records and ${out.assessments} eligibility assessments added${out.unmatched.length ? `, ${out.unmatched.length} rows matched no contact` : ""}.`}, null, null, false)`;
    });
    revalidatePath("/admin/qualification");
    return { ok: true, data: out, message: `${out.verifications} verification record${out.verifications === 1 ? "" : "s"} and ${out.assessments} eligibility assessment${out.assessments === 1 ? "" : "s"} added.` };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
