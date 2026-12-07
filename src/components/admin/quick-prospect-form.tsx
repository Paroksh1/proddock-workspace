"use client";
import Link from "next/link";
import { useId, useRef, useState, useTransition } from "react";
import { Button, Notice, cx } from "@/components/ui";
import { quickSaveProspect, type QuickProspect } from "@/server/actions/quick";
import type { DuplicateMatch } from "@/server/actions/prospects";

export interface QuickCampaign {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  scoreMax: number | null;
}
export interface QuickBatch { id: string; title: string; campaign_id: string }

type Fields = Omit<QuickProspect, "workspaceId" | "campaignId" | "id" | "lockVersion">;
const EMPTY: Fields = {
  organisation_name: "", website: "", location: "", opportunity: "", details: "", why_selected: "", contact_name: "", contact_title: "",
  contact_email: "", suggested_approach: "", score: "", source_title: "", source_url: "", note: "",
};

/**
 * Quick Add: the few fields used every day. Campaign, batch, research date, researcher and scorecard
 * are inherited. Everything else stays available in the full form ("Advanced edit").
 */
export function QuickProspectForm({
  campaigns,
  batches,
  initial,
  initialCampaignId,
  mode = "new",
  breakdownLocked = false,
  onSaved,
  advancedHref,
}: {
  campaigns: QuickCampaign[];
  batches: QuickBatch[];
  initial?: Partial<QuickProspect>;
  initialCampaignId?: string | null;
  mode?: "new" | "edit";
  breakdownLocked?: boolean;
  onSaved?: (id: string) => void;
  advancedHref?: string;
}) {
  const uid = useId();
  const [campaignId, setCampaignId] = useState(initial?.campaignId ?? initialCampaignId ?? (campaigns.length === 1 ? campaigns[0]!.id : ""));
  const [batch, setBatch] = useState(initial?.batch ?? "today");
  const [f, setF] = useState<Fields>({ ...EMPTY, ...stripIds(initial) });
  const [keepAsDraft, setKeepAsDraft] = useState(false);
  const [dups, setDups] = useState<DuplicateMatch[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; id?: string } | null>(null);
  const [pending, start] = useTransition();
  const firstRef = useRef<HTMLInputElement>(null);
  const campaign = campaigns.find((c) => c.id === campaignId);
  const set = (k: keyof Fields) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = (another: boolean, acknowledge = false) => {
    if (!campaign) {
      setErrors({ campaignId: "Choose the campaign." });
      return;
    }
    setMsg(null);
    start(async () => {
      const r = await quickSaveProspect({
        ...f, id: initial?.id ?? null, lockVersion: initial?.lockVersion, workspaceId: campaign.workspaceId, campaignId: campaign.id,
        batch, keepAsDraft, acknowledgeDuplicates: acknowledge,
      });
      setErrors(r.fieldErrors ?? {});
      if (!r.ok) {
        if (r.data?.duplicates?.length) setDups(r.data.duplicates);
        setMsg({ ok: false, text: r.error ?? "Not saved." });
        return;
      }
      setDups(null);
      setMsg({ ok: true, text: `${f.organisation_name}: ${r.message ?? "saved"}`, id: r.data?.id });
      if (another) {
        setF(EMPTY);
        setKeepAsDraft(false);
        firstRef.current?.focus();
      } else onSaved?.(r.data!.id);
    });
  };

  const field = (k: keyof Fields, label: string, opts: { hint?: string; required?: boolean; long?: boolean; type?: string; placeholder?: string; span?: boolean; inputRef?: React.Ref<HTMLInputElement>; disabled?: boolean } = {}) => {
    const id = `${uid}-${k}`;
    return (
      <div className={cx(opts.span && "sm:col-span-2")}>
        <label className="label" htmlFor={id}>{label}{opts.required ? <span className="text-negative"> *</span> : <span className="font-normal text-faint"> (optional)</span>}</label>
        {opts.long
          ? <textarea id={id} className="field min-h-[64px]" value={f[k] as string} onChange={set(k)} placeholder={opts.placeholder} />
          : <input id={id} ref={opts.inputRef} type={opts.type ?? "text"} className="field" value={f[k] as string} onChange={set(k)} placeholder={opts.placeholder} disabled={opts.disabled} aria-invalid={!!errors[k]} />}
        {errors[k] ? <p className="mt-1 text-[12px] text-negative">{errors[k]}</p> : opts.hint ? <p className="hint">{opts.hint}</p> : null}
      </div>
    );
  };

  const openBatches = batches.filter((b) => b.campaign_id === campaignId);

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(false); }} className="space-y-4">
      {mode === "new" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor={`${uid}-campaign`}>Campaign<span className="text-negative"> *</span></label>
            <select id={`${uid}-campaign`} className="field" value={campaignId} onChange={(e) => { setCampaignId(e.target.value); setBatch("today"); }}>
              <option value="">Choose…</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.workspaceName} · {c.name}</option>)}
            </select>
            {errors.campaignId && <p className="mt-1 text-[12px] text-negative">{errors.campaignId}</p>}
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-batch`}>Batch</label>
            <select id={`${uid}-batch`} className="field" value={batch} onChange={(e) => setBatch(e.target.value)}>
              <option value="today">Today&apos;s draft batch</option>
              {openBatches.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
              <option value="none">No batch yet</option>
            </select>
            <p className="hint">Workspace, research date, researcher (you) and scorecard are filled in automatically.</p>
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {field("organisation_name", "Organisation name", { required: true, inputRef: firstRef })}
        {field("website", "Website", { placeholder: "example.com" })}
        {field("location", "Location", { placeholder: "e.g. Sector 88A, Gurugram", hint: "City last, after a comma." })}
        {field("opportunity", "Opportunity or project", { placeholder: "e.g. Club Elixir racket courts", hint: "The specific project or need, not the company." })}
        {field("why_selected", "Reason for selection", { long: true, span: true, hint: "Why this organisation fits the client. Shown to the client." })}
        {field("contact_name", "Primary contact")}
        {field("contact_title", "Contact job title", { placeholder: "e.g. Head of Projects" })}
        {field("contact_email", "Business email", { type: "email", hint: "Only if published. Never guess an address." })}
        {field("score", campaign?.scoreMax ? `Fit score (out of ${campaign.scoreMax})` : "Fit score", { placeholder: campaign?.scoreMax ? `e.g. 7/${campaign.scoreMax}` : "e.g. 7/9", disabled: breakdownLocked, hint: breakdownLocked ? "Scored by criteria: change it in Advanced edit." : "Points against the campaign scorecard." })}
        {field("suggested_approach", "Suggested approach", { long: true, span: true, hint: "How to open the first email." })}
        {field("source_title", "Research source", { placeholder: "e.g. The Realty Today, 10 Sep 2026" })}
        {field("source_url", "Source link", { placeholder: "https://…" })}
        {field("details", "Project details", { long: true, span: true })}
        {field("note", "Short note (ProdDock only)", { long: true, span: true, hint: "Private. Never shown to the client." })}
      </div>

      {dups && (
        <Notice tone="caution" title="Possible duplicate">
          <ul className="list-disc pl-5">{dups.map((d) => <li key={d.prospect_id}><Link className="underline" href={`/admin/prospects/${d.prospect_id}`} target="_blank">{d.organisation_name}</Link> ({d.campaign_name}): {d.reasons.join(", ")}</li>)}</ul>
          <Button size="sm" className="mt-2" onClick={() => save(false, true)} type="button">It is different: save anyway</Button>
        </Notice>
      )}
      {msg && !dups && (
        <Notice tone={msg.ok ? "positive" : "negative"}>
          {msg.text} {msg.ok && msg.id && <Link className="underline" href={`/admin/prospects/${msg.id}`}>Open</Link>}
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={pending}>{pending ? "Saving…" : mode === "edit" ? "Save changes" : "Save"}</Button>
        {mode === "new" && <Button type="button" onClick={() => save(true)} disabled={pending}>Save and add another</Button>}
        {mode === "new" && (
          <label className="ml-1 flex items-center gap-1.5 text-[13px] text-ink-2">
            <input type="checkbox" checked={keepAsDraft} onChange={(e) => setKeepAsDraft(e.target.checked)} /> Still researching (keep as draft)
          </label>
        )}
        <span className="flex-1" />
        {advancedHref && <Link href={advancedHref} className="text-[13px] text-mute underline hover:text-ink">Advanced edit: contacts, evidence, criteria, internal fields →</Link>}
      </div>
    </form>
  );
}

function stripIds(v: Partial<QuickProspect> | undefined): Partial<Fields> {
  if (!v) return {};
  const { id: _i, lockVersion: _l, workspaceId: _w, campaignId: _c, ...rest } = v;
  void _i; void _l; void _w; void _c;
  return Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, x ?? ""])) as Partial<Fields>;
}
