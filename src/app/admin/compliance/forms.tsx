"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { FOOTER_TYPES } from "@/lib/research/policy";
import { recordLaunchApproval, resolveOptOut, setContactSource, withdrawLaunchApproval } from "@/server/actions/compliance";

export function ResolveOptOutForm({ id }: { id: string }) {
  return (
    <ActionForm action={resolveOptOut} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input name="note" required minLength={5} className="field h-8 w-64" placeholder="How it was handled, and when" aria-label="Resolution note" />
      <SubmitButton size="sm">Mark resolved</SubmitButton>
    </ActionForm>
  );
}

export function ContactSourceForm({ contactId, footerType, approval, collectedOn }: { contactId: string; footerType: string | null; approval: string | null; collectedOn: string | null }) {
  return (
    <ActionForm action={setContactSource} className="grid gap-2 sm:grid-cols-[150px_150px_minmax(0,1fr)_auto] sm:items-end">
      <input type="hidden" name="contactId" value={contactId} />
      <div><label className="label" htmlFor={`ft-${contactId}`}>Footer type</label>
        <select id={`ft-${contactId}`} name="footerType" defaultValue={footerType ?? ""} className="field h-8">
          <option value="">Not recorded</option>
          {FOOTER_TYPES.map((f) => <option key={f.type} value={f.type} title={f.label}>{f.type}</option>)}
        </select></div>
      <div><label className="label" htmlFor={`co-${contactId}`}>Collected on</label>
        <input id={`co-${contactId}`} name="collectedOn" type="date" defaultValue={collectedOn ?? ""} className="field h-8" /></div>
      <div><label className="label" htmlFor={`ap-${contactId}`}>Client approval of historical source (B, C)</label>
        <input id={`ap-${contactId}`} name="historicalApproval" defaultValue={approval ?? ""} className="field h-8" placeholder="Written approval: document, date" /></div>
      <SubmitButton size="sm">Save</SubmitButton>
    </ActionForm>
  );
}

export function LaunchApprovalForm({ campaignId }: { campaignId: string }) {
  return (
    <ActionForm action={recordLaunchApproval} className="grid gap-2 sm:grid-cols-[150px_200px_minmax(0,1fr)_auto] sm:items-end">
      <input type="hidden" name="campaignId" value={campaignId} />
      <div><label className="label" htmlFor={`la-on-${campaignId}`}>Approved on</label><input id={`la-on-${campaignId}`} name="approvedOn" type="date" required className="field h-8" /></div>
      <div><label className="label" htmlFor={`la-by-${campaignId}`}>Approved by</label><input id={`la-by-${campaignId}`} name="approvedBy" required className="field h-8" /></div>
      <div><label className="label" htmlFor={`la-ref-${campaignId}`}>Written approval reference</label><input id={`la-ref-${campaignId}`} name="reference" required minLength={10} className="field h-8" /></div>
      <SubmitButton size="sm" variant="danger">Record launch approval</SubmitButton>
    </ActionForm>
  );
}

export function WithdrawLaunchForm({ campaignId }: { campaignId: string }) {
  return (
    <ActionForm action={withdrawLaunchApproval} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="campaignId" value={campaignId} />
      <input name="reason" required minLength={5} className="field h-8 w-64" placeholder="Reason for withdrawing" aria-label="Reason" />
      <SubmitButton size="sm" variant="danger">Withdraw approval</SubmitButton>
    </ActionForm>
  );
}
