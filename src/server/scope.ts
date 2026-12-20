import "server-only";
import { cookies } from "next/headers";
import { listAccessibleWorkspaces, type CurrentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";

import { SCOPE_COOKIE } from "@/lib/scope-cookie";

export { SCOPE_COOKIE };

/** The admin's selected workspace filter ("all" or a workspace id they can access). */
export async function getAdminScope(user: CurrentUser, override?: string | null) {
  const workspaces = await listAccessibleWorkspaces(user.id);
  const store = await cookies();
  const raw = override ?? store.get(SCOPE_COOKIE)?.value ?? "all";
  const current = workspaces.find((w) => w.id === raw) ?? null;
  return { workspaces, workspaceId: current?.id ?? null, workspace: current };
}

export async function unreadCount(userId: string): Promise<number> {
  const [r] = await asUser(userId, (tx) => tx<{ n: number }[]>`
    select coalesce(sum(count), 0)::int as n from notifications where user_id = ${userId} and read_at is null`);
  return r?.n ?? 0;
}
