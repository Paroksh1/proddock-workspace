"use server";
import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";
import { SCOPE_COOKIE } from "@/server/scope";

export async function setAdminWorkspace(value: string): Promise<void> {
  await requireStaff();
  const store = await cookies();
  if (value === "all" || !/^[0-9a-f-]{36}$/i.test(value)) store.delete(SCOPE_COOKIE);
  else store.set(SCOPE_COOKIE, value, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 180 });
}
