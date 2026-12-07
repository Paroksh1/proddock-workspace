/** Database helpers for CLI scripts (seed, admin bootstrap). Mirrors src/lib/db.ts without server-only. */
import { config } from "dotenv";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";

config({ path: ".env.local" });
config();

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  return v;
}

export const sql = postgres(requireEnv("DATABASE_URL"), {
  max: 4,
  prepare: false,
  onnotice: () => {},
  types: {
    numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
    bigint: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
    date: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },
  },
});

export type Tx = postgres.TransactionSql<Record<string, unknown>>;

export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx as unknown as Tx);
  })) as T;
}

export function adminClient() {
  return createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** Create (or find) an auth user and its profile. */
export async function ensureUser(opts: {
  email: string;
  password: string;
  fullName: string;
  title?: string | null;
  role: "super_admin" | "operations" | "client";
  mustChangePassword: boolean;
}): Promise<string> {
  const sb = adminClient();
  const existing = await sql<{ id: string }[]>`select id from auth.users where email = ${opts.email}`;
  let id = existing[0]?.id;
  if (!id) {
    const { data, error } = await sb.auth.admin.createUser({
      email: opts.email,
      password: opts.password,
      email_confirm: true,
      user_metadata: { full_name: opts.fullName },
    });
    if (error || !data.user) throw new Error(`Could not create ${opts.email}: ${error?.message}`);
    id = data.user.id;
  }
  await sql`insert into profiles (id, email, full_name, title, global_role, must_change_password)
            values (${id}, ${opts.email}, ${opts.fullName}, ${opts.title ?? null}, ${opts.role}, ${opts.mustChangePassword})
            on conflict (id) do nothing`;
  return id;
}

export function isLocalDatabase(): boolean {
  const url = new URL(requireEnv("DATABASE_URL"));
  return ["127.0.0.1", "localhost", "::1", "db"].includes(url.hostname);
}
