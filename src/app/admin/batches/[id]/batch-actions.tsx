"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Section, Button, buttonClass } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { publishBatch, setBatchStatus } from "@/server/actions/batches";
import { assignProspectsToBatch } from "@/server/actions/prospects";

export function BatchActions({ id, status, canPublish, canDelete, publishableCount, blocking, flagged = 0 }: { id: string; status: string; canPublish: boolean; canDelete: boolean; publishableCount: number; blocking: number; flagged?: number }) {
  const [open, setOpen] = useState(false);
  const [arch, setArch] = useState(false);
  const draft = status === "draft" || status === "ready";
  return (
    <Section title="Actions">
      <div className="flex flex-col gap-2">
        {status === "draft" && !canPublish && (
          <ActionForm action={setBatchStatus}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="ready" />
            <SubmitButton variant="secondary" className="w-full">Mark ready for a publisher</SubmitButton></ActionForm>
        )}
        {status === "ready" && (
          <ActionForm action={setBatchStatus}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="draft" />
            <SubmitButton variant="ghost" className="w-full">Move back to draft</SubmitButton></ActionForm>
        )}
        {draft && (
          <Button variant="accent" onClick={() => setOpen(true)} disabled={!canPublish || publishableCount === 0 || blocking > 0}
            title={!canPublish ? "You do not have publishing rights." : blocking > 0 ? "Some prospects are still drafts." : undefined}>
            Publish to client
          </Button>
        )}
        {draft && !canPublish && <p className="text-[12px] text-faint">Publishing needs publish rights in this workspace. Mark it ready and a colleague with rights can publish.</p>}
        {canDelete && status !== "archived" && <Button variant="danger" onClick={() => setArch(true)}>Archive batch</Button>}
      </div>
      <Modal open={open} onOpenChange={setOpen} title={`Publish ${publishableCount} prospect${publishableCount === 1 ? "" : "s"}?`}
        description="They become visible to the client, who gets one in-app notification for the whole batch. No email is sent. Internal notes are never included.">
        <ActionForm action={publishBatch} onSuccess={() => setOpen(false)}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="confirm" value="yes" />
          {flagged > 0 && <p className="text-[13px] text-caution">{flagged} prospect{flagged === 1 ? " has" : "s have"} warnings in the Check column. You can publish anyway.</p>}
          <p className="mt-2 text-[13px] text-mute">Want to look first? <Link href={`/admin/batches/${id}/preview`} className="link" target="_blank">Open the client preview</Link>.</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <SubmitButton variant="accent">Publish to client</SubmitButton>
          </div>
        </ActionForm>
      </Modal>
      <Modal open={arch} onOpenChange={setArch} title="Archive this batch?" description="It disappears from active lists. Prospects, versions and decisions are kept.">
        <ActionForm action={setBatchStatus} onSuccess={() => setArch(false)}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="archived" />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setArch(false)}>Cancel</Button><SubmitButton variant="danger">Archive</SubmitButton></div>
        </ActionForm>
      </Modal>
    </Section>
  );
}

export function AddToBatch({ batchId, available }: { batchId: string; available: { id: string; organisation_name: string; research_status: string }[] }) {
  const [sel, setSel] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium">Add unbatched prospects from this campaign</p>
      <div className="flex flex-wrap items-start gap-2">
        <label className="min-w-[260px] flex-1">
          <span className="sr-only">Prospects to add</span>
          <select multiple value={sel} onChange={(e) => setSel([...e.target.selectedOptions].map((o) => o.value))} className="field h-28">
            {available.map((p) => <option key={p.id} value={p.id}>{p.organisation_name} ({p.research_status.replace(/_/g, " ")})</option>)}
          </select>
        </label>
        <button type="button" disabled={!sel.length || pending} className={buttonClass("secondary", "sm")}
          onClick={() => start(async () => { const r = await assignProspectsToBatch(sel, batchId); setMsg(r.ok ? r.message ?? "" : r.error ?? ""); if (r.ok) { setSel([]); router.refresh(); } })}>
          Add {sel.length || ""} to batch
        </button>
      </div>
      {msg && <p role="status" className="mt-1 text-[12.5px] text-mute">{msg}</p>}
    </div>
  );
}
