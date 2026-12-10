/**
 * Reviewed, versioned change to a campaign's Qualification & Outreach Policy (and, optionally, its text settings).
 *
 *   npx tsx scripts/campaign-policy.ts --campaign <uuid> --as <staff email> --patch <file.json> --note "Why" [--expect-version N] [--apply]
 *
 * Without --apply it is a dry run: it prints the current and resulting policy and the changed fields,
 * and writes nothing. With --apply the change is made as the named staff member through row-level
 * security, recorded as a new campaign settings version (campaign_revisions) and an audit event, the
 * same way the campaign form records it. It targets whichever database DATABASE_URL points to.
 */
import { readFileSync } from "node:fs";
import { applyPolicyPatch } from "../src/lib/research/policy-patch";
import type { QualificationPolicy } from "../src/lib/research/policy";
import { sql, asUser } from "./script-db";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const campaignId = arg("campaign");
  const as = arg("as")?.trim().toLowerCase();
  const patchFile = arg("patch");
  const note = arg("note")?.trim();
  const expect = arg("expect-version");
  const apply = process.argv.includes("--apply");
  if (!campaignId || !as || !patchFile || !note) {
    console.error('Usage: npx tsx scripts/campaign-policy.ts --campaign <uuid> --as <staff email> --patch <file.json> --note "Why" [--expect-version N] [--apply]');
    process.exit(1);
  }
  // The patch file is either a policy patch, or { "policy": {...}, "settings": {...} } to change text settings too.
  const raw = JSON.parse(readFileSync(patchFile, "utf8")) as Record<string, unknown>;
  const wrapped = "policy" in raw || "settings" in raw;
  const patch = (wrapped ? raw.policy ?? {} : raw) as Partial<QualificationPolicy>;
  const settings = (wrapped ? raw.settings : undefined) as Record<string, string | null> | undefined;
  const [user] = await sql<{ id: string; global_role: string }[]>`select id, global_role from profiles where lower(email) = ${as}`;
  if (!user || !["super_admin", "operations"].includes(user.global_role)) throw new Error(`${as} is not a ProdDock staff account.`);
  const r = await asUser(user.id, (tx) => applyPolicyPatch(tx, {
    userId: user.id, campaignId, patch, settings, note, dryRun: !apply, expectedVersion: expect ? Number(expect) : undefined,
  }));
  console.log(JSON.stringify({ mode: apply ? "applied" : "dry run", campaign: r.campaignName, adopted_now: r.adopted, changed: r.changed,
    new_settings_version: r.version, before: r.before, after: r.after }, null, 2));
  await sql.end();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await sql.end();
  process.exit(1);
});
