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

const DOCUMENT_TYPES = ["client_research_document", "internal_research_document", "structured_import_file", "internal_qc_file", "other"] as const;
const BATCH_ALLOWED = /\.(pdf|json|md|txt|csv|xlsx?|docx?|png|jpe?g|webp)$/i;

/**
 * Attach a research document to a batch (spec §16): the PDF a research run produced, the
 * structured file it was imported from, or an internal QC file. Stored privately; only a
 * client-facing research document can be shared with the client, and only once the batch is
 * published (enforced again by the attachments select policy).
 */
export async function uploadBatchDocument(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const batchId = String(fd.get("batchId") ?? "");
  const runId = String(fd.get("runId") ?? "") || null;
  const documentType = String(fd.get("documentType") ?? "");
  const file = fd.get("file");
  if (!(DOCUMENT_TYPES as readonly string[]).includes(documentType)) return { ok: false, error: "Choose the document type." };
  const clientVisible = documentType === "client_research_document" && fd.get("clientVisible") === "on";
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file to attach." };
  if (file.size > MAX_BYTES) return { ok: false, error: "Files must be 10 MB or smaller." };
  const name = file.name.replace(/[^\w.\- ()]+/g, "_").slice(-150);
  if (!BATCH_ALLOWED.test(name)) return { ok: false, error: "That file type is not accepted. Use PDF, JSON, Markdown, text, CSV, Office documents or images." };
  try {
    const batch = await asUser(user.id, async (tx) => {
      const [b] = await tx<{ workspace_id: string; title: string }[]>`select workspace_id, title from batches where id = ${batchId}`;
      if (!b) return null;
      if (runId) {
        const [r] = await tx<{ ok: boolean }[]>`select exists (select 1 from import_runs where id = ${runId} and workspace_id = ${b.workspace_id}) as ok`;
        if (!r?.ok) return null;
      }
      return b;
    });
    if (!batch) return { ok: false, error: "Batch not found." };
    const path = `${batch.workspace_id}/batches/${batchId}/${randomUUID()}-${name}`;
    const { error } = await supabaseAdmin().storage.from("attachments").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error) return { ok: false, error: `Upload failed: ${error.message}` };
    try {
      await asUser(user.id, async (tx) => {
        await tx`insert into attachments (workspace_id, prospect_id, batch_id, import_run_id, document_type, storage_path, filename, mime_type, size_bytes, client_visible, uploaded_by)
                 values (${batch.workspace_id}, null, ${batchId}, ${runId}, ${documentType}, ${path}, ${name}, ${file.type || null}, ${file.size}, ${clientVisible}, ${user.id})`;
        await tx`select app.log_event(${batch.workspace_id}::uuid, 'attachment.added', 'batch', ${batchId}::uuid, ${`Research document attached to ${batch.title}: ${name} (${documentType.replace(/_/g, " ")}).`}, null, null, false)`;
      });
    } catch (e) {
      await supabaseAdmin().storage.from("attachments").remove([path]);
      throw e;
    }
    revalidatePath(`/admin/batches/${batchId}`);
    return { ok: true, message: clientVisible ? "Attached. The client sees it once the batch is published." : "Attached (ProdDock only)." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function updateBatchDocument(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireStaff();
  const id = String(fd.get("id") ?? "");
  const op = String(fd.get("op") ?? "");
  try {
    return await asUser(user.id, async (tx) => {
      const [a] = await tx<{ batch_id: string | null; workspace_id: string; filename: string; document_type: string | null }[]>`
        select batch_id, workspace_id, filename, document_type from attachments where id = ${id} and prospect_id is null`;
      if (!a?.batch_id) return { ok: false, error: "Document not found." };
      if (op === "archive") {
        const [perm] = await tx<{ ok: boolean }[]>`select app.can_delete(${a.workspace_id}::uuid) as ok`;
        if (!perm?.ok) return { ok: false, error: "You do not have permission to remove files." };
        await tx`update attachments set archived_at = now() where id = ${id}`;
      } else if (op === "share" || op === "unshare") {
        if (op === "share" && a.document_type !== "client_research_document") return { ok: false, error: "Only a client-facing research document can be shared with the client." };
        await tx`update attachments set client_visible = ${op === "share"} where id = ${id}`;
      } else return { ok: false, error: "Unknown action." };
      await tx`select app.log_event(${a.workspace_id}::uuid, ${`attachment.${op}`}, 'batch', ${a.batch_id}::uuid, ${`Batch document ${a.filename}: ${op}.`}, null, null, false)`;
      revalidatePath(`/admin/batches/${a.batch_id}`);
      return { ok: true, message: op === "archive" ? "Document removed. It stays in the audit history." : op === "share" ? "Shared with the client (visible while the batch is published)." : "No longer shared with the client." };
    });
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
