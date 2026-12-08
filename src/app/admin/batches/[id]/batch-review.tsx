"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Pill, Status, Notice, cx } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { QuickProspectForm, type QuickCampaign } from "@/components/admin/quick-prospect-form";
import { RESEARCH_STATUS, APPROVAL_STATUS } from "@/lib/labels";
import { formatScore } from "@/lib/format";
import { loadQuickProspect, type QuickProspect } from "@/server/actions/quick";
import { ISSUE_LABEL } from "@/lib/batch-issues";
import { setResearchStatus, assignProspectsToBatch } from "@/server/actions/prospects";
import { setAsideBlocked } from "@/server/actions/batches";
import { READINESS_LABEL, READINESS_TONE, FLAG_LABEL, type Readiness } from "@/lib/research/verification";

export interface BatchRow {
  id: string;
  organisation_name: string;
  project_name: string | null;
  research_status: string;
  approval_status: string;
  score_total: number | null;
  score_max: number | null;
  score_threshold: number | null;
  current_version_id: string | null;
  has_unpublished_changes: boolean;
  contact: string | null;
  issues: string[];
  readiness: Readiness | null;
}

function ReadinessCell({ r }: { r: Readiness | null }) {
  if (!r) return <span className="text-faint">—</span>;
  const tone = READINESS_TONE[r.state];
  return (
    <span className="block max-w-[240px]">
      <Pill tone={tone === "info" ? "muted" : tone} title={r.reason ?? undefined}>{READINESS_LABEL[r.state]}</Pill>
      {!r.enforced && <span className="ml-1 text-[11.5px] text-faint">info only</span>}
      {r.reason && !r.publish_ok && <span className="mt-0.5 block text-[11.5px] text-mute">{r.reason}</span>}
      {r.flags.length > 0 && <span className="mt-0.5 block text-[11.5px] text-faint">{r.flags.map((f) => FLAG_LABEL[f]).join(" · ")}</span>}
    </span>
  );
}


export function BatchReviewTable({ batchId, rows, draft, campaign }: { batchId: string; rows: BatchRow[]; draft: boolean; campaign: QuickCampaign }) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ values: QuickProspect; breakdown: boolean } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const unpublished = rows.filter((r) => !r.current_version_id);
  const drafts = unpublished.filter((r) => ["draft", "in_progress"].includes(r.research_status)).map((r) => r.id);
  const blocked = unpublished.filter((r) => r.readiness?.enforced && !r.readiness.publish_ok && !["draft", "in_progress"].includes(r.research_status));

  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Not done." });
      if (r.ok) router.refresh();
    });

  const edit = (id: string) =>
    start(async () => {
      const r = await loadQuickProspect(id);
      if (!r.ok || !r.data) setMsg({ ok: false, text: r.error ?? "Could not open this prospect." });
      else setEditing({ values: r.data.values, breakdown: r.data.breakdown });
    });

  return (
    <>
      {draft && (drafts.length > 0 || blocked.length > 0 || msg) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[13px]">
          {drafts.length > 0 && (
            <Button size="sm" disabled={pending} onClick={() => run(() => setResearchStatus(drafts, "ready_for_review"))}>
              Mark {drafts.length} draft{drafts.length === 1 ? "" : "s"} ready
            </Button>
          )}
          {blocked.length > 0 && (
            <Button size="sm" disabled={pending} title="Moves prospects that fail the campaign's acceptance check out of this batch. Nothing is deleted."
              onClick={() => run(() => setAsideBlocked(batchId))}>
              Set aside {blocked.length} blocked prospect{blocked.length === 1 ? "" : "s"}
            </Button>
          )}
          {msg && <span role="status" className={cx(msg.ok ? "text-mute" : "text-negative")}>{msg.text}</span>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead><tr><th>Organisation</th><th className="text-right">Score</th><th>Status</th><th>Readiness</th><th>Check</th>{draft && <th className="sr-only">Actions</th>}</tr></thead>
          <tbody>
            {rows.map((p) => {
              const live = !!p.current_version_id;
              return (
                <tr key={p.id}>
                  <td className="min-w-[190px]"><Link className="font-medium hover:underline" href={`/admin/prospects/${p.id}`}>{p.organisation_name}</Link>
                    <span className="block text-[12px] text-mute">{[p.project_name, p.contact].filter(Boolean).join(" · ")}</span></td>
                  <td className="tabular text-right">{formatScore(p.score_total, p.score_max)}</td>
                  <td>{live ? <Status map={APPROVAL_STATUS} value={p.approval_status} /> : <Status map={RESEARCH_STATUS} value={p.research_status} />}
                    {p.has_unpublished_changes && <Pill tone="caution" className="ml-1">Unpublished edits</Pill>}</td>
                  <td className="text-[12.5px]"><ReadinessCell r={p.readiness} /></td>
                  <td className="text-[12.5px]">
                    {live ? <span className="text-faint">Published</span> : p.issues.length === 0 ? <span className="text-pos">Ready</span> : (
                      <span className="flex flex-wrap gap-1">{p.issues.map((i) => <Pill key={i} tone={ISSUE_LABEL[i]?.tone ?? "muted"}>{ISSUE_LABEL[i]?.label ?? i}</Pill>)}</span>
                    )}
                  </td>
                  {draft && (
                    <td className="whitespace-nowrap text-right">
                      {!live && (
                        <>
                          <Button size="sm" variant="ghost" disabled={pending} onClick={() => edit(p.id)}>Edit</Button>
                          {["draft", "in_progress"].includes(p.research_status) && (
                            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setResearchStatus([p.id], "ready_for_review"))}>Mark ready</Button>
                          )}
                          <Button size="sm" variant="ghost" disabled={pending} title="Moves it out of this batch. Nothing is deleted."
                            onClick={() => run(() => assignProspectsToBatch([p.id], null))}>Remove</Button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {unpublished.length > 0 && draft && unpublished.some((r) => r.issues.includes("excluded")) && (
        <div className="px-4 pb-3"><Notice tone="negative">A prospect matches the client&apos;s exclusion list. Remove it unless the client has lifted the exclusion.</Notice></div>
      )}
      <Modal open={!!editing} onOpenChange={(o) => { if (!o) { setEditing(null); router.refresh(); } }} title={editing ? `Edit ${editing.values.organisation_name}` : "Edit"}
        description="Draft research. The client sees it only when the batch is published." wide>
        {editing && (
          <QuickProspectForm mode="edit" campaigns={[campaign]} batches={[]} initial={editing.values} breakdownLocked={editing.breakdown}
            onSaved={() => { setEditing(null); router.refresh(); }} advancedHref={`/admin/prospects/${editing.values.id}/edit`} />
        )}
      </Modal>
    </>
  );
}
