"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { asSystem } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import type { ActionResult } from "@/lib/action";

const schema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  next: z.string().optional(),
});

export async function signIn(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const parsed = schema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
  const { email, password } = parsed.data;
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
  const rl = rateLimit(`login:${ip}:${email}`, 8, 15 * 60_000);
  if (!rl.allowed) {
    return { ok: false, error: `Too many attempts. Try again in ${Math.ceil(rl.retryAfterSec / 60)} minutes.` };
  }
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { ok: false, error: "The email or password is incorrect." };
  const rows = await asSystem((tx) => tx<{ is_active: boolean; global_role: string }[]>`
    select is_active, global_role from profiles where id = ${data.user.id}`);
  if (!rows[0] || !rows[0].is_active) {
    await supabase.auth.signOut();
    return { ok: false, error: "This account is not active. Contact ProdDock if you need access." };
  }
  const next = parsed.data.next;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  redirect(safeNext);
}
