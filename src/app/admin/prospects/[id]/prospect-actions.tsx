"use client";
import { useState } from "react";
import { Section, Button, Notice } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { publishRevision, archiveProspect } from "@/server/actions/prospects";

export function ProspectActions({
  id, published, hasChanges, material, canPublish, canDelete, archived,
}: { id: string; published: boolean; hasChanges: boolean; material: boolean; canPublish: boolean; canDelete: boolean; archived: boolean }) {
  const [pub, setPub] = useState(false);
  const [arch, setArch] = useState(false);
  if (archived) return null;
  return (
    <Section title="Actions">
      <div className="flex flex-col gap-2">
        {published && (
          <Button onClick={() => setPub(true)} variant={hasChanges ? "accent" : "secondary"} disabled={!hasChanges || !canPublish}
            title={!canPublish ? "You do not have publishing rights in this workspace." : !hasChanges ? "No unpublished changes." : undefined}>
            Publish update to client
          </Button>
        )}
        {!published && <p className="text-[12.5px] text-mute">Publish this prospect by adding it to a research batch and publishing the batch.</p>}
        {canDelete && <Button variant="danger" onClick={() => setArch(true)}>Archive prospect</Button>}
        {!canPublish && published && <p className="text-[12px] text-faint">Publishing needs publish rights in this workspace.</p>}
      </div>

      <Modal open={pub} onOpenChange={setPub} title="Publish update to the client" description="The client will see a new version. Earlier versions stay in the history.">
        <ActionForm action={publishRevision} onSuccess={() => setPub(false)}>
          <input type="hidden" name="id" value={id} />
          {material && (
            <Notice tone="caution" className="mb-3">
              These changes affect material information (organisation, website, project, primary contact or outreach rationale).
              They will be published as a revision and the prospect returns to pending approval.
            </Notice>
          )}
          <fieldset className="space-y-2 text-[13px]">
            <legend className="label">Type of update</legend>
            <label className="flex items-start gap-2">
              <input type="radio" name="kind" value="revision" defaultChecked={material} required />
              <span><strong>Revision</strong> — resubmit for client approval.</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="kind" value="minor_correction" defaultChecked={!material} disabled={material} />
              <span><strong>Minor correction</strong> — typo or formatting; the client&apos;s decision stands.</span>
            </label>
          </fieldset>
          <label className="label mt-3" htmlFor="rev-summary">What changed (shown to the client)</label>
          <textarea id="rev-summary" name="summary" rows={3} required className="field" placeholder="e.g. Replaced the primary contact after the client's feedback." />
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setPub(false)}>Cancel</Button>
            <SubmitButton variant="accent">Publish</SubmitButton>
          </div>
        </ActionForm>
      </Modal>

      <Modal open={arch} onOpenChange={setArch} title="Archive this prospect?" description="Archived prospects disappear from active lists and outreach. Nothing is permanently deleted; history and decisions are kept.">
        <ActionForm action={archiveProspect} onSuccess={() => setArch(false)}>
          <input type="hidden" name="id" value={id} />
          <label className="label" htmlFor="arch-reason">Reason</label>
          <input id="arch-reason" name="reason" required className="field" />
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setArch(false)}>Cancel</Button>
            <SubmitButton variant="danger">Archive</SubmitButton>
          </div>
        </ActionForm>
      </Modal>
    </Section>
  );
}
