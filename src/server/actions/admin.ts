"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth";
import { asUser, dbErrorMessage } from "@/lib/db";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { optText, firstZodError } from "@/lib/schemas";
import type { ActionResult } from "@/lib/action";
import { passwordRule } from "@/lib/password-rule";

/** 16-character temporary password that satisfies the password policy. */
function temporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(16);
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}Aa7`;
}

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "workspace";

const workspaceSchema = z.object({
  clientName: z.string().trim().min(2, "Enter the client organisation name.").max(200),
  website: optText(300),
  country: optText(120),
  workspaceName: optText(200),
  slug: optText(48),
  timezone: z.string().trim().min(1).max(64).default("UTC"),
});

const personSchema = z.object({
  name: z.string().trim().min(2, "Enter each person's name.").max(200),
  email: z.string().trim().toLowerCase().email("Enter a valid email address for each person."),
  password: z.string().trim().max(200),
  role: z.enum(["client_reviewer", "client_viewer"]),
});

export interface ClientLogin { name: string; email: string; password: string; role: "client_reviewer" | "client_viewer"; generated: boolean }
export interface NewClientResult { workspaceId: string; name: string; slug: string; loginPath: string; mustChange: boolean; logins: ClientLogin[] }

/** The client's people from the New client form: parallel personName / personEmail / personPassword / personRole fields. */
function readPeople(fd: FormData): { people: ClientLogin[] } | { error: string } {
  const col = (k: string) => fd.getAll(k).map((v) => String(v));
  const names = col("personName"), emails = col("personEmail"), passwords = col("personPassword"), roles = col("personRole");
  const people: ClientLogin[] = [];
  for (let i = 0; i < names.length; i++) {
    const raw = { name: names[i] ?? "", email: emails[i] ?? "", password: passwords[i] ?? "", role: roles[i] || "client_reviewer" };
    if (!raw.name.trim() && !raw.email.trim() && !raw.password.trim()) continue; // an empty row
    const p = personSchema.safeParse(raw);
    if (!p.success) return { error: firstZodError(p.error) };
    let password = p.data.password;
    const generated = !password;
    if (generated) password = temporaryPassword();
    else {
      const ok = passwordRule.safeParse(password);
      if (!ok.success) return { error: `Password for ${p.data.email}: ${ok.error.issues[0]!.message}` };
    }
    people.push({ name: p.data.name, email: p.data.email, password, role: p.data.role, generated });
  }
  const seen = new Set<string>();
  for (const p of people) {
    if (seen.has(p.email)) return { error: `${p.email} is entered twice.` };
    seen.add(p.email);
  }
  return { people };
}

/**
 * Creates the client organisation, its private workspace (the client portal) and, when people are
 * given, their sign-in accounts with the passwords chosen here (or generated when left blank).
 * Either everything is created or nothing is: accounts made before a failure are removed again.
 */
export async function createClientWorkspace(_prev: ActionResult, fd: FormData): Promise<ActionResult<NewClientResult>> {
  const user = await requireSuperAdmin();
  const p = workspaceSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    Intl.DateTimeFormat("en-GB", { timeZone: d.timezone });
  } catch {
    return { ok: false, error: "Unknown time zone. Use a name such as Asia/Kolkata or Europe/London." };
  }
  const read = readPeople(fd);
  if ("error" in read) return { ok: false, error: read.error };
  const people = read.people;
  const mustChange = fd.get("mustChange") === "on";
  const slug = slugify(d.slug ?? d.workspaceName ?? d.clientName);

  if (people.length) {
    const taken = await asUser(user.id, async (tx) => {
      const [w] = await tx`select 1 from workspaces where slug = ${slug}`;
      const emails = await tx<{ email: string }[]>`select email from profiles where email = any(${people.map((x) => x.email)})`;
      return { slug: !!w, emails: emails.map((e) => e.email) };
    });
    if (taken.slug) return { ok: false, error: `The portal address “${slug}” is taken. Choose another.` };
    if (taken.emails.length) return { ok: false, error: `An account already exists for ${taken.emails.join(", ")}. Add existing people from the client's People & access tab instead.` };
  }

  // Sign-in accounts first, so a failure here leaves no half-made workspace behind.
  const sb = people.length ? supabaseAdmin() : null;
  const accountIds: string[] = [];
  const undo = async () => { for (const id of accountIds) await sb!.auth.admin.deleteUser(id).catch(() => null); };
  for (const person of people) {
    const { data, error } = await sb!.auth.admin.createUser({ email: person.email, password: person.password, email_confirm: true, user_metadata: { full_name: person.name } });
    if (error || !data.user) {
      await undo();
      const msg = error?.message ?? "unknown error";
      return { ok: false, error: /already/i.test(msg) ? `An account with ${person.email} already exists.` : /weak|password/i.test(msg) ? `The password for ${person.email} was refused: ${msg}` : `The account for ${person.email} could not be created: ${msg}` };
    }
    accountIds.push(data.user.id);
  }

  let wsId = "";
  try {
    await asUser(user.id, async (tx) => {
      const [o] = await tx<{ id: string }[]>`insert into client_organisations (name, website, country, created_by)
        values (${d.clientName}, ${d.website}, ${d.country}, ${user.id}) returning id`;
      const [w] = await tx<{ id: string }[]>`insert into workspaces (client_org_id, name, slug, timezone, created_by)
        values (${o!.id}, ${d.workspaceName ?? d.clientName}, ${slug}, ${d.timezone}, ${user.id}) returning id`;
      wsId = w!.id;
      await tx`select app.log_event(${wsId}::uuid, 'workspace.created', 'workspace', ${wsId}::uuid,
        ${`Workspace created for ${d.clientName}.`}, null, null, false)`;
      for (const [i, person] of people.entries()) {
        const id = accountIds[i]!;
        await tx`insert into profiles (id, email, full_name, title, global_role, must_change_password)
                 values (${id}, ${person.email}, ${person.name}, ${d.clientName}, 'client', ${mustChange})`;
        await tx`insert into workspace_members (workspace_id, user_id, role, can_publish, can_delete, created_by)
                 values (${wsId}, ${id}, ${person.role}, false, false, ${user.id})`;
        await tx`select app.log_event(${wsId}::uuid, 'user.created', 'profile', ${id}::uuid,
          ${`Client login created for ${person.name} (${person.role === "client_reviewer" ? "reviewer" : "viewer"}).`}, null, null, false)`;
      }
    });
  } catch (e) {
    await undo();
    const msg = dbErrorMessage(e);
    return { ok: false, error: msg === "That record already exists." ? `The portal address “${slug}” is taken. Choose another.` : msg };
  }
  revalidatePath("/admin", "layout");
  if (!people.length) redirect(`/admin/clients/${wsId}?created=1`);
  return {
    ok: true,
    data: { workspaceId: wsId, name: d.clientName, slug, loginPath: `/login?next=/c/${slug}`, mustChange, logins: people },
  };
}

const wsUpdateSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(2).max(200),
  timezone: z.string().trim().min(1).max(64),
  clientExportsEnabled: z.enum(["true", "false"]).transform((v) => v === "true"),
  status: z.enum(["active", "archived"]),
});

export async function updateWorkspace(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const user = await requireSuperAdmin();
  const p = wsUpdateSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    Intl.DateTimeFormat("en-GB", { timeZone: d.timezone });
  } catch {
    return { ok: false, error: "Unknown time zone." };
  }
  try {
    await asUser(user.id, async (tx) => {
      const [cur] = await tx<{ status: string; client_exports_enabled: boolean }[]>`select status, client_exports_enabled from workspaces where id = ${d.workspaceId}`;
      await tx`update workspaces set name = ${d.name}, timezone = ${d.timezone}, client_exports_enabled = ${d.clientExportsEnabled},
               status = ${d.status}, archived_at = case when ${d.status} = 'archived' then coalesce(archived_at, now()) else null end
               where id = ${d.workspaceId}`;
      await tx`select app.log_event(${d.workspaceId}::uuid, 'workspace.updated', 'workspace', ${d.workspaceId}::uuid,
        ${`Workspace settings updated${cur?.status !== d.status ? ` (status: ${d.status})` : ""}.`},
        ${tx.json(cur ?? {})}, ${tx.json({ status: d.status, client_exports_enabled: d.clientExportsEnabled })}, false)`;
    });
    revalidatePath("/admin", "layout");
    revalidatePath("/c", "layout");
    return { ok: true, message: "Workspace updated." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

const userSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  fullName: z.string().trim().min(2, "Enter the person's name.").max(200),
  title: optText(200),
  globalRole: z.enum(["super_admin", "operations", "client"]),
  workspaceId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  memberRole: z.enum(["operations", "client_reviewer", "client_viewer"]).optional().or(z.literal("").transform(() => undefined)),
  canPublish: z.literal("on").optional(),
  canDelete: z.literal("on").optional(),
});

