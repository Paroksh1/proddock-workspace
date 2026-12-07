"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveMeeting, saveOpportunity } from "@/server/actions/outreach";
import { Modal } from "@/components/client/confirm";
import { buttonClass } from "@/components/ui";
import { options, MEETING_STATUS, OPPORTUNITY_STAGE } from "@/lib/labels";

export type ProspectOpt = { id: string; label: string; timezone: string; opportunities: { id: string; description: string }[] };

export interface MeetingValues {
  id?: string; prospectId: string; opportunityId: string; title: string; contactName: string; startsAt: string; timezone: string; location: string;
  status: string; participants: string; objective: string; prepNotes: string; outcome: string; nextAction: string;
}

export function MeetingForm({ prospects, initial }: { prospects: ProspectOpt[]; initial: MeetingValues }) {
  const [pid, setPid] = useState(initial.prospectId);
  const p = prospects.find((x) => x.id === pid);
  return (
    <ActionForm action={saveMeeting} resetOnSuccess={!initial.id}>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="m-p">Prospect</label>
          <select id="m-p" name="prospectId" value={pid} onChange={(e) => setPid(e.target.value)} required className="field" disabled={!!initial.id}><option value="">Choose…</option>{prospects.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
          {initial.id && <input type="hidden" name="prospectId" value={pid} />}</div>
        <div className="sm:col-span-2"><label className="label" htmlFor="m-t">Title</label><input id="m-t" name="title" defaultValue={initial.title} required className="field" /></div>
        <div><label className="label" htmlFor="m-at">Date and time</label><input id="m-at" name="startsAt" type="datetime-local" defaultValue={initial.startsAt} required className="field" /></div>
        <div><label className="label" htmlFor="m-tz">Time zone of the meeting</label><input id="m-tz" name="timezone" defaultValue={initial.timezone || p?.timezone || "UTC"} required className="field" /></div>
        <div><label className="label" htmlFor="m-s">Status</label><select id="m-s" name="status" defaultValue={initial.status} className="field">{options(MEETING_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div><label className="label" htmlFor="m-o">Opportunity</label><select id="m-o" name="opportunityId" defaultValue={initial.opportunityId} className="field"><option value="">None</option>{p?.opportunities.map((o) => <option key={o.id} value={o.id}>{o.description.slice(0, 60)}</option>)}</select></div>
        <div><label className="label" htmlFor="m-c">Prospect contact</label><input id="m-c" name="contactName" defaultValue={initial.contactName} className="field" /></div>
        <div><label className="label" htmlFor="m-l">Location or link</label><input id="m-l" name="location" defaultValue={initial.location} className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="m-pa">Participants</label><input id="m-pa" name="participants" defaultValue={initial.participants} className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="m-ob">Objective</label><textarea id="m-ob" name="objective" rows={2} defaultValue={initial.objective} className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="m-prep">Preparation notes (shared with the client)</label><textarea id="m-prep" name="prepNotes" rows={3} defaultValue={initial.prepNotes} className="field" /></div>
        {initial.id && <>
          <div className="sm:col-span-2"><label className="label" htmlFor="m-out">Meeting outcome</label><textarea id="m-out" name="outcome" rows={3} defaultValue={initial.outcome} className="field" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="m-next">Next action</label><input id="m-next" name="nextAction" defaultValue={initial.nextAction} className="field" /></div>
        </>}
      </div>
      <p className="hint mt-2">Meetings are recorded here only; no calendar invitation is sent. Confirming a meeting notifies the client in the app.</p>
      <div className="mt-3"><SubmitButton>{initial.id ? "Save meeting" : "Add meeting"}</SubmitButton></div>
    </ActionForm>
  );
}

export interface OppValues { id?: string; prospectId: string; contactName: string; description: string; relevantService: string; qualificationNotes: string; stage: string; nextAction: string; ownerId: string; estimatedValue: string; valueCurrency: string; clientInvolvement: boolean }

export function OpportunityForm({ prospects, staff, initial, onDone }: { prospects: ProspectOpt[]; staff: { id: string; full_name: string }[]; initial: OppValues; onDone?: () => void }) {
  return (
    <ActionForm action={saveOpportunity} resetOnSuccess={!initial.id} onSuccess={onDone}>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor={`o-p-${initial.id}`}>Prospect</label>
          {initial.id ? <><input type="hidden" name="prospectId" value={initial.prospectId} /><input className="field" readOnly value={prospects.find((p) => p.id === initial.prospectId)?.label ?? ""} /></> :
            <select id={`o-p-${initial.id}`} name="prospectId" defaultValue={initial.prospectId} required className="field"><option value="">Choose…</option>{prospects.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>}</div>
        <div className="sm:col-span-2"><label className="label" htmlFor={`o-d-${initial.id}`}>Opportunity</label><textarea id={`o-d-${initial.id}`} name="description" rows={2} defaultValue={initial.description} required className="field" /></div>
        <div><label className="label" htmlFor={`o-s-${initial.id}`}>Stage</label><select id={`o-s-${initial.id}`} name="stage" defaultValue={initial.stage} className="field">{options(OPPORTUNITY_STAGE).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div><label className="label" htmlFor={`o-c-${initial.id}`}>Contact</label><input id={`o-c-${initial.id}`} name="contactName" defaultValue={initial.contactName} className="field" /></div>
        <div><label className="label" htmlFor={`o-svc-${initial.id}`}>Relevant service</label><input id={`o-svc-${initial.id}`} name="relevantService" defaultValue={initial.relevantService} className="field" /></div>
        <div><label className="label" htmlFor={`o-own-${initial.id}`}>Owner</label><select id={`o-own-${initial.id}`} name="ownerId" defaultValue={initial.ownerId} className="field"><option value="">Unassigned</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
        <div><label className="label" htmlFor={`o-v-${initial.id}`}>Estimated value (optional)</label><input id={`o-v-${initial.id}`} name="estimatedValue" type="number" min="0" step="any" defaultValue={initial.estimatedValue} className="field" /></div>
        <div><label className="label" htmlFor={`o-cur-${initial.id}`}>Currency</label><input id={`o-cur-${initial.id}`} name="valueCurrency" defaultValue={initial.valueCurrency} className="field" placeholder="INR" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor={`o-q-${initial.id}`}>Qualification notes (shared with the client)</label><textarea id={`o-q-${initial.id}`} name="qualificationNotes" rows={2} defaultValue={initial.qualificationNotes} className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor={`o-n-${initial.id}`}>Next action</label><input id={`o-n-${initial.id}`} name="nextAction" defaultValue={initial.nextAction} className="field" /></div>
        <label className="inline-flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" name="clientInvolvement" defaultChecked={initial.clientInvolvement} /> Client involvement required</label>
      </div>
      <div className="mt-3"><SubmitButton>{initial.id ? "Save opportunity" : "Add opportunity"}</SubmitButton></div>
    </ActionForm>
  );
}

export function EditOpportunity(props: { prospects: ProspectOpt[]; staff: { id: string; full_name: string }[]; initial: OppValues }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setOpen(true)}>Edit</button>
      <Modal open={open} onOpenChange={setOpen} title="Edit opportunity" wide><OpportunityForm {...props} onDone={() => setOpen(false)} /></Modal>
    </>
  );
}
