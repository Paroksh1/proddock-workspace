import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { buildResearchContext, contextMarkdown, contextPrompt } from "@/server/research-context";

/**
 * Export Research Context: the current campaign settings for the external research environment.
 * Staff only, scoped to one campaign the user can staff (row-level security applies).
 * ?format=json | md | prompt   ?history=0 omits earlier research and rejected history.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ campaignId: string }> }) {
  const user = await getCurrentUser();
  if (!user?.isStaff) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!rateLimit(`context:${user.id}`, 30, 60_000).allowed) return NextResponse.json({ error: "Too many exports. Try again in a minute." }, { status: 429 });
  const { campaignId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const format = req.nextUrl.searchParams.get("format") ?? "json";
  const history = req.nextUrl.searchParams.get("history") !== "0";
  const ctx = await asUser(user.id, async (tx) => {
    const c = await buildResearchContext(tx, campaignId, { history });
    if (c) {
      const [w] = await tx<{ workspace_id: string }[]>`select workspace_id from campaigns where id = ${campaignId}`;
      await tx`select app.log_event(${w!.workspace_id}::uuid, 'campaign.context_exported', 'campaign', ${campaignId}::uuid,
        ${`Research context exported (${format}${history ? ", with history" : ""}).`}, null, null, false)`;
    }
    return c;
  });
  if (!ctx) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const slug = ctx.campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "campaign";
  const day = ctx.generated_at.slice(0, 10);
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (format === "md") {
    return new NextResponse(contextMarkdown(ctx), { headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="research-context-${slug}-${day}.md"` } });
  }
  if (format === "prompt") {
    return new NextResponse(contextPrompt(ctx), { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
  }
  return new NextResponse(JSON.stringify(ctx, null, 2), { headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="research-context-${slug}-${day}.json"` } });
}
