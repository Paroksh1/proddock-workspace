"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveReportDraft, publishReport, refreshReportFacts } from "@/server/actions/reports";
import { REPORT_SECTIONS, REPORT_METRICS } from "@/lib/report-sections";
import { Section, Button, Notice } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { pct } from "@/lib/format";

/** The three sections only the team can write. Everything else is drafted from records. */
const NARRATIVE: [string, string, string][] = [
  ["observations", "Observations", "What the research showed today, e.g. a pattern across developers in one city."],
  ["blockers", "Blockers or decisions needed", "Anything slowing the work, or a decision the client should make."],
  ["next_plan", "Plan for the next working day", "e.g. Research 30 more in Noida; follow up with the 6 contacted on Monday."],
];

export function ReportEditor({ report, live, canPublish }: { report: { id: string; kind: string; title: string; lockVersion: number; sections: Record<string, string | null>; currentRevision: number; hasChanges: boolean }; live: Record<string, number | { num: number; den: number }>; canPublish: boolean }) {
  const [open, setOpen] = useState(false);
  const rate = (k: string) => { const v = live[k] as { num: number; den: number } | undefined; return v ? pct(v.num, v.den) ?? "—" : "—"; };
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <ActionForm action={saveReportDraft} className="panel space-y-4 px-5 py-5">
        <input type="hidden" name="reportId" value={report.id} />
        <input type="hidden" name="lockVersion" value={report.lockVersion} />
        {NARRATIVE.map(([key, label, hint]) => (
          <div key={key}><label className="label" htmlFor={`rp-${key}`}>{label} <span className="font-normal text-faint">(optional)</span></label>
            <textarea id={`rp-${key}`} name={key} rows={3} defaultValue={report.sections[key] ?? ""} className="field" placeholder={hint} /></div>
        ))}
        <details>
          <summary className="cursor-pointer text-[13px] font-medium">Recorded activity and title <span className="font-normal text-mute">— drafted from today&apos;s records; edit if needed</span></summary>
          <div className="mt-3 space-y-4">
            <div><label className="label" htmlFor="rp-title">Title</label><input id="rp-title" name="title" defaultValue={report.title} required className="field" /></div>
            {REPORT_SECTIONS.filter((s) => !NARRATIVE.some(([k]) => k === s.key)).map((s) => (
              <div key={s.key}><label className="label" htmlFor={`rp-${s.key}`}>{s.label}</label>
                <textarea id={`rp-${s.key}`} name={s.key} rows={3} defaultValue={report.sections[s.key] ?? ""} className="field" /></div>
            ))}
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-2"><SubmitButton variant="secondary">Save draft</SubmitButton>
          <span className="text-[12px] text-faint">Save before publishing. Empty sections are left out of the report.</span></div>
        {report.kind === "daily" && report.currentRevision === 0 && <p className="text-[12px] text-faint">New activity since this draft was started? Use “Re-draft recorded activity” on the right.</p>}
      </ActionForm>
      <aside className="space-y-4">
        <Section title="Metrics if published now" description="Calculated from recorded activity. Stored with the report at publication.">
          <dl className="space-y-1 text-[13px]">{REPORT_METRICS.map((m) => (
            <div key={m.key} className="flex justify-between"><dt className="text-mute">{m.label}</dt><dd className="tabular font-medium">{typeof live[m.key] === "number" ? (live[m.key] as number) : 0}</dd></div>))}
            <div className="flex justify-between border-t border-line pt-1"><dt className="text-mute">Approval rate</dt><dd className="tabular">{rate("approval_rate")}</dd></div>
            <div className="flex justify-between"><dt className="text-mute">Response rate</dt><dd className="tabular">{rate("response_rate")}</dd></div>
          </dl>
        </Section>
        <Section title="Recorded activity">
          <ActionForm action={refreshReportFacts}>
            <input type="hidden" name="reportId" value={report.id} />
            <SubmitButton variant="secondary" className="w-full">Re-draft recorded activity</SubmitButton>
          </ActionForm>
          <p className="mt-2 text-[12px] text-faint">Rewrites What we worked on, Outreach, Responses and Decisions from records. Your own sections are kept. Save your edits first.</p>
        </Section>
        <Section title="Publish">
          {!canPublish && <Notice tone="caution" className="mb-2">You need publishing rights in this workspace.</Notice>}
          <Button variant="accent" className="w-full" disabled={!canPublish} onClick={() => setOpen(true)}>{report.currentRevision ? "Publish a revision…" : "Publish to client…"}</Button>
          {report.currentRevision > 0 && !report.hasChanges && <p className="mt-2 text-[12px] text-faint">No unpublished text changes. You can still publish a revision to refresh the figures, with a note.</p>}
        </Section>
      </aside>
      <Modal open={open} onOpenChange={setOpen} title={report.currentRevision ? `Publish revision ${report.currentRevision + 1}` : "Publish report"}
        description="The figures are captured now and stored with this version. The client is notified in the app; no email is sent.">
        <ActionForm action={publishReport} onSuccess={() => setOpen(false)}>
          <input type="hidden" name="reportId" value={report.id} />
          {report.currentRevision > 0 && <>
            <label className="label" htmlFor="rp-note">What changed (shown to the client)</label>
            <textarea id="rp-note" name="revisionNote" rows={2} required className="field" />
            {!report.hasChanges && <input type="hidden" name="refreshMetrics" value="1" />}
          </>}
          <div className="mt-3 flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><SubmitButton variant="accent">Publish</SubmitButton></div>
        </ActionForm>
      </Modal>
    </div>
  );
}
