"use server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage, type Tx } from "@/lib/db";
import { ymdInTz } from "@/lib/format";
import type { ActionResult } from "@/lib/action";
import { prospectSchema, firstZodError, zodFieldErrors, type ProspectInput } from "@/lib/schemas";
import { CONTACT_V2_EMPTY, SOURCE_V2_DEFAULT, emptyProspect, isEmail, toProspectInput, webUrl, type TemplateInfo } from "@/lib/research/format";
import { findDuplicates, persistProspect } from "@/server/prospect-store";
import { loadProspectValues } from "@/app/admin/prospects/form-data";
import type { DuplicateMatch } from "./prospects";

/** The Quick Add fields. Everything except organisation name and campaign is optional. */
export interface QuickProspect {
  id?: string | null;
  lockVersion?: number;
  workspaceId: string;
  campaignId: string;
  /** "today" (default), "none", or a draft batch id. Ignored when editing. */
  batch?: string;
  organisation_name: string;
  website?: string;
  location?: string;
  opportunity?: string;
  details?: string;
  why_selected?: string;
  contact_name?: string;
  contact_title?: string;
  contact_email?: string;
  suggested_approach?: string;
  score?: string;
  source_title?: string;
  source_url?: string;
  note?: string;
  keepAsDraft?: boolean;
  acknowledgeDuplicates?: boolean;
}

const t = (v: string | undefined | null) => (v ?? "").trim() || null;

function splitLocation(loc: string | null): { city: string | null; address: string | null } {
  if (!loc) return { city: null, address: null };
  const parts = loc.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? { city: parts[parts.length - 1]!, address: loc } : { city: loc, address: null };
}

function parseScore(s: string | null): { total: number; max: number | null } | "invalid" | null {
  if (!s) return null;
  const m = s.match(/^\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*$/);
  return m ? { total: Number(m[1]), max: m[2] ? Number(m[2]) : null } : "invalid";
}

async function campaignContext(tx: Tx, workspaceId: string, campaignId: string) {
  const [c] = await tx<{ scorecard_template_id: string | null; timezone: string }[]>`
    select c.scorecard_template_id, w.timezone from campaigns c join workspaces w on w.id = c.workspace_id
    where c.id = ${campaignId} and c.workspace_id = ${workspaceId} and c.archived_at is null`;
  if (!c) return null;
  let template: TemplateInfo | null = null;
  if (c.scorecard_template_id) {
    const [tp] = await tx<{ id: string; max_score: number; threshold: number }[]>`select id, max_score, threshold from scorecard_templates where id = ${c.scorecard_template_id}`;
    if (tp) template = { id: tp.id, max_score: Number(tp.max_score), threshold: Number(tp.threshold), criteria: [] };
  }
  return { template, today: ymdInTz(new Date(), c.timezone) };
}

/**
 * Save from the Quick Add form. New prospects inherit the campaign, today's draft batch, today's
 * research date, the signed-in researcher and the campaign scorecard. Editing changes only the quick
 * fields and keeps everything else (contacts, evidence, score breakdown, internal data) as it was.
 */
