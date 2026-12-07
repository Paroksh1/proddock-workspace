"use client";
import { useId, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { recordResponse } from "@/server/actions/outreach";
import { RESPONSE_CATEGORY } from "@/lib/labels";

export interface ResponseProspect { id: string; name: string; campaign: string; contact: string | null; tz: string }

function nowLocal(tz: string) {
  const d = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}`;
}

/**
 * Quick Record Response: prospect, date, category and the reply content. Interpretation, next steps
 * and client attention are optional and tucked away.
 */
export function QuickResponseForm({ prospects, prospectId, onDone }: { prospects: ResponseProspect[]; prospectId?: string; onDone?: () => void }) {
  const uid = useId();
  const [pid, setPid] = useState(prospectId ?? (prospects.length === 1 ? prospects[0]!.id : ""));
  const p = prospects.find((x) => x.id === pid);
  return (
    <ActionForm action={recordResponse} onSuccess={() => onDone?.()} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${uid}-p`}>Prospect<span className="text-negative"> *</span></label>
          <select id={`${uid}-p`} name="prospectId" className="field" value={pid} onChange={(e) => setPid(e.target.value)} required>
            <option value="">Choose…</option>
            {prospects.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.campaign}</option>)}
          </select>
          {prospects.length === 0 && <p className="hint">Only contacted prospects can receive a response.</p>}
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-d`}>Received<span className="text-negative"> *</span></label>
          <input id={`${uid}-d`} key={pid} type="datetime-local" name="receivedAt" className="field" defaultValue={p ? nowLocal(p.tz) : ""} required />
          <p className="hint">In the client&apos;s time zone{p ? ` (${p.tz})` : ""}.</p>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-c`}>Reply category<span className="text-negative"> *</span></label>
          <select id={`${uid}-c`} name="category" className="field" required defaultValue="">
            <option value="" disabled>Choose…</option>
            {Object.entries(RESPONSE_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${uid}-t`}>Reply content<span className="text-negative"> *</span></label>
          <textarea id={`${uid}-t`} name="content" className="field min-h-[90px]" required placeholder="Paste the reply, or summarise it accurately." />
          <p className="hint">Shown to the client in Conversations. &quot;Unsubscribe&quot; also marks the prospect do not contact.</p>
        </div>
        {p?.contact && <input type="hidden" name="contactName" value={p.contact} />}
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer text-ink-2">More details (optional): subject, interpretation, next action</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label" htmlFor={`${uid}-s`}>Subject</label><input id={`${uid}-s`} name="subject" className="field" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`${uid}-i`}>ProdDock interpretation (shown to the client)</label><textarea id={`${uid}-i`} name="interpretation" className="field min-h-[60px]" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`${uid}-a`}>Recommended next action</label><textarea id={`${uid}-a`} name="recommendedAction" className="field min-h-[50px]" /></div>
          <label className="flex items-center gap-2"><input type="checkbox" name="followUpRequired" /> Follow-up required</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="clientAttention" /> Ask the client for input</label>
        </div>
      </details>
      <SubmitButton>Record response</SubmitButton>
    </ActionForm>
  );
}
