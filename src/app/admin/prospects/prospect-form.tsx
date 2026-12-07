"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Copy, Loader2, Plus, Trash2, AlertTriangle, Lock } from "lucide-react";
import { saveProspect, checkProspectConflicts, type DuplicateMatch, type ExclusionMatch } from "@/server/actions/prospects";
import { Button, Kbd, Notice, Pill, buttonClass, cx, SampleBadge } from "@/components/ui";
import { InfoTip } from "@/components/client/info-tip";
import { options, VERIFICATION_STATUS, EVIDENCE_RELIABILITY, FINDING_BASIS, PRIORITY, CONFIDENCE, QA_STATUS, RESEARCH_STATUS, APPROVAL_STATUS, EXCLUSION_REASON, labelOf } from "@/lib/labels";
import { formatScore, timeAgo } from "@/lib/format";
import { emptyContact, emptyEvidence, templateScore, type FormOptions, type FormValues, type OrgKey, type ResearchKey, type RationaleKey } from "./form-model";
export type { FormOptions, FormValues } from "./form-model";

// ------------------------------------------------------------------------------------------------
// Small field components
// ------------------------------------------------------------------------------------------------
function F({ label, hint, children, wide, error, htmlFor, required }: { label: string; hint?: string; children: ReactNode; wide?: boolean; error?: string; htmlFor: string; required?: boolean }) {
  return (
    <div className={cx("min-w-0", wide && "sm:col-span-2")}>
      <label htmlFor={htmlFor} className="label">
        {label}
        {required && <span className="text-accent"> *</span>}
      </label>
      {children}
      {hint && <p className="hint">{hint}</p>}
      {error && <p className="mt-1 text-[12px] text-neg">{error}</p>}
    </div>
  );
}

