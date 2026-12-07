"use server";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { requireStaff } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ActionResult } from "@/lib/action";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = /\.(pdf|png|jpe?g|webp|gif|docx?|xlsx?|pptx?|csv|txt)$/i;

export async function uploadAttachment(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const prospectId = String(fd.get("prospectId") ?? "");
  const file = fd.get("file");
  const clientVisible = fd.get("clientVisible") === "on";
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file to upload." };
  if (file.size > MAX_BYTES) return { ok: false, error: "Files must be 10 MB or smaller." };
  const name = file.name.replace(/[^\w.\- ()]+/g, "_").slice(-150);
  if (!ALLOWED.test(name)) return { ok: false, error: "That file type is not accepted. Use PDF, images, Office documents, CSV or text." };
  try {
    // Authorise first (RLS: only workspace staff can read the prospect and insert attachments).
    const ws = await asUser(user.id, async (tx) => {
      const [p] = await tx<{ workspace_id: string }[]>`select workspace_id from prospects where id = ${prospectId}`;
      return p?.workspace_id ?? null;
    });
    if (!ws) return { ok: false, error: "Prospect not found." };
    const path = `${ws}/${prospectId}/${randomUUID()}-${name}`;
    const { error } = await supabaseAdmin().storage.from("attachments").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error) return { ok: false, error: `Upload failed: ${error.message}` };
    try {
      await asUser(user.id, async (tx) => {
        await tx`insert into attachments (workspace_id, prospect_id, storage_path, filename, mime_type, size_bytes, client_visible, uploaded_by)
                 values (${ws}, ${prospectId}, ${path}, ${name}, ${file.type || null}, ${file.size}, ${clientVisible}, ${user.id})`;
        await tx`select app.log_event(${ws}::uuid, 'attachment.added', 'prospect', ${prospectId}::uuid, ${`Attachment added: ${name}.`}, null, null, false)`;
        await tx`select app.refresh_change_flags(${prospectId}::uuid) where exists (select 1 from prospects where id = ${prospectId} and current_version_id is not null)`;
      });
    } catch (e) {
      await supabaseAdmin().storage.from("attachments").remove([path]);
      throw e;
    }
    revalidatePath(`/admin/prospects/${prospectId}`);
    return { ok: true, message: clientVisible ? "File uploaded. It reaches the client with the next published version." : "File uploaded (ProdDock only)." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function updateAttachment(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id") ?? "");
  const op = String(fd.get("op") ?? "");
  try {
    return await asUser(user.id, async (tx) => {
      const [a] = await tx<{ prospect_id: string; workspace_id: string; filename: string }[]>`select prospect_id, workspace_id, filename from attachments where id = ${id}`;
      if (!a) return { ok: false, error: "Attachment not found." };
      if (op === "archive") {
        const [perm] = await tx<{ ok: boolean }[]>`select app.can_delete(${a.workspace_id}::uuid) as ok`;
        if (!perm?.ok) return { ok: false, error: "You do not have permission to remove files." };
        await tx`update attachments set archived_at = now() where id = ${id}`;
      } else if (op === "share" || op === "unshare") {
        await tx`update attachments set client_visible = ${op === "share"} where id = ${id}`;
      } else return { ok: false, error: "Unknown action." };
      await tx`select app.log_event(${a.workspace_id}::uuid, ${`attachment.${op}`}, 'prospect', ${a.prospect_id}::uuid, ${`Attachment ${a.filename}: ${op}.`}, null, null, false)`;
      await tx`select app.refresh_change_flags(${a.prospect_id}::uuid) where exists (select 1 from prospects where id = ${a.prospect_id} and current_version_id is not null)`;
      revalidatePath(`/admin/prospects/${a.prospect_id}`);
      return { ok: true, message: op === "archive" ? "File removed. It stays in the audit history." : "Visibility updated. Publish a correction for the client to see the change." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
