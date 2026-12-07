"use client";
import { FileText } from "lucide-react";
import { Section, Pill } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { uploadAttachment, updateAttachment } from "@/server/actions/attachments";
import { formatDate } from "@/lib/format";

export function AttachmentPanel({ prospectId, items, tz }: { prospectId: string; workspaceId: string; items: { id: string; filename: string; size_bytes: number | null; client_visible: boolean; created_at: string }[]; tz: string }) {
  return (
    <Section title="Files" description="Stored privately. Downloads use short-lived signed links.">
      {items.length > 0 && (
        <ul className="mb-3 space-y-2">
          {items.map((a) => (
            <li key={a.id} className="text-[13px]">
              <a href={`/api/attachments/${a.id}`} className="link inline-flex items-center gap-1.5 break-all"><FileText aria-hidden className="h-3.5 w-3.5 shrink-0" />{a.filename}</a>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-mute">
                {a.client_visible ? <Pill tone="info">Client-visible</Pill> : <Pill tone="muted">ProdDock only</Pill>}
                <span>{a.size_bytes ? `${Math.max(1, Math.round(a.size_bytes / 1024))} KB · ` : ""}{formatDate(a.created_at, tz)}</span>
                <ActionForm action={updateAttachment} showMessage={false}>
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="op" value={a.client_visible ? "unshare" : "share"} />
                  <SubmitButton variant="ghost" size="sm">{a.client_visible ? "Hide from client" : "Share with client"}</SubmitButton>
                </ActionForm>
                <ActionForm action={updateAttachment} showMessage={false}>
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="op" value="archive" />
                  <SubmitButton variant="ghost" size="sm">Remove</SubmitButton>
                </ActionForm>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={uploadAttachment} resetOnSuccess>
        <input type="hidden" name="prospectId" value={prospectId} />
        <label className="label" htmlFor="file">Add a file (max 10 MB)</label>
        <input id="file" name="file" type="file" required className="block w-full text-[12.5px] file:mr-2 file:rounded-[5px] file:border file:border-line-2 file:bg-surface file:px-2 file:py-1" />
        <label className="mt-2 inline-flex items-center gap-2 text-[12.5px]"><input type="checkbox" name="clientVisible" /> Share with the client</label>
        <div className="mt-2"><SubmitButton size="sm" variant="secondary">Upload</SubmitButton></div>
      </ActionForm>
    </Section>
  );
}
