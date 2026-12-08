"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { importVerificationUpdates, type BulkUpdateResult } from "@/server/actions/qualification";

const TEMPLATE = [
  "email,provider,provider_result,status,verified_at,reference,eligibility_status,recipient_jurisdiction,framework,basis,explanation,assessed_on",
  "",
].join("\n");

export function BulkVerificationImport({ campaigns, defaultCampaign }: { campaigns: { id: string; label: string }[]; defaultCampaign: string | null }) {
  const [campaignId, setCampaignId] = useState(defaultCampaign ?? "");
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState<string | null>(null);
  const [res, setRes] = useState<{ ok: boolean; message?: string; error?: string; data?: BulkUpdateResult } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-3 text-[13px]">
      <p className="text-mute">
        Columns: <code>email</code> plus either the verification columns (<code>provider</code>, <code>provider_result</code>, <code>verified_at</code>, optional <code>status</code> and <code>reference</code>)
        or the eligibility columns (<code>eligibility_status</code>, <code>recipient_jurisdiction</code>, <code>basis</code>, <code>explanation</code>, <code>assessed_on</code>, optional <code>framework</code>), or both.
        Records are added to the history; nothing is overwritten. Importing the same file twice adds nothing.{" "}
        <a className="link" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="proddock-verification-update.csv">Download the template</a>.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="bv-campaign">Campaign</label>
          <select id="bv-campaign" className="field min-w-[260px]" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">Choose…</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></div>
        <div><label className="label" htmlFor="bv-file">CSV file</label>
          <input id="bv-file" type="file" accept=".csv,text/csv" className="field"
            onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 2_000_000) { setRes({ ok: false, error: "The file is too large (2 MB at most)." }); return; } setFilename(file.name); setCsv(await file.text()); }} /></div>
      </div>
      <div><label className="label" htmlFor="bv-text">Or paste CSV</label>
        <textarea id="bv-text" className="field font-mono text-[12px]" rows={6} value={csv} onChange={(e) => { setCsv(e.target.value); setFilename(null); }} placeholder={TEMPLATE} /></div>
      <Button variant="primary" disabled={pending || !campaignId || !csv.trim()}
        onClick={() => start(async () => { const r = await importVerificationUpdates({ campaignId, csv, filename }); setRes(r); if (r.ok) router.refresh(); })}>
        {pending ? "Importing…" : "Import updates"}
      </Button>
      {res && (
        <div role="status" className={res.ok ? "text-positive" : "text-negative"}>
          <p>{res.ok ? res.message : res.error}</p>
          {res.data && (
            <ul className="mt-1 list-disc pl-5 text-ink-2">
              {res.data.duplicates > 0 && <li>{res.data.duplicates} already recorded (skipped).</li>}
              {res.data.unmatched.length > 0 && <li>No contact with that address in this campaign: {res.data.unmatched.slice(0, 20).map((u) => `line ${u.line} (${u.email})`).join(", ")}{res.data.unmatched.length > 20 ? "…" : ""}</li>}
              {res.data.errors.slice(0, 30).map((e, i) => <li key={i} className="text-negative">Line {e.line}: {e.message}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
