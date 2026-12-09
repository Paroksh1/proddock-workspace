import "server-only";
import type { Tx } from "@/lib/db";
import { RESPONSE_CATEGORY } from "@/lib/labels";

/** Report sections drafted from recorded activity. The other sections are written by the team. */
export const FACT_SECTIONS = ["worked_on", "outreach", "responses", "decisions_needed"] as const;

const list = (names: string[], max = 12) =>
  names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Factual sentences built only from records in the period: names, counts and categories that exist
 * in the database. No interpretation is added; a section with nothing recorded stays empty.
 */
export async function buildReportFacts(tx: Tx, campaignId: string, from: Date, to: Date): Promise<Record<(typeof FACT_SECTIONS)[number], string | null>> {
  const f = from.toISOString();
  const t = to.toISOString();
  const researched = await tx<{ organisation_name: string }[]>`
    select organisation_name from prospects where campaign_id = ${campaignId} and archived_at is null
      and created_at >= ${f} and created_at < ${t} and research_status <> 'draft' order by created_at`;
  const batches = await tx<{ title: string; n: number }[]>`
    select b.title, (select count(*) from prospect_versions v where v.batch_id = b.id and v.kind = 'initial')::int as n
    from batches b where b.campaign_id = ${campaignId} and b.published_at >= ${f} and b.published_at < ${t} order by b.published_at`;
  const events = await tx<{ kind: string; organisation_name: string }[]>`
    select e.kind, p.organisation_name from outreach_events e join prospects p on p.id = e.prospect_id
    where e.campaign_id = ${campaignId} and e.kind in ('initial', 'follow_up', 'delivery_failed') and e.occurred_at >= ${f} and e.occurred_at < ${t}
    order by e.occurred_at`;
  const replies = await tx<{ organisation_name: string; category: string }[]>`
    select p.organisation_name, r.category from responses r join prospects p on p.id = r.prospect_id
    where p.campaign_id = ${campaignId} and r.received_at >= ${f} and r.received_at < ${t} order by r.received_at`;
  const meetings = await tx<{ organisation_name: string }[]>`
    select p.organisation_name from meetings m join prospects p on p.id = m.prospect_id
    where p.campaign_id = ${campaignId} and m.confirmed_at >= ${f} and m.confirmed_at < ${t}`;
  const decisions = await tx<{ decision: string; n: number }[]>`
    select d.decision, count(distinct d.prospect_id)::int as n from approval_decisions d join prospects p on p.id = d.prospect_id
    where p.campaign_id = ${campaignId} and d.decided_at >= ${f} and d.decided_at < ${t}
      and d.decision in ('approved', 'rejected', 'changes_requested', 'on_hold') group by d.decision`;
  const [pending] = await tx<{ pending: number; changes: number }[]>`
    select count(*) filter (where approval_status = 'pending_approval')::int as pending,
           count(*) filter (where approval_status = 'changes_requested')::int as changes
    from prospects where campaign_id = ${campaignId} and archived_at is null`;

  const worked: string[] = [];
  if (researched.length) worked.push(`Researched ${plural(researched.length, "prospect")}: ${list(researched.map((r) => r.organisation_name))}.`);
  for (const b of batches) worked.push(`Published ${b.title} with ${plural(b.n, "prospect")} for your review.`);

  const out: string[] = [];
  const initial = events.filter((e) => e.kind === "initial").map((e) => e.organisation_name);
  const follow = events.filter((e) => e.kind === "follow_up").map((e) => e.organisation_name);
  const failed = events.filter((e) => e.kind === "delivery_failed").map((e) => e.organisation_name);
  if (initial.length) out.push(`Initial emails sent to ${plural(initial.length, "prospect")}: ${list(initial)}.`);
  if (follow.length) out.push(`Follow-ups sent to ${plural(follow.length, "prospect")}: ${list(follow)}.`);
  if (failed.length) out.push(`Delivery failed for ${list(failed)}.`);

  const resp: string[] = [];
  if (replies.length) {
    const byCat = new Map<string, string[]>();
    for (const r of replies) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r.organisation_name]);
    for (const [cat, names] of byCat) resp.push(`${RESPONSE_CATEGORY[cat as keyof typeof RESPONSE_CATEGORY]?.label ?? cat}: ${list(names)}.`);
  }
  if (meetings.length) resp.push(`Meetings confirmed with ${list(meetings.map((m) => m.organisation_name))}.`);

  const dec: string[] = [];
  const got = Object.fromEntries(decisions.map((d) => [d.decision, d.n]));
  const parts = [got.approved && `${got.approved} approved`, got.rejected && `${got.rejected} rejected`, got.changes_requested && `${got.changes_requested} sent back with changes`, got.on_hold && `${got.on_hold} on hold`].filter(Boolean);
  // A record of what the client already decided, not a request: it belongs with the day's work.
  if (parts.length) worked.push(`Your decisions today: ${parts.join(", ")}.`);
  if (pending?.pending) dec.push(`${plural(pending.pending, "prospect is", "prospects are")} waiting for your approval.`);
  if (pending?.changes) dec.push(`${plural(pending.changes, "prospect")} with requested changes ${pending.changes === 1 ? "is" : "are"} being revised by ProdDock.`);

  const j = (a: string[]) => (a.length ? a.join("\n") : null);
  return { worked_on: j(worked), outreach: j(out), responses: j(resp), decisions_needed: j(dec) };
}