export async function createUserAccount(_prev: ActionResult, fd: FormData): Promise<ActionResult<{ email: string; password: string }>> {
  const admin = await requireSuperAdmin();
  const p = userSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  if (d.globalRole === "client" && (!d.workspaceId || !d.memberRole?.startsWith("client")))
    return { ok: false, error: "Client users must be added to a workspace as a reviewer or viewer." };
  if (d.memberRole && ((d.globalRole === "client") !== d.memberRole.startsWith("client")))
    return { ok: false, error: "That workspace role does not match the account type." };
  const password = temporaryPassword();
  const sb = supabaseAdmin();
  const { data, error } = await sb.auth.admin.createUser({
    email: d.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: d.fullName },
  });
  if (error || !data.user) {
    return { ok: false, error: /already/i.test(error?.message ?? "") ? "An account with that email already exists." : `The account could not be created: ${error?.message ?? "unknown error"}` };
  }
  try {
    await asUser(admin.id, async (tx) => {
      await tx`insert into profiles (id, email, full_name, title, global_role, must_change_password)
               values (${data.user.id}, ${d.email}, ${d.fullName}, ${d.title}, ${d.globalRole}, true)`;
      if (d.workspaceId && d.memberRole) {
        await tx`insert into workspace_members (workspace_id, user_id, role, can_publish, can_delete, created_by)
                 values (${d.workspaceId}, ${data.user.id}, ${d.memberRole}, ${!!d.canPublish && d.memberRole === "operations"},
                         ${!!d.canDelete && d.memberRole === "operations"}, ${admin.id})`;
      }
      await tx`select app.log_event(${d.workspaceId ?? null}::uuid, 'user.created', 'profile', ${data.user.id}::uuid,
        ${`Account created for ${d.fullName} (${d.globalRole.replace("_", " ")}).`}, null, null, false)`;
    });
  } catch (e) {
    await sb.auth.admin.deleteUser(data.user.id).catch(() => null);
    return { ok: false, error: dbErrorMessage(e) };
  }
  revalidatePath("/admin", "layout");
  return {
    ok: true,
    message: `Account created for ${d.fullName}. Share the temporary password privately; they must choose a new one when they first sign in.`,
    data: { email: d.email, password },
  };
}

