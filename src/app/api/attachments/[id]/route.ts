import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Authorised download. Access is checked against the attachments table under the caller's RLS
 * context; clients additionally need the file to be part of the version published to them.
 * The response is a redirect to a signed URL that expires after 60 seconds.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!rateLimit(`dl:${user.id}`, 60, 60_000).allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const row = await asUser(user.id, async (tx) => {
    const [a] = await tx<{ storage_path: string; filename: string; prospect_id: string | null; batch_id: string | null; workspace_id: string }[]>`
      select storage_path, filename, prospect_id, batch_id, workspace_id from attachments where id = ${id}`;
    if (!a) return null;
    if (!user.isStaff && !a.prospect_id) {
      // Batch research document: the select policy already limited clients to a shared
      // client-facing document of a published batch.
      if (!a.batch_id) return null;
      await tx`select app.log_event(${a.workspace_id}::uuid, 'attachment.downloaded', 'batch', ${a.batch_id}::uuid, ${`${user.fullName} downloaded ${a.filename}.`}, null, null, false)`;
      return a;
    }
    if (!user.isStaff) {
      const [ok] = await tx<{ ok: boolean }[]>`
        select exists (select 1 from client_prospects cp where cp.id = ${a.prospect_id}
          and cp.snapshot->'attachments' @> ${JSON.stringify([{ id }])}::jsonb) as ok`;
      if (!ok?.ok) return null;
      await tx`select app.log_event(${a.workspace_id}::uuid, 'attachment.downloaded', 'prospect', ${a.prospect_id}::uuid, ${`${user.fullName} downloaded ${a.filename}.`}, null, null, false)`;
    }
    return a;
  });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data, error } = await supabaseAdmin().storage.from("attachments").createSignedUrl(row.storage_path, 60, { download: row.filename });
  if (error || !data) return NextResponse.json({ error: "File unavailable" }, { status: 404 });
  return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "no-store" } });
}
