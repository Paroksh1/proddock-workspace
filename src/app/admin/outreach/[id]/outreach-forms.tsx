"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveEmailDraft, recordOutreachEvent, updateFollowUpDate } from "@/server/actions/outreach";
import { buttonClass, cx } from "@/components/ui";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={buttonClass("ghost", "sm", "px-1.5")} aria-label={label} title={label}
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check aria-hidden className="h-3.5 w-3.5 text-pos" /> : <Copy aria-hidden className="h-3.5 w-3.5" />}
      <span className="sr-only">{done ? "Copied" : label}</span>
    </button>
  );
}

type Contact = { id: string; full_name: string | null; job_title: string | null; email: string | null };
type Draft = { id: string; version: number; status: string; contact_id: string | null; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string } | null;

export function DraftEditor({ prospectId, contacts, current, senderDefault, messageApproval, blocked }: { prospectId: string; contacts: Contact[]; current: Draft; senderDefault: string; messageApproval: boolean; blocked: string | null }) {
  const primary = contacts.find((c) => c.email) ?? contacts[0];
  const [contactId, setContactId] = useState(current?.contact_id ?? primary?.id ?? "");
  const contact = contacts.find((c) => c.id === contactId);
  const [email, setEmail] = useState(current?.recipient_email ?? contact?.email ?? "");
  const [subject, setSubject] = useState(current?.subject ?? "");
  const [body, setBody] = useState(current?.body ?? "");
  const locked = current?.status === "approved" || current?.status === "submitted";
  return (
    <ActionForm action={saveEmailDraft}>
      <input type="hidden" name="prospectId" value={prospectId} />
      {current && current.status === "draft" && <input type="hidden" name="draftId" value={current.id} />}
      {current && <p className="mb-2 text-[12.5px] text-mute">Version {current.version} · {current.status.replace(/_/g, " ")}{locked ? ". Editing creates a new version" + (current.status === "approved" ? " that needs approval again." : ".") : ""}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="d-contact">Recipient</label>
          <select id="d-contact" name="contactId" value={contactId} onChange={(e) => { setContactId(e.target.value); const c = contacts.find((x) => x.id === e.target.value); setEmail(c?.email ?? ""); }} className="field">
            <option value="">Other</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name ?? c.job_title}</option>)}</select></div>
        <div><label className="label" htmlFor="d-email">Recipient email</label><input id="d-email" name="recipientEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field" /></div>
        <input type="hidden" name="recipientName" value={contact?.full_name ?? ""} />
        <div className="sm:col-span-2"><label className="label" htmlFor="d-sender">Sender (reference only)</label><input id="d-sender" name="senderEmail" type="email" defaultValue={current?.sender_email ?? senderDefault} className="field" /></div>
        <div className="sm:col-span-2">
          <div className="flex items-end justify-between"><label className="label" htmlFor="d-subject">Subject</label>{subject && <CopyButton text={subject} label="Copy subject" />}</div>
          <input id="d-subject" name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="field" /></div>
        <div className="sm:col-span-2">
          <div className="flex items-end justify-between"><label className="label" htmlFor="d-body">Message</label>{body && <CopyButton text={body} label="Copy message" />}</div>
          <textarea id="d-body" name="body" rows={10} value={body} onChange={(e) => setBody(e.target.value)} className={cx("field font-[inherit] leading-relaxed")} /></div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SubmitButton name="intent" value="save" variant="secondary" disabled={!!blocked}>Save draft</SubmitButton>
        {messageApproval && <SubmitButton name="intent" value="submit" disabled={!!blocked}>Submit to client for approval</SubmitButton>}
        <span className="text-[12px] text-faint">There is no send button: copy the message into the approved mailbox.</span>
      </div>
    </ActionForm>
  );
}

