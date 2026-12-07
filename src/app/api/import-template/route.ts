import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { TEMPLATE_COLUMNS } from "@/lib/research/table-map";

/** Spreadsheet template for the Import Research centre. Header row only, so it can be filled in directly. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.isStaff) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = `﻿${TEMPLATE_COLUMNS.join(",")}\r\n`;
  return new NextResponse(body, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="proddock-research-template.csv"', "Cache-Control": "no-store" },
  });
}
