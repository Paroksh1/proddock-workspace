/**
 * Bootstrap the first Super Admin account.
 *
 *   npm run admin:create -- --email you@proddock.cloud --name "Your Name"
 *
 * A random temporary password is printed once in this terminal. The person must choose a new
 * password at first sign-in. Run this against any environment whose variables are in .env.local
 * (or exported in the shell).
 */
import { randomBytes } from "node:crypto";
import { sql, ensureUser } from "./script-db";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  const name = arg("name")?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
    console.error('Usage: npm run admin:create -- --email you@company.com --name "Full Name"');
    process.exit(1);
  }
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const temp = Array.from(randomBytes(16), (b) => alphabet[b % alphabet.length]).join("") + "Aa7";
  const existing = await sql<{ id: string }[]>`select id from profiles where email = ${email}`;
  if (existing[0]) {
    console.error(`A profile for ${email} already exists. Use the Settings → People page to manage it.`);
    process.exit(1);
  }
  const id = await ensureUser({ email, password: temp, fullName: name, role: "super_admin", mustChangePassword: true });
  console.log(`\nSuper admin created: ${name} <${email}> (${id})`);
  console.log(`Temporary password (shown once): ${temp}`);
  console.log("They will be asked to choose a new password at first sign-in.\n");
  await sql.end();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await sql.end();
  process.exit(1);
});
