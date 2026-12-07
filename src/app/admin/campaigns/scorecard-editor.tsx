"use client";
import { useState } from "react";
import { Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveScorecard } from "@/server/actions/campaigns";
import { buttonClass } from "@/components/ui";

interface Crit { label: string; description: string; points: string }

export function ScorecardEditor({ campaignId, initial }: { campaignId: string; initial: { name: string; threshold: number | null; notes: string; criteria: { label: string; description: string | null; points: number }[] } | null }) {
  const [rows, setRows] = useState<Crit[]>(initial?.criteria.map((c) => ({ label: c.label, description: c.description ?? "", points: String(c.points) })) ?? [{ label: "", description: "", points: "1" }]);
  const max = rows.reduce((s, r) => s + (Number(r.points) > 0 ? Number(r.points) : 0), 0);
  const set = (i: number, k: keyof Crit, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <ActionForm action={saveScorecard}>
      <input type="hidden" name="campaignId" value={campaignId} />
      <input type="hidden" name="criteria" value={JSON.stringify(rows.map((r) => ({ label: r.label, description: r.description, points: Number(r.points) })))} />
      <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
        <div><label className="label" htmlFor="sc-name">Scorecard name</label><input id="sc-name" name="name" defaultValue={initial?.name ?? "Prospect scorecard"} required className="field" /></div>
        <div><label className="label" htmlFor="sc-th">Qualification threshold</label><input id="sc-th" name="threshold" type="number" step="0.5" defaultValue={initial?.threshold ?? ""} required className="field" /></div>
      </div>
      <table className="mt-4 w-full text-[13px]">
        <thead><tr className="text-left text-[12px] text-mute"><th className="pb-1 font-medium">Criterion</th><th className="w-24 pb-1 font-medium">Points</th><th className="w-28" /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="py-2 pr-2">
                <label className="sr-only" htmlFor={`cl-${i}`}>Criterion {i + 1}</label>
                <input id={`cl-${i}`} value={r.label} onChange={(e) => set(i, "label", e.target.value)} className="field" placeholder="e.g. Active development project identified" />
                <label className="sr-only" htmlFor={`cd-${i}`}>Description</label>
                <input id={`cd-${i}`} value={r.description} onChange={(e) => set(i, "description", e.target.value)} className="field mt-1.5" placeholder="How to assess it (optional)" />
              </td>
              <td className="py-2 pr-2"><label className="sr-only" htmlFor={`cp-${i}`}>Points</label><input id={`cp-${i}`} type="number" step="0.5" value={r.points} onChange={(e) => set(i, "points", e.target.value)} className="field" /></td>
              <td className="py-2 text-right whitespace-nowrap">
                <button type="button" aria-label="Move up" disabled={i === 0} className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => setRows((x) => { const n = [...x]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; return n; })}><ArrowUp aria-hidden className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Move down" disabled={i === rows.length - 1} className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => setRows((x) => { const n = [...x]; [n[i + 1], n[i]] = [n[i]!, n[i + 1]!]; return n; })}><ArrowDown aria-hidden className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Remove criterion" className={buttonClass("ghost", "sm", "px-1.5")} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setRows((r) => [...r, { label: "", description: "", points: "1" }])}><Plus aria-hidden className="h-3.5 w-3.5" /> Add criterion</button>
        <span className="tabular text-[13px] text-mute">Maximum score: {max}. Use negative points for deductions.</span>
      </div>
      <div className="mt-3"><label className="label" htmlFor="sc-notes">Notes</label><textarea id="sc-notes" name="notes" rows={2} defaultValue={initial?.notes ?? ""} className="field" /></div>
      <div className="mt-4"><SubmitButton>Save as new scorecard version</SubmitButton></div>
    </ActionForm>
  );
}