export async function quickSaveProspect(q: QuickProspect): Promise<ActionResult<{ id: string; duplicates?: DuplicateMatch[]; batchTitle?: string | null }>> {
  const user = await requireStaff();
  if (!t(q.organisation_name)) return { ok: false, error: "Enter the organisation name.", fieldErrors: { organisation_name: "Required." } };
  if (!q.campaignId) return { ok: false, error: "Choose the campaign.", fieldErrors: { campaignId: "Required." } };
  const email = t(q.contact_email)?.toLowerCase() ?? null;
  if (email && !isEmail(email)) return { ok: false, error: "The business email is not valid.", fieldErrors: { contact_email: "Not a valid email." } };
  if (webUrl(t(q.website)).bad) return { ok: false, error: "The website is not a valid address.", fieldErrors: { website: "Not a valid web address." } };
  if (webUrl(t(q.source_url)).bad) return { ok: false, error: "The source link is not a valid address.", fieldErrors: { source_url: "Not a valid web address." } };
  const score = parseScore(t(q.score));
  if (score === "invalid") return { ok: false, error: 'Enter the score as a number, e.g. 7 or 7/9.', fieldErrors: { score: "e.g. 7 or 7/9" } };
  if (email && !t(q.contact_name) && !t(q.contact_title)) return { ok: false, error: "Add the contact's name or job title for the email.", fieldErrors: { contact_name: "Name or title needed." } };

  try {
    return await asUser(user.id, async (tx) => {
      const ctx = await campaignContext(tx, q.workspaceId, q.campaignId);
      if (!ctx) return { ok: false, error: "That campaign is not available to you." };
      const loc = splitLocation(t(q.location));
      let input: ProspectInput;
      let batchTitle: string | null = null;

      if (q.id) {
        const cur = await loadProspectValues(tx, q.id);
        if (!cur || cur.workspaceId !== q.workspaceId) return { ok: false, error: "This prospect no longer exists or you cannot edit it." };
        const contacts = cur.contacts.map((c) => ({ ...c, verification_status: c.verification_status as "unverified" | "email_unavailable" }));
        const primary = contacts.find((c) => c.is_primary) ?? contacts[0];
        const wantsContact = t(q.contact_name) || t(q.contact_title) || email;
        if (primary) {
          primary.full_name = t(q.contact_name) ?? "";
          primary.job_title = t(q.contact_title) ?? "";
          if ((primary.email || null) !== email) { primary.email = email ?? ""; primary.verification_status = email ? "unverified" : "email_unavailable"; }
          if (!wantsContact) contacts.splice(contacts.indexOf(primary), 1);
        } else if (wantsContact) {
          contacts.push({ id: "", full_name: t(q.contact_name) ?? "", job_title: t(q.contact_title) ?? "", department: "", email: email ?? "", verification_status: email ? "unverified" : "email_unavailable", profile_url: "", phone: "", source: "", relevance: "", is_primary: true, last_verified_on: "" });
        }
        const evidence = cur.evidence.map((e) => ({ ...e, reliability: e.reliability as "not_assessed" }));
        const srcTitle = t(q.source_title), srcUrl = webUrl(t(q.source_url)).url;
        if ((srcTitle || srcUrl) && !evidence.some((e) => (srcUrl && e.url === srcUrl) || (srcTitle && e.title === srcTitle))) {
          evidence.push({ id: "", title: srcTitle ?? srcUrl!, publication: "", url: srcUrl ?? "", published_on: "", accessed_on: "", finding: "", reliability: "not_assessed", note: "" });
        }
        const overallEditable = !cur.score.breakdownEstablished || cur.score.noScore;
        input = {
          ...cur,
          id: q.id,
          lockVersion: q.lockVersion ?? cur.lockVersion,
          batchId: cur.batchId || null,
          saveMode: "save",
          acknowledgeDuplicates: true,
          researchStatus: (cur.researchStatus || "ready_for_review") as "ready_for_review",
          org: { ...cur.org, organisation_name: t(q.organisation_name)!, website: t(q.website) ?? "", city: loc.city ?? "", address: loc.address ?? (loc.city ? "" : cur.org.address), project_name: t(q.opportunity) ?? "" },
          research: { ...cur.research, opportunity_summary: t(q.details) ?? "", relevance: t(q.why_selected) ?? "" },
          rationale: { ...cur.rationale, opening_approach: t(q.suggested_approach) ?? "" },
          findings: cur.findings.map((f) => ({ ...f, basis: f.basis as "reported" })),
          priority: cur.priority as "medium",
          confidence: cur.confidence as "medium",
          contacts,
          evidence,
          score: overallEditable
            ? score
              ? { templateId: null, breakdownEstablished: false, criteria: [], overall: score.total, max: score.max, note: cur.score.note || null, noScore: false }
              : { templateId: null, breakdownEstablished: true, criteria: [], overall: null, note: null, noScore: true }
            : {
                templateId: cur.score.templateId || null, breakdownEstablished: true, overall: null, note: cur.score.note || null, noScore: false,
                criteria: cur.score.criteria.map((c) => ({ ...c, criterion_id: c.criterion_id || null, status: c.status as "awarded" })),
              },
          internal: { ...cur.internal, qa_status: cur.internal.qa_status as "not_reviewed", internal_priority: (cur.internal.internal_priority || null) as "normal" | null, internal_notes: t(q.note) ?? cur.internal.internal_notes },
        };
      } else {
        let batchId: string | null = null;
        if (q.batch && q.batch !== "today" && q.batch !== "none") {
          const [b] = await tx<{ id: string; title: string }[]>`select id, title from batches where id = ${q.batch} and campaign_id = ${q.campaignId} and status in ('draft','ready')`;
          if (!b) return { ok: false, error: "That batch is no longer open for new research." };
          batchId = b.id;
          batchTitle = b.title;
        } else if (q.batch !== "none") {
          const [r] = await tx<{ id: string }[]>`select app.todays_draft_batch(${q.campaignId}::uuid, ${ctx.today}::date) as id`;
          batchId = r!.id;
          [{ title: batchTitle }] = await tx<{ title: string }[]>`select title from batches where id = ${batchId}`;
        }
        const p = emptyProspect();
        p.organisation = { ...p.organisation, name: t(q.organisation_name), website: t(q.website), city: loc.city, address: loc.address };
        p.opportunity = { ...p.opportunity, project_name: t(q.opportunity), details: t(q.details), why_selected: t(q.why_selected) };
        p.outreach = { ...p.outreach, suggested_approach: t(q.suggested_approach) };
        if (t(q.contact_name) || t(q.contact_title) || email) {
          p.contacts = [{ name: t(q.contact_name), job_title: t(q.contact_title), department: null, email, verification: email ? "unverified" : "email_unavailable", profile_url: null, phone: null, source: null, notes: null, primary: true, ...CONTACT_V2_EMPTY }];
        }
        if (t(q.source_title) || t(q.source_url)) p.sources = [{ title: t(q.source_title), publication: null, url: t(q.source_url), published_on: null, accessed_on: null, finding: null, reliability: null, ...SOURCE_V2_DEFAULT }];
        if (score) p.score = { total: score.total, max: score.max, breakdown: [], note: null };
        p.internal_notes = t(q.note);
        input = {
          ...toProspectInput(p, { workspaceId: q.workspaceId, campaignId: q.campaignId, batchId, researcherId: user.id, researchDate: ctx.today, template: ctx.template }),
          acknowledgeDuplicates: !!q.acknowledgeDuplicates,
          saveMode: q.keepAsDraft ? "draft" : "save",
        };
        if (score && ctx.template && score.max !== null && score.max !== ctx.template.max_score) {
          return { ok: false, error: `This campaign's scorecard is out of ${ctx.template.max_score}. Enter the score out of ${ctx.template.max_score}.`, fieldErrors: { score: `Out of ${ctx.template.max_score}` } };
        }
      }

      const parsed = prospectSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: firstZodError(parsed.error), fieldErrors: zodFieldErrors(parsed.error) };
      const d = parsed.data;
      if (!q.id && !d.acknowledgeDuplicates) {
        const dups = await findDuplicates(tx, d.workspaceId, d.org.organisation_name, d.org.website, d.contacts.map((c) => c.email).filter((e): e is string => !!e), d.org.project_name, null);
        if (dups.length) return { ok: false, error: "Possible duplicate found.", data: { id: "", duplicates: dups } };
      }
      const r = await persistProspect(tx, user.id, d);
      if (!r.ok) return { ok: false, error: r.error, data: r.data?.duplicates ? { id: "", duplicates: r.data.duplicates } : undefined };
      return { ok: true, message: q.id ? "Changes saved." : `Saved${batchTitle ? ` to ${batchTitle}` : ""}.`, data: { id: r.data!.id!, batchTitle } };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  } finally {
    revalidatePath("/admin", "layout");
  }
}

/** Current values for the quick edit drawer. */
export async function loadQuickProspect(id: string): Promise<ActionResult<{ values: QuickProspect; breakdown: boolean; published: boolean }>> {
  const user = await requireStaff();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Not found." };
  return asUser(user.id, async (tx) => {
    const v = await loadProspectValues(tx, id);
    if (!v) return { ok: false, error: "This prospect no longer exists or you cannot edit it." };
    const c = v.contacts.find((x) => x.is_primary) ?? v.contacts[0];
    const e = v.evidence[0];
    const [p] = await tx<{ score_max: number | null }[]>`select score_max from prospects where id = ${id}`;
    const overall = v.score.noScore ? "" : v.score.breakdownEstablished ? "" : v.score.overall;
    return {
      ok: true,
      data: {
        breakdown: v.score.breakdownEstablished && !v.score.noScore,
        published: v.published,
        values: {
          id, lockVersion: v.lockVersion, workspaceId: v.workspaceId, campaignId: v.campaignId,
          organisation_name: v.org.organisation_name, website: v.org.website, location: v.org.address || v.org.city,
          opportunity: v.org.project_name, details: v.research.opportunity_summary, why_selected: v.research.relevance,
          contact_name: c?.full_name ?? "", contact_title: c?.job_title ?? "", contact_email: c?.email ?? "",
          suggested_approach: v.rationale.opening_approach, score: overall ? `${overall}${p?.score_max ? `/${Number(p.score_max)}` : ""}` : "",
          source_title: e?.title ?? "", source_url: e?.url ?? "", note: v.internal.internal_notes,
        },
      },
    };
  });
}
