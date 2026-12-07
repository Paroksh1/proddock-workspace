"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, X, PencilLine, PauseCircle, Undo2, Loader2 } from "lucide-react";
import { Modal } from "@/components/client/confirm";
import { buttonClass, cx } from "@/components/ui";
import { recordDecision } from "@/server/actions/review";
import { REJECTION_REASONS, options } from "@/lib/labels";

export type Decision = "approved" | "rejected" | "changes_requested" | "on_hold" | "withdrawn";

const COPY: Record<Decision, { title: string; verb: string; help: string }> = {
  approved: { title: "Approve", verb: "Approve", help: "ProdDock may proceed with outreach under the agreed campaign conditions." },
  rejected: { title: "Reject", verb: "Reject", help: "The organisation will be left out of this campaign. ProdDock will not contact it." },
  changes_requested: { title: "Request changes", verb: "Send feedback", help: "The prospect may be relevant, but ProdDock needs to revise the research or approach first." },
  on_hold: { title: "Put on hold", verb: "Put on hold", help: "Keep it for later. ProdDock will not contact it while it is on hold." },
  withdrawn: { title: "Withdraw approval", verb: "Withdraw approval", help: "ProdDock will stop before any further outreach. Anything already sent stays in the history." },
};

interface ModalProps {
  decision: Decision | null;
  targets: { id: string; name: string }[];
  onClose: () => void;
  onDone?: (message: string) => void;
}

/** Modal that records one decision for one or more explicitly selected prospects. Fresh state on every open. */
export function DecisionModal(props: ModalProps) {
  if (!props.decision || props.targets.length === 0) return null;
  return <DecisionForm {...props} decision={props.decision} />;
}

