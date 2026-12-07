import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, getWorkspaceById } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { renderReportPdf } from "@/server/report-pdf";
import type { RevisionData } from "@/components/report-view";

export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!rateLimit(`pdf:${user.id}`, 20, 60_000).allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const revParam = Number(req.nextUrl.searchParams.get("rev")) || null;
  // report_revisions is readable by anyone with workspace access; drafts (reports table) are staff-only and never rendered here.
  const row = await asUser(user.id, async (tx) => {
    const [r] = await tx<(RevisionData & { workspace_id: string; campaign_name: string })[]>`
      select x.title, x.revision, x.kind, x.period_start, x.period_end, x.cutoff_at, x.sections, x.metrics, x.revision_note, x.published_at, x.workspace_id, c.name as campaign_name
      from report_revisions x join campaigns c on c.id = x.campaign_id
      where x.report_id = ${id} and (${revParam}::int is null or x.revision = ${revParam}) order by x.revision desc limit 1`;
    return r ?? null;
  });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const ws = await getWorkspaceById(user, row.workspace_id);
  const pdf = await renderReportPdf(row, { tz: ws.timezone, client: ws.clientOrgName, campaign: row.campaign_name, sample: ws.isSample });
  const name = `${ws.slug}-${row.title.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}-r${row.revision}.pdf`;
  return new NextResponse(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
