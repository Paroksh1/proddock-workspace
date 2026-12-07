"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Status, Pill, buttonClass, SampleBadge, cx } from "@/components/ui";
import { RESEARCH_STATUS, APPROVAL_STATUS, OUTREACH_STATUS, PRIORITY, labelOf, toneOf } from "@/lib/labels";
import { formatScore, timeAgo } from "@/lib/format";
import { assignProspectsToBatch, setResearchStatus } from "@/server/actions/prospects";

export interface ProspectListRow {
  id: string;
  organisation_name: string;
  project_name: string | null;
  city: string | null;
  country: string | null;
  priority: string;
  score_total: number | null;
  score_max: number | null;
  score_threshold: number | null;
  research_status: string;
  approval_status: string;
  outreach_status: string;
  outcome: string;
  do_not_contact: boolean;
  published: boolean;
  has_unpublished_changes: boolean;
  is_sample: boolean;
  updated_at: string;
  campaign_name: string;
  workspace_name: string;
  batch_title: string | null;
  batch_id: string | null;
  batch_status: string | null;
  researcher_name: string | null;
  contact: string | null;
}

export function ProspectTable({ rows, batches }: { rows: ProspectListRow[]; batches: { id: string; title: string; status: string }[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [batchId, setBatchId] = useState("");
  const router = useRouter();
  const all = rows.length > 0 && selected.size === rows.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: (r.ok ? r.message : r.error) ?? "" });
      if (r.ok) {
        setSelected(new Set());
        router.refresh();
      }
    });
  const ids = [...selected];
  return (
    <div>
      {selected.size > 0 && (
        <div className="sticky top-12 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[13px]">
          <span className="tabular font-medium">{selected.size} selected</span>
          <label className="ml-2 inline-flex items-center gap-1.5">
            <span className="sr-only">Batch</span>
            <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="field h-7 w-auto py-0 text-[12.5px]">
              <option value="">Choose a draft batch…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>{b.title}</option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!batchId || pending} className={buttonClass("secondary", "sm")} onClick={() => run(() => assignProspectsToBatch(ids, batchId))}>
            Add to batch
          </button>
          <button type="button" disabled={pending} className={buttonClass("ghost", "sm")} onClick={() => run(() => assignProspectsToBatch(ids, null))}>
            Remove from batch
          </button>
          <span className="mx-1 h-4 w-px bg-line-2" aria-hidden />
          <button type="button" disabled={pending} className={buttonClass("secondary", "sm")} onClick={() => run(() => setResearchStatus(ids, "ready_for_review"))}>
            Ready for internal review
          </button>
          <button type="button" disabled={pending} className={buttonClass("secondary", "sm")} onClick={() => run(() => setResearchStatus(ids, "internally_reviewed"))}>
            Mark internally reviewed
          </button>
          <button type="button" className={buttonClass("ghost", "sm", "ml-auto")} onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={cx("border-b border-line px-4 py-2 text-[13px]", msg.ok ? "bg-pos-soft text-pos" : "bg-neg-soft text-neg")}>
          {msg.text}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th className="w-8">
                <input type="checkbox" aria-label="Select all" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))} />
              </th>
              <th>Organisation</th>
              <th>Campaign · batch</th>
              <th className="text-right">Score</th>
              <th>Research</th>
              <th>Approval</th>
              <th>Outreach</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cx(selected.has(r.id) && "bg-accent-soft/40")}>
                <td>
                  <input type="checkbox" aria-label={`Select ${r.organisation_name}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                </td>
                <td className="min-w-[220px]">
                  <Link href={`/admin/prospects/${r.id}`} className="font-medium text-ink hover:underline">{r.organisation_name}</Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-mute">
                    {r.project_name && <span>{r.project_name}</span>}
                    {[r.city, r.country].filter(Boolean).length > 0 && <span>· {[r.city, r.country].filter(Boolean).join(", ")}</span>}
                    {r.contact && <span>· {r.contact}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {r.priority === "high" && <Pill tone={toneOf(PRIORITY, r.priority)}>{labelOf(PRIORITY, r.priority)} priority</Pill>}
                    {r.do_not_contact && <Pill tone="negative">Do not contact</Pill>}
                    {r.has_unpublished_changes && <Pill tone="caution">Unpublished edits</Pill>}
                    {r.is_sample && <SampleBadge />}
                  </div>
                </td>
                <td className="text-[12.5px]">
                  <span className="block text-ink-2">{r.campaign_name}</span>
                  {r.batch_id ? (
                    <Link href={`/admin/batches/${r.batch_id}`} className="text-mute hover:underline">{r.batch_title}</Link>
                  ) : (
                    <span className="text-faint">No batch</span>
                  )}
                </td>
                <td className="tabular text-right">
                  <span className={cx(r.score_total !== null && r.score_threshold !== null && r.score_total < r.score_threshold && "text-caution")}>
                    {formatScore(r.score_total, r.score_max)}
                  </span>
                </td>
                <td><Status map={RESEARCH_STATUS} value={r.research_status} /></td>
                <td>{r.published ? <Status map={APPROVAL_STATUS} value={r.approval_status} /> : <span className="text-[12.5px] text-faint">Not published</span>}</td>
                <td><Status map={OUTREACH_STATUS} value={r.outreach_status} /></td>
                <td className="whitespace-nowrap text-[12.5px] text-mute">
                  {timeAgo(r.updated_at)}
                  {r.researcher_name && <span className="block text-faint">{r.researcher_name}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
