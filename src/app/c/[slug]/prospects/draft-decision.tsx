"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { decideMessage } from "@/server/actions/review";
import { buttonClass } from "@/components/ui";

/** Client approval of an email draft that ProdDock will send from its own mail client. */
export function DraftDecision({ draftId }: { draftId: string }) {
  const [changes, setChanges] = useState(false);
  return (
    <ActionForm action={decideMessage} className="mt-3">
      <input type="hidden" name="draftId" value={draftId} />
      {changes ? (
        <div className="space-y-2">
          <label className="block">
            <span className="label">What should ProdDock change?</span>
            <textarea name="feedback" rows={3} required className="field" autoFocus maxLength={4000} />
          </label>
          <div className="flex gap-2">
            <SubmitButton name="decision" value="changes_requested" size="sm">Send feedback</SubmitButton>
            <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setChanges(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <SubmitButton name="decision" value="approved" size="sm">Approve this email</SubmitButton>
          <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setChanges(true)}>Request changes</button>
        </div>
      )}
    </ActionForm>
  );
}
