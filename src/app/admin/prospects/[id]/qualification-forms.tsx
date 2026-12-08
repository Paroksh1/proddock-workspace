"use client";
import { useState } from "react";
import { ActionForm, SubmitButton, FieldError } from "@/components/client/forms";
import { Button } from "@/components/ui";
import { recordVerification, recordEligibility, saveQualification } from "@/server/actions/qualification";
import { VERIFICATION_STATUSES, VERIFICATION_LABEL, ELIGIBILITY_STATUSES, ELIGIBILITY_LABEL } from "@/lib/research/verification";
import type { ActionResult } from "@/lib/action";

type Contact = { id: string; label: string };

function useResult() {
  const [r, setR] = useState<ActionResult | undefined>();
  return [r, setR] as const;
}

export function VerificationForm({ prospectId, contacts }: { prospectId: string; contacts: Contact[] }) {
  const [open, setOpen] = useState(false);
  const [r, setR] = useResult();
  if (!open) return <Button size="sm" onClick={() => setOpen(true)} disabled={contacts.length === 0}>Record external verification</Button>;
  return (
    <ActionForm action={async (p, fd) => { const x = await recordVerification(p, fd); setR(x); return x; }} resetOnSuccess onSuccess={() => setOpen(false)}>
      <input type="hidden" name="prospectId" value={prospectId} />
      <p className="mb-2 text-[12.5px] text-mute">Record the result exactly as the provider reported it. The CRM does not contact any provider.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="vf-contact">Address</label>
          <select id="vf-contact" name="contactId" className="field">{contacts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
        <div><label className="label" htmlFor="vf-provider">Provider</label><input id="vf-provider" name="provider" className="field" required maxLength={120} /><FieldError result={r} name="provider" /></div>
        <div><label className="label" htmlFor="vf-result">Provider&apos;s result (as reported)</label><input id="vf-result" name="providerResult" className="field" required maxLength={120} placeholder="e.g. deliverable" /><FieldError result={r} name="providerResult" /></div>
        <div><label className="label" htmlFor="vf-status">Normalised status</label>
          <select id="vf-status" name="status" className="field" defaultValue="">
            <option value="" disabled>Choose…</option>
            {VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{VERIFICATION_LABEL[s]}</option>)}
          </select><FieldError result={r} name="status" /></div>
        <div><label className="label" htmlFor="vf-at">Checked at (UTC)</label><input id="vf-at" name="verifiedAt" type="datetime-local" className="field" required /><FieldError result={r} name="verifiedAt" /></div>
        <div><label className="label" htmlFor="vf-ref">Provider reference (optional)</label><input id="vf-ref" name="reference" className="field" maxLength={200} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="vf-ev">Evidence or note (optional)</label><textarea id="vf-ev" name="evidence" className="field" rows={2} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="vf-url">Evidence link (optional)</label><input id="vf-url" name="evidenceUrl" type="url" className="field" /></div>
      </div>
      <div className="mt-3 flex gap-2"><SubmitButton size="sm">Record</SubmitButton><Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
    </ActionForm>
  );
}

export function EligibilityForm({ prospectId, contacts, defaultJurisdiction }: { prospectId: string; contacts: Contact[]; defaultJurisdiction?: string | null }) {
  const [open, setOpen] = useState(false);
  const [r, setR] = useResult();
  if (!open) return <Button size="sm" onClick={() => setOpen(true)} disabled={contacts.length === 0}>Record eligibility assessment</Button>;
  return (
    <ActionForm action={async (p, fd) => { const x = await recordEligibility(p, fd); setR(x); return x; }} resetOnSuccess onSuccess={() => setOpen(false)}>
      <input type="hidden" name="prospectId" value={prospectId} />
      <p className="mb-2 text-[12.5px] text-mute">A documented outreach eligibility assessment for one address. It records ProdDock&apos;s reasoning; it is not legal advice.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="ef-contact">Address</label>
          <select id="ef-contact" name="contactId" className="field">{contacts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
        <div><label className="label" htmlFor="ef-status">Outcome</label>
          <select id="ef-status" name="status" className="field" defaultValue="">
            <option value="" disabled>Choose…</option>
            {ELIGIBILITY_STATUSES.map((s) => <option key={s} value={s}>{ELIGIBILITY_LABEL[s]}</option>)}
          </select><FieldError result={r} name="status" /></div>
        <div><label className="label" htmlFor="ef-jur">Recipient jurisdiction</label><input id="ef-jur" name="jurisdiction" className="field" defaultValue={defaultJurisdiction ?? ""} required /><FieldError result={r} name="jurisdiction" /></div>
        <div><label className="label" htmlFor="ef-fw">Framework considered</label><input id="ef-fw" name="framework" className="field" placeholder="e.g. UK GDPR and PECR" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ef-basis">Basis relied on</label><input id="ef-basis" name="basis" className="field" placeholder="e.g. legitimate interest; corporate subscriber" /><FieldError result={r} name="basis" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ef-exp">Explanation</label><textarea id="ef-exp" name="explanation" className="field" rows={3} /><FieldError result={r} name="explanation" /></div>
        <div><label className="label" htmlFor="ef-on">Assessed on</label><input id="ef-on" name="assessedOn" type="date" className="field" required /><FieldError result={r} name="assessedOn" /></div>
        <div><label className="label" htmlFor="ef-review">Review by (optional)</label><input id="ef-review" name="reviewBy" type="date" className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ef-cond">Conditions (optional)</label><input id="ef-cond" name="conditions" className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ef-unres">Unresolved concerns (optional)</label><input id="ef-unres" name="unresolvedConcerns" className="field" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ef-urls">Source links (one per line; campaigns that require eligibility evidence need at least one)</label><textarea id="ef-urls" name="sourceUrls" className="field" rows={2} /></div>
        <label className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" name="humanReview" /> Needs human review</label>
        <label className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" name="clientVisible" /> Show the explanation to the client</label>
      </div>
      <div className="mt-3 flex gap-2"><SubmitButton size="sm">Record</SubmitButton><Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
    </ActionForm>
  );
}

export function QualificationFields({ prospectId, match, reasoning }: { prospectId: string; match: string | null; reasoning: string | null }) {
  return (
    <ActionForm action={saveQualification}>
      <input type="hidden" name="prospectId" value={prospectId} />
      <div className="grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
        <div><label className="label" htmlFor="qf-match">Target customer profile</label>
          <select id="qf-match" name="targetProfileMatch" className="field" defaultValue={match ?? ""}>
            <option value="">Not recorded</option><option value="matches">Matches</option><option value="does_not_match">Does not match</option>
          </select></div>
        <div><label className="label" htmlFor="qf-reason">How it meets the profile (shown to the client)</label><textarea id="qf-reason" name="reasoning" className="field" rows={2} defaultValue={reasoning ?? ""} /></div>
      </div>
      <div className="mt-2"><SubmitButton size="sm" variant="secondary">Save</SubmitButton></div>
    </ActionForm>
  );
}
