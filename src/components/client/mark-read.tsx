"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { markNotificationsRead } from "@/server/actions/comments";

export function MarkReadButton({ id, label }: { id: string; label: string }) {
  return (
    <ActionForm action={markNotificationsRead} showMessage={false}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton variant="ghost" size="sm">{label}</SubmitButton>
    </ActionForm>
  );
}
