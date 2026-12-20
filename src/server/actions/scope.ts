"use server";
import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";
import { SCOPE_COOKIE, SCOPE_COOKIE_OPTIONS, scopeValue } from "@/lib/scope-cookie";

export async function setAdminWorkspace(value: string): Promise<void> {
  await requireStaff();
  const store = await cookies();
  const id = scopeValue(value);
  if (!id) store.delete(SCOPE_COOKIE);
  else store.set(SCOPE_COOKIE, id, SCOPE_COOKIE_OPTIONS);
}
