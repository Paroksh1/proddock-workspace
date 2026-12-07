import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  // Optional `next`: after signing out, the sign-in page sends the next account to this path.
  const form = await request.formData().catch(() => null);
  const next = form?.get("next");
  const url = new URL("/login", request.url);
  if (typeof next === "string" && next.startsWith("/") && !next.startsWith("//")) url.searchParams.set("next", next);
  return NextResponse.redirect(url, { status: 303 });
}
