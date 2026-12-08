"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { updateBatchDocument } from "@/server/actions/attachments";

export function BatchDocumentActions({ id, shared, shareable, canDelete }: { id: string; shared: boolean; shareable: boolean; canDelete: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {(shareable || shared) && (
        <ActionForm action={updateBatchDocument} showMessage={false}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={shared ? "unshare" : "share"} />
          <SubmitButton size="sm" variant="ghost">{shared ? "Stop sharing" : "Share with client"}</SubmitButton>
        </ActionForm>
      )}
      {canDelete && (
        <ActionForm action={updateBatchDocument} showMessage={false}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="archive" />
          <SubmitButton size="sm" variant="ghost">Remove</SubmitButton>
        </ActionForm>
      )}
    </span>
  );
}
