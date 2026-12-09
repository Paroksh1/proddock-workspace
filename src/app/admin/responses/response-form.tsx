"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { recordResponse } from "@/server/actions/outreach";
import { options, RESPONSE_CATEGORY, OUTCOME } from "@/lib/labels";

export function ResponseForm({ prospects, staff, defaultProspect, now, tz }: { prospects: { id: string; label: string; timezone: string; contacts: { id: string; name: string }[] }[]; staff: { id: string; full_name: string }[]; defaultProspect: string; now: string; tz: string }) {
  const [pid, setPid] = useState(defaultProspect);
  const [cat, setCat] = useState("positive_interest");
  const p = prospects.find((x) => x.id === pid);
  return (
    <ActionForm action={recordResponse} resetOnSuccess>
      <div className="space-y-3">
        <div><label className="label" htmlFor="r-p">Prospect</label>
          <select id="r-p" name="prospectId" value={pid} onChange={(e) => setPid(e.target.value)} required className="field"><option value="">Choose…</option>{prospects.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="r-c">From</label>
            <select id="r-c" key={pid} name="contactId" defaultValue={p?.contacts.length === 1 ? p.contacts[0]!.id : ""} className="field"><option value="">Someone else</option>{p?.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className="label" htmlFor="r-cn">Name (if someone else)</label><input id="r-cn" name="contactName" className="field" /></div>
        </div>
        <div><label className="label" htmlFor="r-at">Received ({p?.timezone ?? tz})</label><input id="r-at" name="receivedAt" type="datetime-local" defaultValue={now} required className="field" /></div>
        <div><label className="label" htmlFor="r-cat">Category</label>
          <select id="r-cat" name="category" value={cat} onChange={(e) => setCat(e.target.value)} className="field">{options(RESPONSE_CATEGORY).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          {cat === "unsubscribe" && (
            <fieldset className="mt-2 rounded-md border border-line px-3 py-2 text-[13px]">
              <legend className="px-1 text-[12.5px] font-medium">Suppression scope</legend>
              <label className="flex items-center gap-2"><input type="radio" name="suppressionScope" value="organisation" defaultChecked /> Whole organisation — the prospect is marked do not contact</label>
              <label className="flex items-center gap-2"><input type="radio" name="suppressionScope" value="contact" /> This contact&apos;s address only (choose the contact under From)</label>
              <p className="hint text-neg">A suppression is recorded with today&apos;s request date. Pending outreach is paused, and no research import can reintroduce the suppressed recipient.</p>
            </fieldset>
          )}
          {cat === "out_of_office" && <p className="hint">Out-of-office replies are excluded from response rates.</p>}</div>
        <div><label className="label" htmlFor="r-s">Subject</label><input id="r-s" name="subject" className="field" /></div>
        <div><label className="label" htmlFor="r-body">Response content</label><textarea id="r-body" name="content" rows={5} required className="field" /></div>
        <div><label className="label" htmlFor="r-int">ProdDock interpretation</label><textarea id="r-int" name="interpretation" rows={2} className="field" /></div>
        <div><label className="label" htmlFor="r-rec">Recommended next action</label><input id="r-rec" name="recommendedAction" className="field" /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="r-as">Assigned to</label><select id="r-as" name="assignedTo" className="field"><option value="">Nobody</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
          <div><label className="label" htmlFor="r-out">Set outcome</label><select id="r-out" name="outcome" className="field"><option value="">Suggested for category</option>{options(OUTCOME).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        </div>
        <div className="flex flex-col gap-1.5 text-[13px]">
          <label className="inline-flex items-center gap-2"><input type="checkbox" name="followUpRequired" /> Follow-up required</label>
          <label className="inline-flex items-center gap-2"><input type="checkbox" name="clientAttention" /> Needs the client&apos;s attention (notifies them)</label>
        </div>
        <SubmitButton>Record response</SubmitButton>
      </div>
    </ActionForm>
  );
}
