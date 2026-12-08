/**
 * Batch assurance summary (spec §19). Computed only from stored records: the assurance captured
 * on each published version (prospect_versions.assurance), or for drafts the live equivalent
 * from app.version_assurance. Nothing here is inferred or estimated.
 */
export interface Assurance {
  policy_applied: boolean | null;
  accepted: boolean | null;
  meets_threshold: boolean | null;
  deliverable_contact: boolean | null;
  eligibility_documented: boolean | null;
  screened: boolean | null;
  verified_at: string | null;
  provider: string | null;
  assessed_on: string | null;
  checked_at: string | null;
}

export interface AssuranceSummary {
  total: number;
  /** Prospects whose version carries an assurance record (older snapshots do not). */
  recorded: number;
  policyApplied: number;
  meetsThreshold: number;
  deliverable: number;
  eligibility: number;
  screened: number;
  verifiedFrom: string | null;
  verifiedTo: string | null;
  providers: string[];
}

export function summariseAssurance(list: (Assurance | null | undefined)[]): AssuranceSummary {
  const rec = list.filter((a): a is Assurance => !!a && typeof a === "object");
  const dates = rec.map((a) => a.verified_at).filter((d): d is string => !!d).sort();
  return {
    total: list.length,
    recorded: rec.length,
    policyApplied: rec.filter((a) => a.policy_applied).length,
    meetsThreshold: rec.filter((a) => a.meets_threshold).length,
    deliverable: rec.filter((a) => a.deliverable_contact).length,
    eligibility: rec.filter((a) => a.eligibility_documented).length,
    screened: rec.filter((a) => a.screened).length,
    verifiedFrom: dates[0] ?? null,
    verifiedTo: dates[dates.length - 1] ?? null,
    providers: [...new Set(rec.map((a) => a.provider).filter((p): p is string => !!p))].sort(),
  };
}

/** Plain-language lines for the summary. Uses the agreed wording; never claims legal compliance. */
export function assuranceLines(s: AssuranceSummary): string[] {
  if (s.total === 0) return [];
  if (s.recorded === 0) return ["External verification not documented for this batch (published before verification records were kept)."];
  const of = (n: number) => (n === s.total ? `All ${s.total}` : `${n} of ${s.total}`);
  const lines = [
    `${of(s.meetsThreshold)} prospects meet the campaign's qualification threshold.`,
    `${of(s.deliverable)} have a primary contact with external verification recorded as valid${s.verifiedFrom ? ` (checked ${s.verifiedFrom.slice(0, 10)}${s.verifiedTo && s.verifiedTo.slice(0, 10) !== s.verifiedFrom.slice(0, 10) ? ` to ${s.verifiedTo.slice(0, 10)}` : ""})` : ""}.`,
    `${of(s.eligibility)} have a documented outreach eligibility assessment for that address.`,
    `${of(s.screened)} were screened against the exclusion and suppression lists before publication.`,
  ];
  if (s.recorded < s.total) lines.push(`${s.total - s.recorded} older record${s.total - s.recorded === 1 ? "" : "s"}: external verification not documented.`);
  return lines;
}