export async function resetUserPassword(_prev: ActionResult, fd: FormData): Promise<ActionResult<{ email: string; password: string }>> {
  const admin = await requireSuperAdmin();
  const id = String(fd.get("userId") ?? "");
  const password = temporaryPassword();
  try {
    const email = await asUser(admin.id, async (tx) => {
      const [u] = await tx<{ email: string; full_name: string }[]>`select email, full_name from profiles where id = ${id}`;
      if (!u) throw new Error("NOT_FOUND: user");
      const { error } = await supabaseAdmin().auth.admin.updateUserById(id, { password });
      if (error) throw new Error(`INVALID: ${error.message}`);
      await tx`update profiles set must_change_password = true where id = ${id}`;
      await tx`select app.log_event(null, 'user.password_reset', 'profile', ${id}::uuid, ${`Temporary password issued for ${u.full_name}.`}, null, null, false)`;
      return u.email;
    });
    return { ok: true, message: "Temporary password issued. Share it privately.", data: { email, password } };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function setUserActive(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const admin = await requireSuperAdmin();
  const id = String(fd.get("userId") ?? "");
  const active = fd.get("active") === "true";
  if (id === admin.id && !active) return { ok: false, error: "You cannot deactivate your own account." };
  try {
    await asUser(admin.id, async (tx) => {
      await tx`select set_config('app.admin_profile_change', 'on', true)`;
      const [u] = await tx<{ full_name: string }[]>`
        update profiles set is_active = ${active}, deactivated_at = case when ${active} then null else now() end
        where id = ${id} returning full_name`;
      if (!u) throw new Error("NOT_FOUND: user");
      // Block sign-in at the authentication provider as well (about 100 years when deactivated).
      const { error } = await supabaseAdmin().auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
      if (error) throw new Error(`INVALID: ${error.message}`);
      await tx`select app.log_event(null, ${active ? "user.reactivated" : "user.deactivated"}, 'profile', ${id}::uuid,
        ${`${u.full_name} was ${active ? "reactivated" : "deactivated"}.`}, null, null, false)`;
    });
    revalidatePath("/admin", "layout");
    return { ok: true, message: active ? "Account reactivated." : "Account deactivated. The person can no longer sign in; their records are kept." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

const memberSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid({ error: "Choose a person." }),
  role: z.enum(["operations", "client_reviewer", "client_viewer"]),
  canPublish: z.literal("on").optional(),
  canDelete: z.literal("on").optional(),
});

export async function saveMembership(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const admin = await requireSuperAdmin();
  const p = memberSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: firstZodError(p.error) };
  const d = p.data;
  try {
    await asUser(admin.id, async (tx) => {
      const [u] = await tx<{ global_role: string; full_name: string }[]>`select global_role, full_name from profiles where id = ${d.userId}`;
      if (!u) throw new Error("NOT_FOUND: user");
      if (u.global_role === "super_admin") throw new Error("INVALID: super admins already have access to every workspace");
      if ((u.global_role === "client") !== d.role.startsWith("client")) throw new Error("INVALID: that role does not match the person's account type");
      await tx`insert into workspace_members (workspace_id, user_id, role, can_publish, can_delete, created_by)
               values (${d.workspaceId}, ${d.userId}, ${d.role}, ${!!d.canPublish && d.role === "operations"}, ${!!d.canDelete && d.role === "operations"}, ${admin.id})
               on conflict (workspace_id, user_id) do update set role = excluded.role, can_publish = excluded.can_publish, can_delete = excluded.can_delete`;
      await tx`select app.log_event(${d.workspaceId}::uuid, 'member.saved', 'profile', ${d.userId}::uuid,
        ${`${u.full_name} assigned as ${d.role.replace(/_/g, " ")}.`}, null, ${tx.json({ role: d.role, can_publish: !!d.canPublish, can_delete: !!d.canDelete })}, false)`;
    });
    revalidatePath("/admin", "layout");
    return { ok: true, message: "Access saved." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}

export async function removeMembership(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const admin = await requireSuperAdmin();
  const ws = String(fd.get("workspaceId") ?? "");
  const userId = String(fd.get("userId") ?? "");
  try {
    await asUser(admin.id, async (tx) => {
      const [u] = await tx<{ full_name: string }[]>`select full_name from profiles where id = ${userId}`;
      await tx`delete from workspace_members where workspace_id = ${ws} and user_id = ${userId}`;
      await tx`select app.log_event(${ws}::uuid, 'member.removed', 'profile', ${userId}::uuid, ${`${u?.full_name ?? "A user"} removed from the workspace.`}, null, null, false)`;
    });
    revalidatePath("/admin", "layout");
    return { ok: true, message: "Access removed." };
  } catch (e) {
    return { ok: false, error: dbErrorMessage(e) };
  }
}