function Area({ id, value, onChange, rows = 3, placeholder }: { id: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  return <textarea id={id} value={value} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="field" />;
}
function Input({ id, value, onChange, type = "text", placeholder, onBlur, required }: { id: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; onBlur?: () => void; required?: boolean }) {
  return <input id={id} type={type} value={value} placeholder={placeholder} required={required} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} className="field" />;
}
function Sel({ id, value, onChange, opts, blank }: { id: string; value: string; onChange: (v: string) => void; opts: { value: string; label: string }[]; blank?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="field">
      {blank !== undefined && <option value="">{blank}</option>}
      {opts.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

function Card({ id, letter, title, description, children, internal }: { id: string; letter: string; title: string; description?: ReactNode; children: ReactNode; internal?: boolean }) {
  return (
    <section id={id} className={cx("panel scroll-mt-16", internal && "border-[#ead8ae]")} aria-labelledby={`${id}-h`}>
      <div className={cx("flex items-start gap-3 border-b border-line px-4 py-3", internal && "bg-caution-soft/50")}>
        <span aria-hidden className="mt-[1px] inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-ink text-[11px] font-semibold text-white">{letter}</span>
        <div>
          <h2 id={`${id}-h`} className="flex items-center gap-2 text-[14px] font-semibold">
            {title}
            {internal && <Pill tone="caution"><Lock aria-hidden className="h-3 w-3" />Never shown to the client</Pill>}
          </h2>
          {description && <p className="mt-0.5 text-[12.5px] text-mute">{description}</p>}
        </div>
      </div>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------
// The form
// ------------------------------------------------------------------------------------------------
export function ProspectForm({
  initial,
  opts,
  mode,
  meta,
}: {
  initial: FormValues;
  opts: FormOptions;
  mode: "new" | "edit" | "copy";
  meta?: { updatedAt: string; published: boolean; batchLocked: boolean; approvalStatus?: string; addedName?: string };
}) {
  const router = useRouter();
  const [v, setV] = useState<FormValues>(initial);
  const [dirty, setDirty] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; fieldErrors?: Record<string, string> } | null>(meta?.addedName ? { ok: true, text: `Saved ${meta.addedName}. Ready for the next prospect.` } : null);
  const [dups, setDups] = useState<DuplicateMatch[]>([]);
  const [excl, setExcl] = useState<ExclusionMatch[]>([]);
  const [dupsFromSave, setDupsFromSave] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, startSaving] = useTransition();
  const [restore, setRestore] = useState<{ values: FormValues; savedAt: number } | null>(null);
  const storageKey = `pd:prospect-draft:${initial.id ?? `new:${initial.campaignId || "any"}`}`;

  const campaign = opts.campaigns.find((c) => c.id === v.campaignId);
  const template = campaign?.template ?? null;
  const batchOpts = opts.batches.filter((b) => b.campaign_id === v.campaignId);
  const fe = result?.fieldErrors ?? {};

  // --- local draft preservation ---------------------------------------------------------------
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { values: FormValues; savedAt: number };
      const serverTime = meta?.updatedAt ? new Date(meta.updatedAt).getTime() : 0;
      // localStorage is only readable after hydration, so this effect is where the offer to restore is raised.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (parsed.savedAt > serverTime && JSON.stringify(parsed.values) !== JSON.stringify(initial)) setRestore(parsed);
      else localStorage.removeItem(storageKey);
    } catch {
      /* ignore unreadable local drafts */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify({ values: v, savedAt: Date.now() }));
      } catch {
        /* storage full or disabled: nothing to do */
      }
    }, 500);
    return () => clearTimeout(t);
  }, [v, dirty, storageKey]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = useCallback((fn: (d: FormValues) => FormValues) => {
    setV((cur) => fn(structuredClone(cur)));
    setDirty(true);
  }, []);
  const setOrg = (k: OrgKey, val: string) => update((d) => ({ ...d, org: { ...d.org, [k]: val } }));
  const setRes = (k: ResearchKey, val: string) => update((d) => ({ ...d, research: { ...d.research, [k]: val } }));
  const setRat = (k: RationaleKey, val: string) => update((d) => ({ ...d, rationale: { ...d.rationale, [k]: val } }));

  // --- duplicate / exclusion check -------------------------------------------------------------
  const runCheck = useCallback(async () => {
    if (!v.workspaceId || (!v.org.organisation_name.trim() && !v.org.website.trim())) return;
    setChecking(true);
    try {
      const r = await checkProspectConflicts({
        workspaceId: v.workspaceId,
        campaignId: v.campaignId || null,
        name: v.org.organisation_name,
        website: v.org.website || null,
        emails: v.contacts.map((c) => c.email.trim()).filter(Boolean),
        project: v.org.project_name || null,
        excludeId: v.id ?? null,
      });
      setDups(r.duplicates);
      setExcl(r.exclusions);
      setDupsFromSave(false);
    } finally {
      setChecking(false);
    }
  }, [v]);

  // --- scoring ---------------------------------------------------------------------------------
  const computed = useMemo(() => {
    if (v.score.noScore) return null;
    if (!v.score.breakdownEstablished) return v.score.overall === "" ? null : Number(v.score.overall);
    return v.score.criteria.filter((c) => c.status === "awarded").reduce((s, c) => s + Number(c.points), 0);
  }, [v.score]);
  const unverifiedCount = v.score.criteria.filter((c) => c.status === "unverified").length;

  const changeCampaign = (id: string) => {
    const c = opts.campaigns.find((x) => x.id === id);
    update((d) => {
      const keepScore = c?.template?.id && c.template.id === d.score.templateId;
      return {
        ...d,
        campaignId: id,
        workspaceId: c?.workspace_id ?? d.workspaceId,
        batchId: d.batchId && opts.batches.some((b) => b.id === d.batchId && b.campaign_id === id) ? d.batchId : "",
        score: keepScore ? d.score : templateScore(c?.template ?? null),
      };
    });
  };

  // --- save ------------------------------------------------------------------------------------
  const save = useCallback(
    (saveMode: "draft" | "save", then: "stay" | "another" | "view", acknowledge = false) => {
      startSaving(async () => {
        const r = await saveProspect({
          ...v,
          batchId: v.batchId || null,
          id: v.id ?? null,
          saveMode,
          acknowledgeDuplicates: acknowledge || mode === "edit",
          score: {
            templateId: v.score.templateId || null,
            breakdownEstablished: v.score.breakdownEstablished,
            criteria: v.score.criteria.map((c) => ({ ...c, criterion_id: c.criterion_id || null, status: c.status as "awarded" })),
            overall: v.score.overall === "" ? null : Number(v.score.overall),
            note: v.score.note,
            noScore: v.score.noScore,
          },
          internal: { ...v.internal, qa_status: v.internal.qa_status as "not_reviewed", internal_priority: (v.internal.internal_priority || null) as "urgent" | "high" | "normal" | "low" | null },
          researchStatus: v.researchStatus as "in_progress" | "ready_for_review" | "internally_reviewed",
          priority: v.priority as "high" | "medium" | "low",
          confidence: v.confidence as "high" | "medium" | "low",
          findings: v.findings.map((f) => ({ ...f, basis: f.basis as "confirmed" | "reported" | "hypothesis" })),
          contacts: v.contacts.map((c) => ({ ...c, verification_status: c.verification_status as "unverified" })),
          evidence: v.evidence.map((e) => ({ ...e, reliability: e.reliability as "not_assessed" })),
        });
        if (!r.ok) {
          if (r.data?.duplicates) {
            setDups(r.data.duplicates);
            setDupsFromSave(true);
          }
          setResult({ ok: false, text: r.error ?? "Could not save.", fieldErrors: r.fieldErrors });
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
        try {
          localStorage.removeItem(storageKey);
        } catch {
          /* ignore */
        }
        setDirty(false);
        setDups([]);
        const name = v.org.organisation_name;
        if (then === "another") {
          router.push(`/admin/prospects/new?campaign=${v.campaignId}${v.batchId ? `&batch=${v.batchId}` : ""}&added=${encodeURIComponent(name)}`);
          router.refresh();
          return;
        }
        if (mode !== "edit" || then === "view") {
          router.push(`/admin/prospects/${r.data!.id}?saved=1`);
          return;
        }
        setV((cur) => ({ ...cur, lockVersion: r.data!.lockVersion }));
        setResult({ ok: true, text: saveMode === "draft" ? "Draft saved." : (r.message ?? "Saved.") });
        router.refresh();
      });
    },
    [v, mode, router, storageKey],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!saving) save(meta?.published ? "save" : "draft", "stay");
      } else if (e.key === "Enter" && mode !== "edit") {
        e.preventDefault();
        if (!saving) save("save", "another");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, saving, mode, meta?.published]);

  const sections = [
    ["sec-a", "A", "Organisation"],
    ["sec-b", "B", "Opportunity research"],
    ["sec-c", "C", "Contacts"],
    ["sec-d", "D", "Evidence"],
    ["sec-e", "E", "Outreach rationale"],
    ["sec-f", "F", "Scorecard"],
    ["sec-g", "G", "Internal operations"],
  ] as const;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save("save", "stay");
      }}
      className="grid gap-5 lg:grid-cols-[180px_minmax(0,1fr)_260px]"
      noValidate
    >
      {/* Section index */}
      <nav aria-label="Form sections" className="no-print hidden lg:block">
        <ol className="sticky top-16 space-y-0.5 text-[13px]">
          {sections.map(([id, letter, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="flex items-center gap-2 rounded-[5px] px-2 py-1 text-ink-2 hover:bg-paper-2">
                <span className="tabular w-3 text-[11.5px] font-semibold text-faint">{letter}</span>
                {label}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="min-w-0 space-y-4">
        {restore && (
          <Notice tone="caution" title="Unsaved changes found on this device">
            <p>You have edits from {timeAgo(new Date(restore.savedAt))} that were not saved.</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className={buttonClass("primary", "sm")} onClick={() => { setV({ ...restore.values, id: initial.id, lockVersion: initial.lockVersion }); setDirty(true); setRestore(null); }}>
                Restore my edits
              </button>
              <button type="button" className={buttonClass("ghost", "sm")} onClick={() => { localStorage.removeItem(storageKey); setRestore(null); }}>
                Discard them
              </button>
            </div>
          </Notice>
        )}
        {result && (
          <p role={result.ok ? "status" : "alert"} className={cx("rounded-[6px] border px-3 py-2 text-[13px]", result.ok ? "border-[#c7dfd0] bg-pos-soft text-pos" : "border-[#ecc7c1] bg-neg-soft text-neg")}>
            {result.text}
            {result.ok && mode === "edit" && v.id && <> <Link className="link" href={`/admin/prospects/${v.id}`}>View dossier</Link></>}
          </p>
        )}
        {meta?.published && (
          <Notice tone="info" title="This prospect is already published">
            Saving updates ProdDock&apos;s working copy only. The client keeps seeing the published version until you publish a revision or correction
            from the dossier. Changes to the organisation, project, primary contact or outreach rationale will need client re-approval.
            {meta.approvalStatus && <> Current approval: <strong>{labelOf(APPROVAL_STATUS, meta.approvalStatus)}</strong>.</>}
          </Notice>
        )}
        {(dups.length > 0 || excl.length > 0) && (
          <div className="rounded-[8px] border border-[#ead8ae] bg-caution-soft px-4 py-3 text-[13px] text-caution" role="alert">
            <p className="flex items-center gap-2 font-semibold"><AlertTriangle aria-hidden className="h-4 w-4" /> Check before saving</p>
            {excl.length > 0 && (
              <div className="mt-2">
                <p className="font-medium">Matches the exclusion list:</p>
                <ul className="mt-1 list-disc pl-5">
                  {excl.map((x) => (
                    <li key={x.id}>
                      {x.organisation ?? x.domain_or_email} — {labelOf(EXCLUSION_REASON, x.reason)}
                      {x.notes ? ` (${x.notes})` : ""}. Outreach will be blocked while this exclusion is active.
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {dups.length > 0 && (
              <div className="mt-2">
                <p className="font-medium">Possible duplicates in this workspace:</p>
                <ul className="mt-1 space-y-1">
                  {dups.map((d) => (
                    <li key={d.prospect_id}>
                      <Link href={`/admin/prospects/${d.prospect_id}`} target="_blank" className="link">{d.organisation_name}</Link>
                      {d.project_name && <> · {d.project_name}</>} · {d.campaign_name} · {labelOf(RESEARCH_STATUS, d.research_status)}
                      <span className="text-[12px]"> — matched on {d.reasons.join(", ")}</span>
                    </li>
                  ))}
                </ul>
                {dupsFromSave && mode !== "edit" && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={buttonClass("secondary", "sm")} disabled={saving} onClick={() => save("save", "view", true)}>
                      This is a different organisation or project — create it
                    </button>
                    <button type="button" className={buttonClass("ghost", "sm")} disabled={saving} onClick={() => save("draft", "view", true)}>
                      Save as a draft anyway
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Placement */}
        <div className="panel grid gap-3 px-4 py-4 sm:grid-cols-2">
          <F label="Campaign" htmlFor="campaign" required error={fe.campaignId}>
            <select id="campaign" value={v.campaignId} onChange={(e) => changeCampaign(e.target.value)} className="field" disabled={meta?.published}>
              <option value="">Choose a campaign…</option>
              {opts.campaigns.map((c) => (
                <option key={c.id} value={c.id}>{c.workspace_name} · {c.name}{c.is_sample ? " (sample)" : ""}</option>
              ))}
            </select>
          </F>
          <F label="Research batch" htmlFor="batch" hint={meta?.batchLocked ? "Published prospects stay in their batch." : "Optional. Only draft batches of this campaign are listed."}>
            <select id="batch" value={v.batchId} onChange={(e) => update((d) => ({ ...d, batchId: e.target.value }))} className="field" disabled={meta?.batchLocked || !v.campaignId}>
              <option value="">{meta?.batchLocked ? "Current batch" : "Not in a batch yet"}</option>
              {batchOpts.map((b) => (
                <option key={b.id} value={b.id}>{b.title}</option>
              ))}
            </select>
          </F>
          {campaign?.is_sample && <div className="sm:col-span-2"><SampleBadge /> <span className="text-[12.5px] text-mute">This campaign holds sample data.</span></div>}
        </div>

        <Card id="sec-a" letter="A" title="Organisation">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Organisation name" htmlFor="org-name" required error={fe["org.organisation_name"]}>
              <Input id="org-name" value={v.org.organisation_name} onChange={(x) => setOrg("organisation_name", x)} onBlur={runCheck} required />
            </F>
            <F label="Website" htmlFor="org-web" error={fe["org.website"]}>
              <Input id="org-web" value={v.org.website} onChange={(x) => setOrg("website", x)} onBlur={runCheck} placeholder="example.com" />
            </F>
            <F label="Industry" htmlFor="org-ind"><Input id="org-ind" value={v.org.industry} onChange={(x) => setOrg("industry", x)} /></F>
            <F label="Category or organisation type" htmlFor="org-cat"><Input id="org-cat" value={v.org.category} onChange={(x) => setOrg("category", x)} /></F>
            <F label="Country" htmlFor="org-country"><Input id="org-country" value={v.org.country} onChange={(x) => setOrg("country", x)} /></F>
            <F label="State or region" htmlFor="org-region"><Input id="org-region" value={v.org.region} onChange={(x) => setOrg("region", x)} /></F>
            <F label="City" htmlFor="org-city"><Input id="org-city" value={v.org.city} onChange={(x) => setOrg("city", x)} /></F>
            <F label="Parent company" htmlFor="org-parent"><Input id="org-parent" value={v.org.parent_company} onChange={(x) => setOrg("parent_company", x)} /></F>
            <F label="Address" htmlFor="org-addr" wide><Input id="org-addr" value={v.org.address} onChange={(x) => setOrg("address", x)} /></F>
            <F label="Specific project or development" htmlFor="org-proj" wide hint="Used for duplicate detection: the same organisation with a different project is allowed.">
              <Input id="org-proj" value={v.org.project_name} onChange={(x) => setOrg("project_name", x)} onBlur={runCheck} />
            </F>
            <F label="Short description" htmlFor="org-desc" wide><Area id="org-desc" value={v.org.description} onChange={(x) => setOrg("description", x)} /></F>
          </div>
          {checking && <p className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-mute"><Loader2 aria-hidden className="h-3 w-3 animate-spin" /> Checking for duplicates and exclusions…</p>}
        </Card>

        <Card id="sec-b" letter="B" title="Opportunity research" description="Label each key finding as a confirmed fact, reported information or your hypothesis.">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Opportunity summary" htmlFor="r-sum" wide><Area id="r-sum" value={v.research.opportunity_summary} onChange={(x) => setRes("opportunity_summary", x)} /></F>
            <F label="Specific project or development identified" htmlFor="r-proj" wide><Area id="r-proj" rows={2} value={v.research.project_identified} onChange={(x) => setRes("project_identified", x)} /></F>
            <F label="Why the organisation is relevant" htmlFor="r-rel" wide><Area id="r-rel" value={v.research.relevance} onChange={(x) => setRes("relevance", x)} /></F>
            <F label="Why now" htmlFor="r-now" wide><Area id="r-now" rows={2} value={v.research.why_now} onChange={(x) => setRes("why_now", x)} /></F>
            <F label="Relevant service" htmlFor="r-svc"><Input id="r-svc" value={v.research.relevant_service} onChange={(x) => setRes("relevant_service", x)} /></F>
            <F label="Potential business requirement" htmlFor="r-req"><Input id="r-req" value={v.research.business_requirement} onChange={(x) => setRes("business_requirement", x)} /></F>
            <F label="Project stage" htmlFor="r-stage"><Input id="r-stage" value={v.research.project_stage} onChange={(x) => setRes("project_stage", x)} /></F>
            <F label="Expected timeframe" htmlFor="r-time"><Input id="r-time" value={v.research.timeframe} onChange={(x) => setRes("timeframe", x)} /></F>
            <F label="Commercial opportunity" htmlFor="r-comm" wide><Area id="r-comm" rows={2} value={v.research.commercial_opportunity} onChange={(x) => setRes("commercial_opportunity", x)} /></F>
            <F label="Risks or uncertainties" htmlFor="r-risk"><Area id="r-risk" rows={2} value={v.research.risks} onChange={(x) => setRes("risks", x)} /></F>
            <F label="Existing supplier or competitor relationship" htmlFor="r-comp"><Area id="r-comp" rows={2} value={v.research.competitor_relationship} onChange={(x) => setRes("competitor_relationship", x)} /></F>
            <F label="Information requiring verification" htmlFor="r-ver" wide><Area id="r-ver" rows={2} value={v.research.needs_verification} onChange={(x) => setRes("needs_verification", x)} /></F>
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1 text-[13px] font-semibold">
                Key findings <InfoTip text="Each finding shows the client whether it is a confirmed fact, reported in published coverage, or ProdDock's hypothesis." />
              </h3>
              <button type="button" className={buttonClass("secondary", "sm")} onClick={() => update((d) => ({ ...d, findings: [...d.findings, { statement: "", basis: "reported", source: "" }] }))}>
                <Plus aria-hidden className="h-3.5 w-3.5" /> Add finding
              </button>
            </div>
            {v.findings.length === 0 && <p className="text-[12.5px] text-faint">No findings added.</p>}
            <ul className="space-y-2">
              {v.findings.map((f, i) => (
                <li key={i} className="grid gap-2 rounded-[6px] border border-line p-2.5 sm:grid-cols-[1fr_170px_auto]">
                  <div>
                    <label className="sr-only" htmlFor={`fi-${i}`}>Finding {i + 1}</label>
                    <textarea id={`fi-${i}`} rows={2} value={f.statement} placeholder="Statement" className="field" onChange={(e) => update((d) => { d.findings[i]!.statement = e.target.value; return d; })} />
                    <label className="sr-only" htmlFor={`fs-${i}`}>Source</label>
                    <input id={`fs-${i}`} value={f.source} placeholder="Source (optional)" className="field mt-1.5" onChange={(e) => update((d) => { d.findings[i]!.source = e.target.value; return d; })} />
                    {fe[`findings.${i}.statement`] && <p className="mt-1 text-[12px] text-neg">{fe[`findings.${i}.statement`]}</p>}
                  </div>
                  <div>
                    <label className="sr-only" htmlFor={`fb-${i}`}>Basis</label>
                    <Sel id={`fb-${i}`} value={f.basis} onChange={(x) => update((d) => { d.findings[i]!.basis = x; return d; })} opts={options(FINDING_BASIS)} />
                  </div>
                  <button type="button" aria-label={`Remove finding ${i + 1}`} className={buttonClass("ghost", "sm", "self-start")} onClick={() => update((d) => { d.findings.splice(i, 1); return d; })}>
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card id="sec-c" letter="C" title="Contacts" description="Record contacts as found. Email verification is manual; never guess an address.">
          <ul className="space-y-3">
            {v.contacts.map((c, i) => (
              <li key={i} className={cx("rounded-[8px] border p-3", c.is_primary ? "border-line-2 bg-surface-2" : "border-line")}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[13px] font-medium">
                    <input type="radio" name="primary-contact" checked={c.is_primary} onChange={() => update((d) => { d.contacts.forEach((x, j) => (x.is_primary = j === i)); return d; })} />
                    Primary contact
                  </label>
                  <span className="ml-auto flex gap-1">
                    <button type="button" aria-label="Move up" disabled={i === 0} className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => update((d) => { [d.contacts[i - 1], d.contacts[i]] = [d.contacts[i]!, d.contacts[i - 1]!]; return d; })}><ArrowUp aria-hidden className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Move down" disabled={i === v.contacts.length - 1} className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => update((d) => { [d.contacts[i + 1], d.contacts[i]] = [d.contacts[i]!, d.contacts[i + 1]!]; return d; })}><ArrowDown aria-hidden className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label={`Remove contact ${i + 1}`} className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => update((d) => { const wasPrimary = d.contacts[i]!.is_primary; d.contacts.splice(i, 1); if (wasPrimary && d.contacts[0]) d.contacts[0].is_primary = true; return d; })}><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
                  </span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <F label="Full name" htmlFor={`c-n-${i}`} error={fe[`contacts.${i}.full_name`]}><Input id={`c-n-${i}`} value={c.full_name} onChange={(x) => update((d) => { d.contacts[i]!.full_name = x; return d; })} /></F>
                  <F label="Job title" htmlFor={`c-t-${i}`}><Input id={`c-t-${i}`} value={c.job_title} onChange={(x) => update((d) => { d.contacts[i]!.job_title = x; return d; })} /></F>
                  <F label="Department" htmlFor={`c-d-${i}`}><Input id={`c-d-${i}`} value={c.department} onChange={(x) => update((d) => { d.contacts[i]!.department = x; return d; })} /></F>
                  <F label="Email address" htmlFor={`c-e-${i}`} error={fe[`contacts.${i}.email`]}><Input id={`c-e-${i}`} type="email" value={c.email} onBlur={runCheck} onChange={(x) => update((d) => { d.contacts[i]!.email = x; return d; })} /></F>
                  <F label="Email verification" htmlFor={`c-v-${i}`}><Sel id={`c-v-${i}`} value={c.verification_status} onChange={(x) => update((d) => { d.contacts[i]!.verification_status = x; return d; })} opts={options(VERIFICATION_STATUS)} /></F>
                  <F label="Last verified" htmlFor={`c-lv-${i}`}><Input id={`c-lv-${i}`} type="date" value={c.last_verified_on} onChange={(x) => update((d) => { d.contacts[i]!.last_verified_on = x; return d; })} /></F>
                  <F label="Professional profile URL" htmlFor={`c-p-${i}`} error={fe[`contacts.${i}.profile_url`]}><Input id={`c-p-${i}`} value={c.profile_url} onChange={(x) => update((d) => { d.contacts[i]!.profile_url = x; return d; })} /></F>
                  <F label="Phone" htmlFor={`c-ph-${i}`}><Input id={`c-ph-${i}`} value={c.phone} onChange={(x) => update((d) => { d.contacts[i]!.phone = x; return d; })} /></F>
                  <F label="Source of contact information" htmlFor={`c-s-${i}`}><Input id={`c-s-${i}`} value={c.source} onChange={(x) => update((d) => { d.contacts[i]!.source = x; return d; })} /></F>
                  <div className="sm:col-span-3">
                    <F label="Why this person is relevant" htmlFor={`c-r-${i}`}><Area id={`c-r-${i}`} rows={2} value={c.relevance} onChange={(x) => update((d) => { d.contacts[i]!.relevance = x; return d; })} /></F>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <button type="button" className={buttonClass("secondary", "sm", "mt-3")} onClick={() => update((d) => ({ ...d, contacts: [...d.contacts, emptyContact(d.contacts.length === 0)] }))}>
            <Plus aria-hidden className="h-3.5 w-3.5" /> Add {v.contacts.length ? "alternative" : ""} contact
          </button>
        </Card>

        <Card id="sec-d" letter="D" title="Evidence" description="Sources the client can check. Rate reliability honestly; leave it as not assessed if unsure.">
          <ul className="space-y-3">
            {v.evidence.map((e, i) => (
              <li key={i} className="rounded-[8px] border border-line p-3">
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <F label="Source title" htmlFor={`e-t-${i}`} required error={fe[`evidence.${i}.title`]}><Input id={`e-t-${i}`} value={e.title} onChange={(x) => update((d) => { d.evidence[i]!.title = x; return d; })} /></F>
                  </div>
                  <F label="Publication or source name" htmlFor={`e-p-${i}`}><Input id={`e-p-${i}`} value={e.publication} onChange={(x) => update((d) => { d.evidence[i]!.publication = x; return d; })} /></F>
                  <div className="sm:col-span-2">
                    <F label="URL" htmlFor={`e-u-${i}`} error={fe[`evidence.${i}.url`]}><Input id={`e-u-${i}`} value={e.url} onChange={(x) => update((d) => { d.evidence[i]!.url = x; return d; })} /></F>
                  </div>
                  <F label="Reliability" htmlFor={`e-r-${i}`}><Sel id={`e-r-${i}`} value={e.reliability} onChange={(x) => update((d) => { d.evidence[i]!.reliability = x; return d; })} opts={options(EVIDENCE_RELIABILITY)} /></F>
                  <F label="Publication date" htmlFor={`e-pd-${i}`}><Input id={`e-pd-${i}`} type="date" value={e.published_on} onChange={(x) => update((d) => { d.evidence[i]!.published_on = x; return d; })} /></F>
                  <F label="Date accessed" htmlFor={`e-ad-${i}`}><Input id={`e-ad-${i}`} type="date" value={e.accessed_on} onChange={(x) => update((d) => { d.evidence[i]!.accessed_on = x; return d; })} /></F>
                  <div />
                  <div className="sm:col-span-3"><F label="Key finding from this source" htmlFor={`e-f-${i}`}><Area id={`e-f-${i}`} rows={2} value={e.finding} onChange={(x) => update((d) => { d.evidence[i]!.finding = x; return d; })} /></F></div>
                  <div className="sm:col-span-3"><F label="Note" htmlFor={`e-n-${i}`}><Input id={`e-n-${i}`} value={e.note} onChange={(x) => update((d) => { d.evidence[i]!.note = x; return d; })} /></F></div>
                </div>
                <button type="button" className={buttonClass("ghost", "sm", "mt-2")} onClick={() => update((d) => { d.evidence.splice(i, 1); return d; })}>
                  <Trash2 aria-hidden className="h-3.5 w-3.5" /> Remove source
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className={buttonClass("secondary", "sm", v.evidence.length ? "mt-3" : "")} onClick={() => update((d) => ({ ...d, evidence: [...d.evidence, emptyEvidence()] }))}>
            <Plus aria-hidden className="h-3.5 w-3.5" /> Add source
          </button>
          <p className="hint mt-2">Files can be attached from the dossier once the prospect is saved.</p>
        </Card>

        <Card id="sec-e" letter="E" title="Outreach rationale">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Primary reason for contacting" htmlFor="ra-1" wide><Area id="ra-1" rows={2} value={v.rationale.primary_reason} onChange={(x) => setRat("primary_reason", x)} /></F>
            <F label="Recommended opening approach" htmlFor="ra-5" wide><Area id="ra-5" rows={2} value={v.rationale.opening_approach} onChange={(x) => setRat("opening_approach", x)} /></F>
            <F label="Suggested positioning" htmlFor="ra-2"><Area id="ra-2" rows={2} value={v.rationale.positioning} onChange={(x) => setRat("positioning", x)} /></F>
            <F label="Personalisation angle" htmlFor="ra-3"><Area id="ra-3" rows={2} value={v.rationale.personalisation_angle} onChange={(x) => setRat("personalisation_angle", x)} /></F>
            <F label="Proposed value proposition" htmlFor="ra-4"><Area id="ra-4" rows={2} value={v.rationale.value_proposition} onChange={(x) => setRat("value_proposition", x)} /></F>
            <F label="Relevant client service" htmlFor="ra-6"><Area id="ra-6" rows={2} value={v.rationale.client_service} onChange={(x) => setRat("client_service", x)} /></F>
            <F label="Suggested next action" htmlFor="ra-7"><Area id="ra-7" rows={2} value={v.rationale.suggested_next_action} onChange={(x) => setRat("suggested_next_action", x)} /></F>
            <F label="Potential objections" htmlFor="ra-8"><Area id="ra-8" rows={2} value={v.rationale.objections} onChange={(x) => setRat("objections", x)} /></F>
          </div>
          <div className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <F label="Priority" htmlFor="prio"><Sel id="prio" value={v.priority} onChange={(x) => update((d) => ({ ...d, priority: x }))} opts={options(PRIORITY)} /></F>
            <F label="Confidence" htmlFor="conf"><Sel id="conf" value={v.confidence} onChange={(x) => update((d) => ({ ...d, confidence: x }))} opts={options(CONFIDENCE)} /></F>
          </div>
        </Card>

        <Card
          id="sec-f"
          letter="F"
          title="Scorecard"
          description={template ? `Manual scoring using “${template.name}” (version ${template.version}). Points come from the campaign scorecard.` : "This campaign has no scorecard yet. Configure one on the campaign page."}
        >
          <label className="mb-3 inline-flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={v.score.noScore} onChange={(e) => update((d) => ({ ...d, score: { ...d.score, noScore: e.target.checked } }))} />
            Not scored yet
          </label>
          {!v.score.noScore && (
            <>
              <label className="mb-3 ml-5 inline-flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={!v.score.breakdownEstablished}
                  onChange={(e) => update((d) => ({ ...d, score: { ...d.score, breakdownEstablished: !e.target.checked } }))}
                />
                Only an overall score is established (no per-criterion breakdown)
              </label>
              {v.score.breakdownEstablished ? (
                v.score.criteria.length === 0 ? (
                  <p className="text-[13px] text-faint">No criteria. Add a scorecard to the campaign first, or record an overall score only.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead>
                        <tr className="text-left text-[12px] text-mute">
                          <th className="py-1.5 pr-2 font-medium">Criterion</th>
                          <th className="w-14 py-1.5 pr-2 text-right font-medium">Points</th>
                          <th className="w-[150px] py-1.5 pr-2 font-medium">Assessment</th>
                          <th className="py-1.5 font-medium">Justification</th>
                        </tr>
                      </thead>
                      <tbody>
                        {v.score.criteria.map((c, i) => (
                          <tr key={i} className="border-t border-line align-top">
                            <td className="py-2 pr-2">
                              {c.label}
                              {template?.criteria.find((t) => t.id === c.criterion_id)?.description && (
                                <span className="block text-[12px] text-mute">{template.criteria.find((t) => t.id === c.criterion_id)!.description}</span>
                              )}
                            </td>
                            <td className="tabular py-2 pr-2 text-right text-mute">{c.points > 0 ? `+${c.points}` : c.points}</td>
                            <td className="py-2 pr-2">
                              <label className="sr-only" htmlFor={`sc-${i}`}>Assessment for {c.label}</label>
                              <select id={`sc-${i}`} value={c.status} className="field" onChange={(e) => update((d) => { d.score.criteria[i]!.status = e.target.value; return d; })}>
                                <option value="awarded">{c.points < 0 ? "Applies (deduct)" : "Met"}</option>
                                <option value="not_awarded">{c.points < 0 ? "Does not apply" : "Not met"}</option>
                                <option value="unverified">Unverified</option>
                              </select>
                            </td>
                            <td className="py-2">
                              <label className="sr-only" htmlFor={`sj-${i}`}>Justification for {c.label}</label>
                              <input id={`sj-${i}`} value={c.justification} className="field" onChange={(e) => update((d) => { d.score.criteria[i]!.justification = e.target.value; return d; })} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <F label="Overall score" htmlFor="overall" hint="Recorded as given. No breakdown will be shown to the client.">
                  <input id="overall" type="number" step="0.5" value={v.score.overall} onChange={(e) => update((d) => ({ ...d, score: { ...d.score, overall: e.target.value } }))} className="field max-w-[140px]" />
                </F>
              )}
              <div className="mt-3">
                <F label="Scoring note" htmlFor="score-note"><Input id="score-note" value={v.score.note} onChange={(x) => update((d) => ({ ...d, score: { ...d.score, note: x } }))} /></F>
              </div>
            </>
          )}
        </Card>

        <Card id="sec-g" letter="G" title="Internal operations" internal>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Assigned researcher" htmlFor="g-res"><Sel id="g-res" value={v.internal.assigned_researcher_id} blank="Unassigned" onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, assigned_researcher_id: x } }))} opts={opts.staff.map((s) => ({ value: s.id, label: s.full_name }))} /></F>
            <F label="Research completed on" htmlFor="g-date"><Input id="g-date" type="date" value={v.internal.research_completed_on} onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, research_completed_on: x } }))} /></F>
            <F label="Quality assurance" htmlFor="g-qa"><Sel id="g-qa" value={v.internal.qa_status} onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, qa_status: x } }))} opts={options(QA_STATUS)} /></F>
            <F label="Internal priority" htmlFor="g-prio"><Sel id="g-prio" value={v.internal.internal_priority} blank="Not set" onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, internal_priority: x } }))} opts={[{ value: "urgent", label: "Urgent" }, { value: "high", label: "High" }, { value: "normal", label: "Normal" }, { value: "low", label: "Low" }]} /></F>
            <F label="Internal notes" htmlFor="g-notes" wide><Area id="g-notes" value={v.internal.internal_notes} onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, internal_notes: x } }))} /></F>
            <F label="Information still required" htmlFor="g-info" wide><Area id="g-info" rows={2} value={v.internal.info_required} onChange={(x) => update((d) => ({ ...d, internal: { ...d.internal, info_required: x } }))} /></F>
          </div>
        </Card>
      </div>

      {/* Action rail */}
      <aside className="no-print">
        <div className="panel sticky top-16 space-y-3 px-4 py-4">
          <div>
            <p className="text-[12px] text-mute">Score</p>
            <p className="tabular text-[22px] font-semibold leading-tight">
              {computed === null ? <span className="text-[15px] font-medium text-faint">Not scored</span> : formatScore(computed, template?.max_score ?? null)}
            </p>
            {computed !== null && template && computed < Number(template.threshold) && <p className="text-[12px] text-caution">Below threshold of {template.threshold}</p>}
            {v.score.breakdownEstablished && !v.score.noScore && unverifiedCount > 0 && <p className="text-[12px] text-mute">{unverifiedCount} criteria unverified (scored 0)</p>}
          </div>
          {!meta?.published && (
            <div>
              <label className="label" htmlFor="rstatus">Research status when saved</label>
              <select id="rstatus" value={v.researchStatus} onChange={(e) => update((d) => ({ ...d, researchStatus: e.target.value }))} className="field">
                <option value="in_progress">Research in progress</option>
                <option value="ready_for_review">Ready for internal review</option>
                <option value="internally_reviewed">Internally reviewed</option>
              </select>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Button type="submit" variant="primary" disabled={saving || !v.campaignId}>
              {saving && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
              {mode === "edit" ? "Save changes" : "Save prospect"}
            </Button>
            {mode !== "edit" && (
              <Button type="button" disabled={saving || !v.campaignId} onClick={() => save("save", "another")}>Save and add another</Button>
            )}
            {!meta?.published && (
              <Button type="button" variant="ghost" disabled={saving || !v.campaignId} onClick={() => save("draft", mode === "edit" ? "stay" : "view")}>Save as draft</Button>
            )}
            {mode === "edit" && v.id && (
              <Link href={`/admin/prospects/new?from=${v.id}`} className={buttonClass("ghost", "md")}>
                <Copy aria-hidden className="h-3.5 w-3.5" /> Duplicate as new prospect
              </Link>
            )}
          </div>
          <div className="space-y-1 border-t border-line pt-3 text-[12px] text-mute">
            <p><Kbd>⌘</Kbd> <Kbd>S</Kbd> {meta?.published ? "save" : "save draft"}</p>
            {mode !== "edit" && <p><Kbd>⌘</Kbd> <Kbd>↵</Kbd> save and add another</p>}
            <p>{dirty ? "Unsaved changes are kept on this device until you save." : "No unsaved changes."}</p>
          </div>
        </div>
      </aside>
    </form>
  );
}
