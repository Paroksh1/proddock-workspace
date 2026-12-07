"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, FileUp, MessageSquarePlus, PlusCircle, X } from "lucide-react";
import { Modal } from "@/components/client/confirm";
import { Button, buttonClass, cx } from "@/components/ui";
import { QuickProspectForm, type QuickBatch, type QuickCampaign } from "@/components/admin/quick-prospect-form";
import { QuickResponseForm, type ResponseProspect } from "@/components/admin/quick-response-form";

export function TodayActions({
  campaignId, campaigns, batches, responseProspects, importHref, batchHref, reportHref,
}: {
  campaignId: string | null;
  campaigns: QuickCampaign[];
  batches: QuickBatch[];
  responseProspects: ResponseProspect[];
  importHref: string;
  batchHref: string | null;
  reportHref: string;
}) {
  const [dialog, setDialog] = useState<"add" | "response" | null>(null);
  const router = useRouter();
  const close = () => { setDialog(null); router.refresh(); };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Link href={importHref} className={buttonClass("primary")}><FileUp className="h-4 w-4" /> Import research</Link>
        <Button onClick={() => setDialog("add")}><PlusCircle className="h-4 w-4" /> Quick add prospect</Button>
        {batchHref && <Link href={batchHref} className={buttonClass()}>Review &amp; publish today&apos;s batch</Link>}
        <Link href="/admin/approvals" className={buttonClass()}>Client decisions</Link>
        <Link href="/admin/outreach" className={buttonClass()}>Record outreach</Link>
        <Button onClick={() => setDialog("response")}><MessageSquarePlus className="h-4 w-4" /> Record response</Button>
        <Link href={reportHref} className={buttonClass()}>Publish daily update</Link>
      </div>
      <Modal open={dialog === "add"} onOpenChange={(o) => !o && close()} title="Quick add prospect" description="Saved to today's draft batch. Nothing is published." wide>
        <QuickProspectForm campaigns={campaigns} batches={batches} initialCampaignId={campaignId} onSaved={close} advancedHref="/admin/prospects/new?full=1" />
      </Modal>
      <Modal open={dialog === "response"} onOpenChange={(o) => !o && close()} title="Record a response" description="A reply received in the external mailbox. Recorded history only; nothing is sent." wide>
        <QuickResponseForm prospects={responseProspects} onDone={close} />
      </Modal>
    </>
  );
}

export interface ChecklistStep { label: string; done: boolean; href: string }

/** First-time setup checklist. Hidden once every step is done, or when dismissed on this device. */
export function OnboardingChecklist({ steps }: { steps: ChecklistStep[] }) {
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    // Read after hydration: the dismissal lives in this browser only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDismissed(localStorage.getItem("pd-onboarding-dismissed") === "1");
  }, []);
  const done = steps.filter((s) => s.done).length;
  if (dismissed || done === steps.length) return null;
  const next = steps.find((s) => !s.done);
  return (
    <div className="panel mb-6 p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-semibold">Getting started: {done} of {steps.length} done</p>
          <p className="text-[12.5px] text-mute">The first client from setup to first progress update. Next: {next?.label}.</p>
        </div>
        <button className="rounded p-1 text-mute hover:bg-paper-2" aria-label="Hide the getting-started checklist"
          onClick={() => { localStorage.setItem("pd-onboarding-dismissed", "1"); setDismissed(true); }}><X className="h-4 w-4" /></button>
      </div>
      <ol className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.label}>
            <Link href={s.href} className={cx("flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[13px] hover:bg-paper-2", s.done && "text-mute line-through")}>
              <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px]", s.done ? "border-positive bg-positive text-paper" : "border-line")}>
                {s.done ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              {s.label}
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
