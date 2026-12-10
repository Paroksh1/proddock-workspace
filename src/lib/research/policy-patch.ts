/**
 * Versioned, audited change to one campaign's Qualification & Outreach Policy.
 *
 * Used by scripts/campaign-policy.ts (reviewed configuration changes) and the tests. The change is
 * merged over the current policy (or the ProdDock standard policy when the campaign has not adopted
 * one), bumps settings_version, writes a campaign_revisions row with the full snapshot and a
 * client-visible audit event, exactly as the campaign form does. Nothing else in the campaign changes:
 * scorecards, earlier scores, published versions and client decisions are untouched.
 */
import type postgres from "postgres";
import { effectivePolicy, normalisePolicy, policyChanges, POLICY_DEFAULTS, type QualificationPolicy } from "./policy";
import { SETTING_FIELDS } from "../campaign-fields";

type Tx = postgres.TransactionSql<Record<string, unknown>> | postgres.Sql<Record<string, unknown>>;

export interface PolicyPatchResult {
  campaignId: string;
  campaignName: string;
  adopted: boolean;
  before: QualificationPolicy | null;
  after: QualificationPolicy;
  changed: string[];
  version: number | null;
}

export async function applyPolicyPatch(
  tx: Tx,
  input: {
    userId: string; campaignId: string; patch: Partial<QualificationPolicy>; note: string; dryRun?: boolean; expectedVersion?: number;
    /** Optional campaign settings (text fields from SETTING_FIELDS only). null clears a field. */
    settings?: Record<string, string | null>;
  },
): Promise<PolicyPatchResult> {
  const [cur] = await tx<{ id: string; name: string; workspace_id: string; settings: Record<string, unknown>; settings_version: number }[]>`
    select id, name, workspace_id, settings, settings_version from campaigns where id = ${input.campaignId} for update`;
  if (!cur) throw new Error("NOT_FOUND: campaign");
  if (input.expectedVersion !== undefined && cur.settings_version !== input.expectedVersion) {
    throw new Error(`CONFLICT: campaign is at settings version ${cur.settings_version}, expected ${input.expectedVersion}`);
  }
  const before = effectivePolicy(cur.settings);
  const base = before ?? { ...POLICY_DEFAULTS, adopted_on: new Date().toISOString().slice(0, 10) };
  const after = normalisePolicy({ ...base, ...input.patch } as unknown as Record<string, unknown>);
  const changed = Object.keys(input.patch).length || !before ? policyChanges(before, after) : [];
  const extra: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(input.settings ?? {})) {
    const f = SETTING_FIELDS.find((x) => x.key === k);
    if (!f || (f.kind !== "text" && f.kind !== "textarea")) throw new Error(`INVALID: ${k} is not a text campaign setting`);
    const val = typeof v === "string" && v.trim() ? v.trim() : null;
    if ((cur.settings[k] ?? null) !== val) { extra[k] = val; changed.push(`Setting: ${f.label}`); }
  }
  const result: PolicyPatchResult = { campaignId: cur.id, campaignName: cur.name, adopted: !before, before, after, changed, version: null };
  if (changed.length === 0 || input.dryRun) return result;
  const settings = { ...cur.settings, ...extra, qualification_policy: Object.keys(input.patch).length || !before ? after : cur.settings.qualification_policy };
  const [row] = await tx<Record<string, unknown>[]>`
    update campaigns set settings = ${tx.json(settings as never)}, settings_version = settings_version + 1, lock_version = lock_version + 1
    where id = ${cur.id} returning *`;
  await tx`insert into campaign_revisions (campaign_id, workspace_id, version, snapshot, changed_fields, summary, changed_by)
           values (${cur.id}, ${cur.workspace_id}, ${row!.settings_version as number}, ${tx.json(row as never)}, ${changed}::text[], ${input.note}, ${input.userId})`;
  await tx`select app.log_event(${cur.workspace_id}::uuid, 'campaign.settings_changed', 'campaign', ${cur.id}::uuid,
    ${`Campaign settings updated: ${input.note}`}, ${tx.json({ qualification_policy: before } as never)},
    ${tx.json({ changed_fields: changed, version: row!.settings_version } as never)}, true)`;
  return { ...result, version: row!.settings_version as number };
}
