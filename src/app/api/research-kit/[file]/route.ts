import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { EXAMPLE_RESEARCH, RESEARCH_JSON_SCHEMA, RESEARCH_JSON_SCHEMA_V1, claudeInstructions } from "@/lib/research/claude-kit";

/** Downloadable import contract: JSON Schema (2.0 and 1), the example file and the generic instructions. Staff only. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const user = await getCurrentUser();
  if (!user?.isStaff) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { file } = await params;
  const json = (name: string, body: unknown) =>
    new NextResponse(JSON.stringify(body, null, 2), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
  if (file === "schema") return json("proddock-research-schema-2.0.json", RESEARCH_JSON_SCHEMA);
  if (file === "schema-v1") return json("proddock-research-schema-1.json", RESEARCH_JSON_SCHEMA_V1);
  if (file === "example") return json("proddock-research-example-2.0.json", EXAMPLE_RESEARCH);
  if (file === "instructions") return new NextResponse(claudeInstructions(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": 'attachment; filename="proddock-research-instructions.txt"', "Cache-Control": "no-store" } });
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}
