"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { asUser } from "@/lib/db";
import type { ActionResult } from "@/lib/action";

const passwordRule = z
  .string()
  .min(12, "Use at least 12 characters.")
  .regex(/[a-z]/, "Include a lower-case letter.")
  .regex(/[A-Z]/, "Include an upper-case letter.")
  .regex(/[0-9]/, "Include a number.");

export async function changePassword(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireUser({ allowPasswordChange: true });
  const pw = passwordRule.safeParse(fd.get("password"));
  if (!pw.success) return { ok: false, error: pw.error.issues[0]!.message };
  if (fd.get("password") !== fd.get("confirm")) return { ok: false, error: "The two passwords do not match." };
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.updateUser({ password: pw.data });
  if (error) return { ok: false, error: error.message.includes("different") ? "Choose a password you have not used here before." : "The password could not be changed. Try a different one." };
  await asUser(user.id, async (tx) => {
    await tx`update profiles set must_change_password = false where id = ${user.id}`;
    if (user.isStaff) {
      await tx`select app.log_event(null, 'account.password_changed', 'profile', ${user.id}::uuid, ${`${user.fullName} changed their password.`}, null, null, false)`;
    }
  });
  redirect("/");
}
