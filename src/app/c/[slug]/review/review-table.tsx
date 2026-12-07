"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, ChevronRight, X, PencilLine, PauseCircle, Keyboard } from "lucide-react";
import { Pill, Status, buttonClass, cx, Kbd } from "@/components/ui";
import { APPROVAL_STATUS, PRIORITY, labelOf, toneOf, FINDING_BASIS } from "@/lib/labels";
import { formatScore, formatDate } from "@/lib/format";
import { recordDecision } from "@/server/actions/review";
import { DecisionModal, type Decision } from "./decision";

export interface ReviewRow {
  id: string;
  name: string;
  project: string | null;
  opportunity: string | null;
  location: string;
  category: string | null;
  contact: string;
  contactVerification: string | null;
  score: number | null;
  max: number | null;
  threshold: number | null;
  priority: string;
  reason: string | null;
  whyNow: string | null;
  service: string | null;
  findings: { statement: string; basis: string }[];
  submitted: string;
  status: string;
  batch: string | null;
  revised: boolean;
}

const REVIEWABLE = ["pending_approval", "on_hold", "changes_requested", "rejected", "withdrawn", "not_required"];

export function ReviewTable({ rows, base, canDecide, tz, queue }: { rows: ReviewRow[]; base: string; canDecide: boolean; tz: string; queue: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState(0);
  const [modal, setModal] = useState<{ decision: Decision; targets: { id: string; name: string }[] } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [showKeys, setShowKeys] = useState(false);
  // When the server sends a new row list, keep focus in range and drop selections that are gone or no longer reviewable.
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    setFocus((f) => Math.min(f, Math.max(0, rows.length - 1)));
    setSelected((s) => new Set([...s].filter((id) => rows.some((r) => r.id === id && REVIEWABLE.includes(r.status)))));
  }
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const selectable = rows.filter((r) => REVIEWABLE.includes(r.status));
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  const toggle = useCallback((id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const toggleExpand = useCallback((id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const selectedRows = rows.filter((r) => selected.has(r.id));
  const href = (id: string) => `${base}/review/${id}${queue}`;

  const approveOne = (r: ReviewRow) =>
    start(async () => {
      const res = await recordDecision({ prospectIds: [r.id], decision: "approved" });
      setMsg({ ok: res.ok, text: res.ok ? `${r.name} approved.` : res.error ?? "Could not approve." });
      if (res.ok) router.refresh();
    });

  // Keyboard review: j/k move, x select, e expand, Enter open, a/r/c/h decide on the focused row.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (modal || e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const r = rows[focus];
      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown") { e.preventDefault(); setFocus((f) => Math.min(rows.length - 1, f + 1)); }
      else if (k === "k" || e.key === "ArrowUp") { e.preventDefault(); setFocus((f) => Math.max(0, f - 1)); }
      else if (!r) return;
      else if (k === "x" && canDecide && REVIEWABLE.includes(r.status)) { e.preventDefault(); toggle(r.id); }
      else if (k === "e" || e.key === " ") { e.preventDefault(); toggleExpand(r.id); }
      else if (e.key === "Enter" || k === "o") { e.preventDefault(); router.push(href(r.id)); }
      else if (k === "?") setShowKeys((v) => !v);
      else if (canDecide && REVIEWABLE.includes(r.status)) {
        const map: Record<string, Decision> = { a: "approved", r: "rejected", c: "changes_requested", h: "on_hold" };
        if (map[k]) { e.preventDefault(); setModal({ decision: map[k]!, targets: [{ id: r.id, name: r.name }] }); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => { rowRefs.current[focus]?.scrollIntoView({ block: "nearest" }); }, [focus]);

  const actions = (r: ReviewRow, compact = false) =>
    canDecide && REVIEWABLE.includes(r.status) ? (
      <div className={cx("flex gap-1", compact ? "flex-wrap" : "justify-end")}>
        <button type="button" disabled={pending} onClick={() => approveOne(r)} className={buttonClass("primary", "sm")} aria-label={`Approve ${r.name}`}>
          <Check aria-hidden className="h-3.5 w-3.5" />{compact && "Approve"}
        </button>
        <button type="button" onClick={() => setModal({ decision: "rejected", targets: [{ id: r.id, name: r.name }] })} className={buttonClass("secondary", "sm")} aria-label={`Reject ${r.name}`} title="Reject">
          <X aria-hidden className="h-3.5 w-3.5" />{compact && "Reject"}
        </button>
        <button type="button" onClick={() => setModal({ decision: "changes_requested", targets: [{ id: r.id, name: r.name }] })} className={buttonClass("secondary", "sm")} aria-label={`Request changes to ${r.name}`} title="Request changes">
          <PencilLine aria-hidden className="h-3.5 w-3.5" />{compact && "Changes"}
        </button>
        <button type="button" onClick={() => setModal({ decision: "on_hold", targets: [{ id: r.id, name: r.name }] })} className={buttonClass("secondary", "sm")} aria-label={`Put ${r.name} on hold`} title="Put on hold">
          <PauseCircle aria-hidden className="h-3.5 w-3.5" />{compact && "Hold"}
        </button>
      </div>
    ) : (
      <div className={cx(!compact && "text-right")}>
        <Link href={href(r.id)} className="link text-[12.5px]">Open</Link>
      </div>
    );

  const preview = (r: ReviewRow) => (
    <div className="grid gap-4 text-[13px] md:grid-cols-3">
      <div className="space-y-2 md:col-span-2">
        {r.opportunity && <p><span className="block text-[12px] text-mute">Opportunity</span>{r.opportunity}</p>}
        {r.whyNow && <p><span className="block text-[12px] text-mute">Why now</span>{r.whyNow}</p>}
        {r.reason && <p><span className="block text-[12px] text-mute">Reason for selection</span>{r.reason}</p>}
      </div>
      <div className="space-y-2">
        {r.service && <p><span className="block text-[12px] text-mute">Relevant service</span>{r.service}</p>}
        <p><span className="block text-[12px] text-mute">Primary contact</span>{r.contact}{r.contactVerification && <span className="block text-[12px] text-faint">{r.contactVerification}</span>}</p>
        {r.findings.length > 0 && (
          <div>
            <span className="block text-[12px] text-mute">Key findings</span>
            <ul className="mt-0.5 space-y-1">
              {r.findings.slice(0, 3).map((f, i) => (
                <li key={i}><Pill tone={toneOf(FINDING_BASIS, f.basis)} className="mr-1">{labelOf(FINDING_BASIS, f.basis)}</Pill>{f.statement}</li>
              ))}
            </ul>
          </div>
        )}
        <Link href={href(r.id)} className="link inline-block text-[12.5px]">Open full dossier →</Link>
      </div>
    </div>
  );

  return (
    <div>
      {canDecide && selected.size > 0 && (
        <div className="sticky top-12 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[13px]">
          <span className="tabular font-medium">{selected.size} selected</span>
          <button type="button" className={buttonClass("primary", "sm")} onClick={() => setModal({ decision: "approved", targets: selectedRows.map((r) => ({ id: r.id, name: r.name })) })}>
            <Check aria-hidden className="h-3.5 w-3.5" /> Approve selected…
          </button>
          <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setModal({ decision: "on_hold", targets: selectedRows.map((r) => ({ id: r.id, name: r.name })) })}>
            Put selected on hold…
          </button>
          <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setModal({ decision: "rejected", targets: selectedRows.map((r) => ({ id: r.id, name: r.name })) })}>
            Reject selected…
          </button>
          <button type="button" className={buttonClass("ghost", "sm", "ml-auto")} onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={cx("border-b border-line px-4 py-2 text-[13px]", msg.ok ? "bg-pos-soft text-pos" : "bg-neg-soft text-neg")}>{msg.text}</p>
      )}

      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="data-table">
          <thead>
            <tr>
              {canDecide && (
                <th className="w-8"><input type="checkbox" aria-label="Select all reviewable prospects" checked={allSelected} disabled={selectable.length === 0} onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.id)))} /></th>
              )}
              <th className="w-6"><span className="sr-only">Expand</span></th>
              <th>Organisation</th>
              <th>Relevant opportunity</th>
              <th>Location · category</th>
              <th>Primary contact</th>
              <th className="text-right">Fit score</th>
              <th>Priority</th>
              <th>Reason for selection</th>
              <th>Submitted</th>
              <th>Decision</th>
              <th className="text-right">Review</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <Fragment key={r.id}>
                <tr
                  ref={(el) => { rowRefs.current[i] = el; }}
                  onClick={() => setFocus(i)}
                  className={cx(i === focus && "outline outline-1 -outline-offset-1 outline-accent/50", selected.has(r.id) && "bg-accent-soft/40")}
                  aria-selected={i === focus}
                >
                  {canDecide && (
                    <td><input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.has(r.id)} disabled={!REVIEWABLE.includes(r.status)} onChange={() => toggle(r.id)} /></td>
                  )}
                  <td>
                    <button type="button" onClick={() => toggleExpand(r.id)} aria-expanded={expanded.has(r.id)} aria-label={`${expanded.has(r.id) ? "Hide" : "Show"} research preview for ${r.name}`} className="rounded p-0.5 text-faint hover:bg-paper-2 hover:text-ink">
                      {expanded.has(r.id) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </td>
                  <td className="min-w-[170px]">
                    <Link href={href(r.id)} className="font-medium text-ink hover:underline">{r.name}</Link>
                    {r.project && <span className="block text-[12px] text-mute">{r.project}</span>}
                    {r.revised && <Pill tone="info" className="mt-1">Revised</Pill>}
                  </td>
                  <td className="max-w-[260px] text-[12.5px]"><span className="line-clamp-2">{r.opportunity ?? "—"}</span></td>
                  <td className="text-[12.5px]">{r.location}<span className="block text-mute">{r.category ?? "—"}</span></td>
                  <td className="max-w-[170px] text-[12.5px]"><span className="line-clamp-2">{r.contact}</span></td>
                  <td className="tabular text-right text-[12.5px]"><span className={cx(r.score !== null && r.threshold !== null && r.score < r.threshold && "text-caution")}>{formatScore(r.score, r.max)}</span></td>
                  <td><Pill tone={toneOf(PRIORITY, r.priority)}>{labelOf(PRIORITY, r.priority)}</Pill></td>
                  <td className="max-w-[240px] text-[12.5px]"><span className="line-clamp-2">{r.reason ?? "—"}</span></td>
                  <td className="whitespace-nowrap text-[12.5px] text-mute">{formatDate(r.submitted, tz)}</td>
                  <td><Status map={APPROVAL_STATUS} value={r.status} /></td>
                  <td>{actions(r)}</td>
                </tr>
                {expanded.has(r.id) && (
                  <tr className="bg-surface-2/60">
                    <td colSpan={canDecide ? 12 : 11} className="px-4 py-3">{preview(r)}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="divide-y divide-line md:hidden">
        {rows.map((r) => (
          <li key={r.id} className={cx("px-4 py-3", selected.has(r.id) && "bg-accent-soft/40")}>
            <div className="flex items-start gap-2.5">
              {canDecide && REVIEWABLE.includes(r.status) && (
                <input type="checkbox" className="mt-1" aria-label={`Select ${r.name}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <Link href={href(r.id)} className="font-medium text-ink hover:underline">{r.name}</Link>
                  <span className="tabular shrink-0 text-[12.5px] text-mute">{formatScore(r.score, r.max)}</span>
                </div>
                <p className="text-[12.5px] text-mute">{[r.project, r.location].filter((x) => x && x !== "—").join(" · ")}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Status map={APPROVAL_STATUS} value={r.status} />
                  <Pill tone={toneOf(PRIORITY, r.priority)}>{labelOf(PRIORITY, r.priority)} priority</Pill>
                </div>
                {r.opportunity && <p className="mt-1.5 line-clamp-3 text-[13px]">{r.opportunity}</p>}
                <button type="button" onClick={() => toggleExpand(r.id)} aria-expanded={expanded.has(r.id)} className="link mt-1 text-[12.5px]">
                  {expanded.has(r.id) ? "Hide details" : "More details"}
                </button>
                {expanded.has(r.id) && <div className="mt-2">{preview(r)}</div>}
                <div className="mt-2">{actions(r, true)}</div>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="no-print hidden items-center gap-2 border-t border-line px-4 py-2 text-[12px] text-mute md:flex">
        <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setShowKeys((v) => !v)} aria-expanded={showKeys}>
          <Keyboard aria-hidden className="h-3.5 w-3.5" /> Keyboard shortcuts
        </button>
        {showKeys && (
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            <span><Kbd>J</Kbd>/<Kbd>K</Kbd> move</span>
            <span><Kbd>E</Kbd> expand</span>
            <span><Kbd>Enter</Kbd> open dossier</span>
            {canDecide && <><span><Kbd>X</Kbd> select</span><span><Kbd>A</Kbd> approve</span><span><Kbd>R</Kbd> reject</span><span><Kbd>C</Kbd> request changes</span><span><Kbd>H</Kbd> hold</span></>}
          </span>
        )}
      </div>

      <DecisionModal
        decision={modal?.decision ?? null}
        targets={modal?.targets ?? []}
        onClose={() => setModal(null)}
        onDone={(m) => { setMsg({ ok: true, text: m }); setSelected(new Set()); }}
      />
    </div>
  );
}
