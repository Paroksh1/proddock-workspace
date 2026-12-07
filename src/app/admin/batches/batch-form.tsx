"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveBatch } from "@/server/actions/batches";

export interface BatchFormValues {
  id?: string;
  lockVersion?: number;
  campaignId: string;
  title: string;
  researchDate: string;
  kind: "daily" | "supplement";
  supplementOf: string;
  summary: string;
  targetingFocus: string;
  observations: string;
  clientQuestions: string;
  clientNotes: string;
}

export function BatchForm({
  initial, campaigns, published, published_batches,
}: {
  initial: BatchFormValues;
  campaigns: { id: string; label: string }[];
  published?: boolean;
  published_batches: { id: string; title: string; campaign_id: string }[];
}) {
  const [campaignId, setCampaignId] = useState(initial.campaignId);
  const [kind, setKind] = useState(initial.kind);
  const lock = !!published;
  return (
    <ActionForm action={saveBatch} className="space-y-4">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.lockVersion !== undefined && <input type="hidden" name="lockVersion" value={initial.lockVersion} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="b-campaign">Campaign</label>
          {lock ? <input type="hidden" name="campaignId" value={campaignId} /> : null}
          <select id="b-campaign" name={lock ? undefined : "campaignId"} value={campaignId} disabled={lock || !!initial.id} onChange={(e) => setCampaignId(e.target.value)} className="field" required>
            <option value="">Choose…</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          {initial.id && !lock && <input type="hidden" name="campaignId" value={campaignId} />}
        </div>
        <div>
          <label className="label" htmlFor="b-title">Title</label>
          <input id="b-title" name="title" defaultValue={initial.title} required className="field" placeholder="e.g. Batch 03 — Pune developers" readOnly={lock} />
        </div>
        <div>
          <label className="label" htmlFor="b-date">Research date</label>
          <input id="b-date" name="researchDate" type="date" defaultValue={initial.researchDate} required className="field" readOnly={lock} />
        </div>
        <div>
          <label className="label" htmlFor="b-kind">Type</label>
          {lock && <input type="hidden" name="kind" value={kind} />}
          <select id="b-kind" name={lock ? undefined : "kind"} value={kind} onChange={(e) => setKind(e.target.value as "daily" | "supplement")} className="field" disabled={lock}>
            <option value="daily">Daily batch</option>
            <option value="supplement">Supplement to a published batch</option>
          </select>
        </div>
        {kind === "supplement" && (
          <div className="sm:col-span-2">
            <label className="label" htmlFor="b-sup">Supplements</label>
            {lock && <input type="hidden" name="supplementOf" value={initial.supplementOf} />}
            <select id="b-sup" name={lock ? undefined : "supplementOf"} defaultValue={initial.supplementOf} className="field" disabled={lock}>
              <option value="">Choose the published batch…</option>
              {published_batches.filter((b) => b.campaign_id === campaignId).map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="b-sum">Batch summary (shown to the client)</label>
          <textarea id="b-sum" name="summary" rows={3} defaultValue={initial.summary} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="b-focus">Targeting focus</label>
          <textarea id="b-focus" name="targetingFocus" rows={2} defaultValue={initial.targetingFocus} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="b-obs">Key observations</label>
          <textarea id="b-obs" name="observations" rows={2} defaultValue={initial.observations} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="b-q">Questions for the client</label>
          <textarea id="b-q" name="clientQuestions" rows={2} defaultValue={initial.clientQuestions} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="b-notes">Notes for the client</label>
          <textarea id="b-notes" name="clientNotes" rows={2} defaultValue={initial.clientNotes} className="field" />
        </div>
      </div>
      {lock && <p className="hint">This batch is published: title, date and type are fixed. Notes remain editable and changes are logged.</p>}
      <SubmitButton>{initial.id ? "Save batch" : "Create draft batch"}</SubmitButton>
    </ActionForm>
  );
}
