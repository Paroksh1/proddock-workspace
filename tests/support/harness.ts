/**
 * Test harness: runs the application's real server actions against the local database with
 * row-level security, as a chosen user. Only session lookup and cache revalidation are replaced.
 */
import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { CurrentUser } from "@/lib/auth";

export const sql = postgres(process.env.DATABASE_URL!, {
  max: 3,
  prepare: false,
  onnotice: () => {},
  types: {
    numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
    bigint: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
    date: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },
  },
});

/** The user the mocked `@/lib/auth` returns. Set with `actAs`. */
export const session: { user: CurrentUser | null } = { user: null };

export interface TestUser { id: string; email: string; password: string; role: "super_admin" | "operations" | "client"; fullName: string }

const admin = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

export const RUN = randomBytes(3).toString("hex");
const created: { users: string[]; orgs: string[] } = { users: [], orgs: [] };

/** Create a throwaway auth user + profile. The password is random and never printed. */
export async function createTestUser(role: TestUser["role"], fullName: string): Promise<TestUser> {
  const email = `${fullName.toLowerCase().replace(/[^a-z]+/g, ".")}.${RUN}@scenario.test`;
  const password = `${randomBytes(12).toString("base64url")}Aa7!`;
  const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  await sql`insert into profiles (id, email, full_name, global_role, must_change_password)
            values (${data.user.id}, ${email}, ${fullName}, ${role}, false) on conflict (id) do nothing`;
  created.users.push(data.user.id);
  return { id: data.user.id, email, password, role, fullName };
}

export function actAs(u: TestUser) {
  session.user = {
    id: u.id, email: u.email, fullName: u.fullName, title: null, role: u.role,
    isStaff: u.role !== "client", isSuperAdmin: u.role === "super_admin", mustChangePassword: false,
  };
}

export function trackOrg(id: string) {
  created.orgs.push(id);
}

export function trackUser(id: string) {
  created.users.push(id);
}

/** Run a server action. Next.js redirects throw; return the destination instead. */
export async function run<T>(fn: () => Promise<T>): Promise<T | { redirect: string }> {
  try {
    return await fn();
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest?.startsWith("NEXT_REDIRECT")) return { redirect: digest.split(";")[2]! };
    throw e;
  }
}

export function form(values: Record<string, string | string[] | undefined | null>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
    else fd.set(k, v);
  }
  return fd;
}

/** Query as a user with RLS, exactly like the app's asUser. */
export async function asUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx);
  })) as T;
}

/** Sign in through Supabase Auth and return the cookie header the web app expects, plus the access token. */
export async function signIn(u: TestUser): Promise<{ cookie: string; accessToken: string }> {
  const jar = new Map<string, string>();
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach((c) => (c.value ? jar.set(c.name, c.value) : jar.delete(c.name))) },
  });
  const { data, error } = await client.auth.signInWithPassword({ email: u.email, password: u.password });
  if (error || !data.session) throw new Error(`sign-in failed for test user: ${error?.message}`);
  return { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), accessToken: data.session.access_token };
}

export const APP_URL = process.env.TEST_APP_URL ?? "http://localhost:3150";

/** Is the dev server up? HTTP-level checks are skipped (and reported) when it is not. */
export async function appIsUp(): Promise<boolean> {
  try {
    const r = await fetch(`${APP_URL}/login`, { redirect: "manual" });
    return r.status < 500;
  } catch {
    return false;
  }
}

export async function cleanup() {
  for (const id of created.orgs) {
    await sql`delete from workspaces where client_org_id = ${id}`.catch(() => null);
    await sql`delete from client_organisations where id = ${id}`.catch(() => null);
  }
  for (const id of created.users) {
    await sql`delete from profiles where id = ${id}`.catch(() => null);
    await admin().auth.admin.deleteUser(id).catch(() => null);
  }
}

export const uuid = randomUUID;
