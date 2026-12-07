"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { createReport } from "@/server/actions/reports";

export function NewReportForm({ campaigns, defaultCampaign, today }: { campaigns: { id: string; label: string }[]; defaultCampaign: string; today: string }) {
  return (
    <ActionForm action={createReport}>
      <div className="space-y-3">
        <div><label className="label" htmlFor="nr-c">Campaign</label><select id="nr-c" name="campaignId" defaultValue={defaultCampaign} className="field">{campaigns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
        <div><label className="label" htmlFor="nr-k">Type</label><select id="nr-k" name="kind" className="field"><option value="daily">Daily update</option><option value="weekly">Weekly summary (7 days ending on the date)</option></select></div>
        <div><label className="label" htmlFor="nr-d">Reporting date</label><input id="nr-d" name="date" type="date" defaultValue={today} required className="field" /></div>
        <SubmitButton>Create draft</SubmitButton>
      </div>
    </ActionForm>
  );
}