function DecisionForm({ decision, targets, onClose, onDone }: ModalProps & { decision: Decision }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [revisit, setRevisit] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const c = COPY[decision];
  const bulk = targets.length > 1;
  const commentRequired = decision === "changes_requested" || decision === "withdrawn" || (decision === "rejected" && reason === "other");
  const submit = () =>
    start(async () => {
      setError(null);
      const r = await recordDecision({
        prospectIds: targets.map((t) => t.id),
        decision,
        reason: decision === "rejected" ? ((reason || null) as never) : null,
        comment,
        revisitOn: decision === "on_hold" && revisit ? revisit : null,
        confirmBulk: bulk ? confirmed : undefined,
      });
      if (!r.ok) return setError(r.error ?? "Something went wrong.");
      onDone?.(r.message ?? "Saved.");
      onClose();
      router.refresh();
    });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={bulk ? `${c.title}: ${targets.length} prospects` : `${c.title}: ${targets[0]?.name}`} description={c.help}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="space-y-3"
      >
        {bulk && (
          <div className="max-h-36 overflow-y-auto rounded-[6px] border border-line bg-surface-2 px-3 py-2 text-[13px]">
            <p className="mb-1 text-[12px] text-mute">This applies only to these selected prospects:</p>
            <ul className="list-disc pl-4">
              {targets.map((t) => (
                <li key={t.id}>{t.name}</li>
              ))}
            </ul>
          </div>
        )}
        {decision === "rejected" && (
          <label className="block">
            <span className="label">Reason</span>
            <select required value={reason} onChange={(e) => setReason(e.target.value)} className="field">
              <option value="">Choose a reason…</option>
              {options(REJECTION_REASONS).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
        )}
        {decision === "on_hold" && (
          <label className="block">
            <span className="label">Revisit on <span className="font-normal text-faint">(optional)</span></span>
            <input type="date" value={revisit} onChange={(e) => setRevisit(e.target.value)} className="field" />
          </label>
        )}
        {decision !== "approved" && (
          <label className="block">
            <span className="label">
              {decision === "changes_requested" ? "What should ProdDock change?" : decision === "withdrawn" ? "Why are you withdrawing approval?" : "Explanation"}
              {!commentRequired && <span className="font-normal text-faint"> (optional)</span>}
            </span>
            <textarea rows={3} required={commentRequired} value={comment} onChange={(e) => setComment(e.target.value)} className="field" maxLength={4000} autoFocus={decision !== "rejected"} />
          </label>
        )}
        {decision === "approved" && !bulk && <p className="text-[13px] text-mute">Viewing a prospect never approves it. This records your explicit approval of the version you have read.</p>}
        {bulk && (
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" required />
            <span>I have reviewed these {targets.length} prospects and want to {c.verb.toLowerCase()} them.</span>
          </label>
        )}
        {error && <p role="alert" className="rounded-[6px] border border-[#ecc7c1] bg-neg-soft px-3 py-2 text-[13px] text-neg">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={buttonClass("ghost")}>Cancel</button>
          <button type="submit" disabled={pending || (bulk && !confirmed)} className={buttonClass(decision === "approved" ? "primary" : decision === "rejected" || decision === "withdrawn" ? "danger" : "secondary")}>
            {pending && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
            {c.verb}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Decision buttons for the prospect dossier. */
export function DecisionPanel({
  prospectId,
  name,
  status,
  nextHref,
}: {
  prospectId: string;
  name: string;
  status: string;
  nextHref?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Decision | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const targets = [{ id: prospectId, name }];
  const done = (m: string) => {
    setMsg(m);
    if (nextHref) router.push(nextHref);
  };
  const reviewable = ["pending_approval", "on_hold", "changes_requested", "rejected", "withdrawn", "not_required"].includes(status);
  // Keyboard shortcuts in the dossier: a / r / c / h.
  useEffect(() => {
    if (!reviewable) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (open || e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const map: Record<string, Decision> = { a: "approved", r: "rejected", c: "changes_requested", h: "on_hold" };
      const d = map[e.key.toLowerCase()];
      if (d) {
        e.preventDefault();
        setOpen(d);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, reviewable]);
  return (
    <div>
      {msg && <p role="status" className="mb-2 rounded-[6px] bg-pos-soft px-3 py-2 text-[13px] text-pos">{msg}</p>}
      {status === "approved" ? (
        <button type="button" onClick={() => setOpen("withdrawn")} className={buttonClass("danger", "sm")}>
          <Undo2 aria-hidden className="h-3.5 w-3.5" /> Withdraw approval
        </button>
      ) : reviewable ? (
        <div className="grid grid-cols-2 gap-2">
          <DecisionButton onClick={() => setOpen("approved")} variant="primary" icon={<Check className="h-3.5 w-3.5" />} label="Approve" k="A" />
          <DecisionButton onClick={() => setOpen("rejected")} variant="danger" icon={<X className="h-3.5 w-3.5" />} label="Reject" k="R" />
          <DecisionButton onClick={() => setOpen("changes_requested")} icon={<PencilLine className="h-3.5 w-3.5" />} label="Request changes" k="C" />
          <DecisionButton onClick={() => setOpen("on_hold")} icon={<PauseCircle className="h-3.5 w-3.5" />} label="Put on hold" k="H" />
        </div>
      ) : (
        <p className="text-[13px] text-mute">No decision is needed at this stage.</p>
      )}
      <DecisionModal decision={open} targets={targets} onClose={() => setOpen(null)} onDone={done} />
    </div>
  );
}

function DecisionButton({ onClick, label, icon, k, variant = "secondary" }: { onClick: () => void; label: string; icon: React.ReactNode; k: string; variant?: "primary" | "secondary" | "danger" }) {
  return (
    <button type="button" onClick={onClick} className={cx(buttonClass(variant, "md"), "justify-between")}>
      <span className="inline-flex items-center gap-1.5">{icon}{label}</span>
      <kbd aria-hidden className={cx("rounded-[3px] px-1 font-mono text-[10.5px]", variant === "primary" ? "bg-white/15 text-white/80" : "border border-line text-faint")}>{k}</kbd>
    </button>
  );
}
