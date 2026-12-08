import "server-only";
import postgres from "postgres";

/**
 * Database access.
 *
 * The pool connects with DATABASE_URL (server-only). Application code never queries the pool
 * directly: it uses `asUser`, which opens a transaction, switches to the `authenticated` role and
 * sets the verified user id as the JWT subject. Row-level security therefore applies to every
 * application query, the same way it does for direct REST calls made with the user's token.
 */

type Db = ReturnType<typeof createPool>;
export type Tx = postgres.TransactionSql<Record<string, unknown>>;

function createPool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  return postgres(url, {
    max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
    idle_timeout: 30,
    connect_timeout: 15,
    prepare: false,
    onnotice: () => {},
    types: {
      numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
      bigint: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
      // Calendar dates stay as YYYY-MM-DD strings so they never shift across time zones.
      date: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },
    },
  });
}

const globalForDb = globalThis as unknown as { __pdDb?: Db };
export function pool(): Db {
  if (!globalForDb.__pdDb) globalForDb.__pdDb = createPool();
  return globalForDb.__pdDb;
}

/** Run `fn` inside a transaction as the given user, with row-level security enforced. */
export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: "authenticated" });
  return (await pool().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx as unknown as Tx);
  })) as T;
}

/**
 * Privileged access that bypasses row-level security. Only for bootstrap scripts, seed data and
 * reading the caller's own profile during sign-in. Never call this with user-supplied filters.
 */
export async function asSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return (await pool().begin(async (tx) => fn(tx as unknown as Tx))) as T;
}

/** Turn database exceptions raised by workflow functions into user-facing messages. */
export function dbErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/^(PERMISSION|INVALID|NOT_FOUND|OUTREACH_BLOCKED|INTEGRITY|IMMUTABLE|CONFLICT|QUALIFICATION|PROTECTED): ?(.*)$/s);
  if (m) {
    if (m[1] === "OUTREACH_BLOCKED") return `Outreach is blocked: ${m[2]}`;
    if (m[1] === "NOT_FOUND") return `Not found: ${m[2]}`;
    return m[2];
  }
  if (/row-level security/i.test(msg) || /permission denied/i.test(msg)) {
    return "You do not have permission to do that.";
  }
  if (/duplicate key/i.test(msg)) return "That record already exists.";
  if (/violates check constraint/i.test(msg)) return "Some values are not allowed. Check the form and try again.";
  console.error("[db]", msg);
  return "Something went wrong while saving. Nothing was changed.";
}