export function RecordEventForm({ prospectId, tz, now, contacts, draft, senderDefault, blocked }: { prospectId: string; tz: string; now: string; contacts: Contact[]; draft: Draft; senderDefault: string; blocked: string | null }) {
  const [kind, setKind] = useState("initial");
  const [exception, setException] = useState(false);
  const primary = contacts.find((c) => c.email);
  const sendKind = kind === "initial" || kind === "follow_up";
  return (
    <ActionForm action={recordOutreachEvent} resetOnSuccess>
      <input type="hidden" name="prospectId" value={prospectId} />
      {draft && sendKind && <input type="hidden" name="draftId" value={draft.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="e-kind">What happened</label>
          <select id="e-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className="field">
            <option value="initial">Initial email sent</option><option value="follow_up">Follow-up sent</option><option value="scheduled">Send scheduled externally</option>
            <option value="delivery_failed">Delivery failed / bounced</option><option value="status_update">Change outreach status</option><option value="note">Internal note</option></select></div>
        <div><label className="label" htmlFor="e-at">{kind === "scheduled" ? "Scheduled for" : "When it happened"} ({tz})</label><input id="e-at" name="occurredAt" type="datetime-local" defaultValue={now} required className="field" /></div>
        {sendKind && <>
          <div><label className="label" htmlFor="e-to">Sent to</label><input id="e-to" name="recipientEmail" type="email" defaultValue={draft?.recipient_email ?? primary?.email ?? ""} required className="field" /></div>
          <input type="hidden" name="contactId" value={draft?.contact_id ?? primary?.id ?? ""} />
          <input type="hidden" name="recipientName" value={draft?.recipient_name ?? primary?.full_name ?? ""} />
          <div><label className="label" htmlFor="e-from">Sent from</label><input id="e-from" name="senderEmail" type="email" defaultValue={draft?.sender_email ?? senderDefault} className="field" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="e-subj">Subject</label><input id="e-subj" name="subject" defaultValue={draft?.subject ?? ""} className="field" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="e-body">Message as sent</label><textarea id="e-body" name="body" rows={4} defaultValue={draft?.body ?? ""} className="field" /><p className="hint">Prefilled from the current draft. Adjust it if what was sent differed.</p></div>
        </>}
        {kind === "delivery_failed" && <>
          <div><label className="label" htmlFor="e-bto">Address that failed</label><input id="e-bto" name="recipientEmail" type="email" defaultValue={draft?.recipient_email ?? primary?.email ?? ""} required className="field" /></div>
          <div><label className="label" htmlFor="e-btype">Bounce type</label>
            <select id="e-btype" name="bounceType" defaultValue="hard" className="field"><option value="hard">Hard bounce (address does not exist / rejected)</option><option value="soft">Soft bounce (temporary)</option><option value="unknown">Not known</option></select>
            <p className="hint">A hard bounce restricts this address until a later qualifying verification is recorded. Earlier verification records are kept.</p></div>
        </>}
        {kind === "status_update" && (
          <div><label className="label" htmlFor="e-status">New outreach status</label>
            <select id="e-status" name="statusTarget" className="field" required>
              <option value="ready">Ready for outreach</option><option value="awaiting_response">Awaiting response</option><option value="follow_up_pending">Follow-up pending</option>
              <option value="paused">Paused</option><option value="completed">Completed</option><option value="message_prepared">Message prepared</option><option value="not_contacted">Not contacted</option></select></div>
        )}
        {(sendKind || kind === "scheduled") && <div><label className="label" htmlFor="e-next">Next follow-up date</label><input id="e-next" name="nextFollowUpOn" type="date" className="field" /></div>}
        <div className="sm:col-span-2"><label className="label" htmlFor="e-notes">Internal notes (ProdDock only)</label><textarea id="e-notes" name="internalNotes" rows={2} className="field" required={kind === "note"} /></div>
      </div>
      {blocked && kind !== "note" && kind !== "status_update" && (
        <div className="mt-3 rounded-[6px] border border-[#ead8ae] bg-caution-soft px-3 py-2 text-[13px] text-caution">
          <label className="flex items-start gap-2"><input type="checkbox" name="isException" checked={exception} onChange={(e) => setException(e.target.checked)} className="mt-0.5" />
            <span>Record as a documented exception. Needs publishing rights; the reason is shown to the client.</span></label>
          {exception && <textarea name="exceptionReason" rows={2} required className="field mt-2" placeholder="Why outreach went ahead despite the block" />}
        </div>
      )}
      <div className="mt-3"><SubmitButton disabled={!!blocked && sendKind && !exception}>Record</SubmitButton></div>
    </ActionForm>
  );
}

export function FollowUpForm({ prospectId, date, nextAction }: { prospectId: string; date: string; nextAction: string }) {
  return (
    <ActionForm action={updateFollowUpDate}>
      <input type="hidden" name="prospectId" value={prospectId} />
      <label className="label" htmlFor="f-date">Date</label>
      <input id="f-date" name="nextFollowUpOn" type="date" defaultValue={date} className="field" />
      <label className="label mt-2" htmlFor="f-act">Next action</label>
      <input id="f-act" name="nextAction" defaultValue={nextAction} className="field" />
      <div className="mt-2"><SubmitButton size="sm" variant="secondary">Update</SubmitButton></div>
    </ActionForm>
  );
}
