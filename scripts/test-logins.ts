/**
 * Local test logins without any sample data.
 *
 *   npm run test-logins
 *
 * Creates (if missing) a Super Admin and a Client Reviewer called Jordan, both using the local test
 * password in scripts/seed-accounts.ts, and gives Jordan an empty "Example Tours" workspace so the
 * client portal has somewhere to open. No campaigns, prospects or other records are created: the
 * workspace stays empty until real data is entered from the admin side.
 *
 * Local databases only. Never use these accounts or this password on a real deployment.
 */
import { sql, ensureUser, isLocalDatabase } from "./script-db";
import { SEED_PASSWORD } from "./seed-accounts";

async function main() {
  if (!isLocalDatabase()) {
    console.error("Refusing to create test logins on a non-local database.");
    process.exit(1);
  }
  const admin = await ensureUser({
    email: "admin@proddock.test", password: SEED_PASSWORD, fullName: "ProdDock Admin",
    title: "Super admin (test login)", role: "super_admin", mustChangePassword: false,
  });
  const client = await ensureUser({
    email: "client@example-tours.test", password: SEED_PASSWORD, fullName: "Jordan",
    title: "Example Tours (test login)", role: "client", mustChangePassword: false,
  });

  let [ws] = await sql<{ id: string }[]>`select id from workspaces where slug = 'example-tours'`;
  if (!ws) {
    const [org] = await sql<{ id: string }[]>`insert into client_organisations (name, created_by) values ('Example Tours', ${admin}) returning id`;
    [ws] = await sql<{ id: string }[]>`insert into workspaces (client_org_id, name, slug, timezone, client_exports_enabled, is_sample, created_by)
      values (${org!.id}, 'Example Tours', 'example-tours', 'America/New_York', true, false, ${admin}) returning id`;
  }
  await sql`insert into workspace_members (workspace_id, user_id, role, created_by)
            values (${ws!.id}, ${client}, 'client_reviewer', ${admin}) on conflict (workspace_id, user_id) do nothing`;

  console.log("Test logins ready (password: SEED_PASSWORD in scripts/seed-accounts.ts):");
  console.log("  admin@proddock.test    Super Admin  → /admin");
  console.log("  client@example-tours.test  Client   → /c/example-tours (empty workspace)");
  await sql.end();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await sql.end();
  process.exit(1);
});
