import "server-only";
import { cache } from "react";
import { redirect, notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { asSystem, asUser } from "@/lib/db";

export type GlobalRole = "super_admin" | "operations" | "client";
export type MemberRole = "operations" | "client_reviewer" | "client_viewer";

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  title: string | null;
  role: GlobalRole;
  isStaff: boolean;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
}

export interface WorkspaceContext {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  status: string;
  clientExportsEnabled: boolean;
  isSample: boolean;
  clientOrgName: string;
  /** Role of the current user in this workspace ('super_admin' for super admins without membership). */
  memberRole: MemberRole | "super_admin";
  isStaff: boolean;
  isReviewer: boolean;
  canPublish: boolean;
  canDelete: boolean;
}

/** The verified signed-in user, or null. Deactivated accounts are treated as signed out. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const rows = await asSystem((tx) => tx<
    { id: string; email: string; full_name: string; title: string | null; global_role: GlobalRole; is_active: boolean; must_change_password: boolean }[]
  >`select id, email, full_name, title, global_role, is_active, must_change_password from profiles where id = ${data.user.id}`);
  const p = rows[0];
  if (!p || !p.is_active) return null;
  return {
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    title: p.title,
    role: p.global_role,
    isStaff: p.global_role !== "client",
    isSuperAdmin: p.global_role === "super_admin",
    mustChangePassword: p.must_change_password,
  };
});

export async function requireUser(opts: { allowPasswordChange?: boolean } = {}): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?reason=signed-out");
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect("/account/password");
  return user;
}

export async function requireStaff(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.isStaff) redirect("/");
  return user;
}

export async function requireSuperAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.isSuperAdmin) redirect("/admin?denied=1");
  return user;
}

/** Workspaces the user can open (RLS-filtered). */
export const listAccessibleWorkspaces = cache(async (userId: string) => {
  return asUser(userId, (tx) => tx<
    { id: string; name: string; slug: string; status: string; client_org_name: string; is_sample: boolean }[]
  >`select w.id, w.name, w.slug, w.status, o.name as client_org_name, w.is_sample
    from workspaces w join client_organisations o on o.id = w.client_org_id
    where w.status = 'active' order by w.name`);
});

/** Resolve a workspace by slug for the current user. 404 if the user has no access (RLS). */
export const getWorkspaceBySlug = cache(async (user: CurrentUser, slug: string): Promise<WorkspaceContext> => {
  const rows = await asUser(user.id, (tx) => tx<
    { id: string; name: string; slug: string; timezone: string; status: string; client_exports_enabled: boolean;
      is_sample: boolean; client_org_name: string; role: MemberRole | null; can_publish: boolean | null; can_delete: boolean | null }[]
  >`select w.id, w.name, w.slug, w.timezone, w.status, w.client_exports_enabled, w.is_sample, o.name as client_org_name,
           m.role, m.can_publish, m.can_delete
    from workspaces w join client_organisations o on o.id = w.client_org_id
    left join workspace_members m on m.workspace_id = w.id and m.user_id = ${user.id}
    where w.slug = ${slug}`);
  const w = rows[0];
  if (!w) notFound();
  const memberRole = user.isSuperAdmin ? "super_admin" : w.role;
  if (!memberRole) notFound();
  const isStaff = user.isSuperAdmin || memberRole === "operations";
  return {
    id: w.id,
    name: w.name,
    slug: w.slug,
    timezone: w.timezone,
    status: w.status,
    clientExportsEnabled: w.client_exports_enabled,
    isSample: w.is_sample,
    clientOrgName: w.client_org_name,
    memberRole,
    isStaff,
    isReviewer: memberRole === "client_reviewer",
    canPublish: user.isSuperAdmin || (memberRole === "operations" && !!w.can_publish),
    canDelete: user.isSuperAdmin || (memberRole === "operations" && !!w.can_delete),
  };
});

export async function getWorkspaceById(user: CurrentUser, id: string): Promise<WorkspaceContext> {
  const rows = await asUser(user.id, (tx) => tx<{ slug: string }[]>`select slug from workspaces where id = ${id}`);
  if (!rows[0]) notFound();
  return getWorkspaceBySlug(user, rows[0].slug);
}
