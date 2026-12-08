import Link from "next/link";
import { asUser } from "@/lib/db";
import { Section, EmptyState, Notice } from "@/components/ui";
import { MetricTiles, RateChips, type Metrics } from "@/components/metrics";
import { RangeForm } from "@/components/client/range-form";
import { ColumnSeries, BarList, type Point } from "@/components/client/charts";
import { InfoTip } from "@/components/client/info-tip";
import { REJECTION_REASONS, labelOf } from "@/lib/labels";
import { resolveRange, formatDate, formatLongDate, addDays } from "@/lib/format";

export type AnalyticsSP = { campaign?: string; range?: string; from?: string; to?: string; category?: string; country?: string; min_score?: string; max_score?: string };

const ALL_METRICS = [
  { key: "researched", label: "Prospects researched", tip: "Prospects ProdDock created in the period and moved beyond draft." },
  { key: "published", label: "Prospects published", tip: "Prospects first published for client review in the period." },
  { key: "approved", label: "Approved", tip: "Unique prospects approved in the period." },
  { key: "rejected", label: "Rejected", tip: "Unique prospects rejected in the period." },
  { key: "on_hold", label: "On hold", tip: "Unique prospects put on hold in the period." },
  { key: "changes_requested", label: "Changes requested", tip: "Unique prospects sent back for changes in the period." },
  { key: "contacted", label: "Unique prospects contacted", tip: "Distinct prospects that received an initial email or follow-up in the period." },
  { key: "initial_sent", label: "Initial emails", tip: "Initial outreach emails recorded in the period. Counts emails." },
  { key: "follow_ups_sent", label: "Follow-up emails", tip: "Follow-up emails recorded in the period. Counts emails." },
  { key: "responded", label: "Unique prospects responding", tip: "Distinct prospects with a genuine reply in the period (out-of-office excluded)." },
  { key: "positive", label: "Positive responses", tip: "Distinct prospects whose reply showed interest or requested information." },
  { key: "qualified_opportunities", label: "Qualified opportunities", tip: "Distinct prospects with an opportunity qualified in the period." },
  { key: "meetings_booked", label: "Meetings booked", tip: "Meetings confirmed in the period." },
  { key: "meetings_completed", label: "Meetings completed", tip: "Meetings marked completed in the period." },
  { key: "delivery_failed", label: "Delivery failures", tip: "Emails recorded as undelivered. Never counted as contact or response." },
];

const GROUP_KEYS = {
  research: ["researched", "published"],
  approvals: ["approved", "rejected", "on_hold", "changes_requested"],
  outreach: ["contacted", "initial_sent", "follow_ups_sent", "responded", "positive", "delivery_failed", "qualified_opportunities", "meetings_booked", "meetings_completed"],
} as const;
const pick = (keys: readonly string[]) => ALL_METRICS.filter((m) => keys.includes(m.key));

interface Row { key: string; published: number; approved: number; rejected: number; contacted: number; replied: number; positive: number }

/**
 * Analytics for one workspace, computed from stored records only (no tracking data exists).
 * Used by both the client portal and the admin area; RLS limits what each user can read.
 */
export async function AnalyticsView({ userId, ws, campaigns, sp, path }: {
  userId: string;
  ws: { id: string; timezone: string };
  campaigns: { id: string; name: string; start_date: string | null }[];
  sp: AnalyticsSP;
  path: string;
}) {
  const campaign = campaigns.find((c) => c.id === sp.campaign) ?? campaigns[0] ?? null;
  const range = resolveRange(sp.range, ws.timezone, { campaignStart: campaign?.start_date, customFrom: sp.from, customTo: sp.to });
  const num = (v?: string) => (v && /^\d+(\.\d+)?$/.test(v) ? v : undefined);
  const filters = Object.fromEntries(
    Object.entries({ category: sp.category || undefined, country: sp.country || undefined, min_score: num(sp.min_score), max_score: num(sp.max_score) }).filter(([, v]) => v !== undefined),
  ) as Record<string, string>;
  const cid = campaign?.id ?? null;

  // Long periods are shown per week so each column stays readable.
  const dayCount = Math.round((new Date(range.toYmd).getTime() - new Date(range.fromYmd).getTime()) / 864e5) + 1;
  const chartFrom = dayCount > 400 ? addDays(range.toYmd, -399) : range.fromYmd;

  const data = await asUser(userId, async (tx) => {
    const [mr] = await tx<{ m: Metrics }[]>`
      select app.campaign_metrics(${ws.id}::uuid, ${cid}::uuid, ${range.from.toISOString()}::timestamptz, ${range.to.toISOString()}::timestamptz, ${tx.json(filters)}::jsonb) as m`;
    const daily = await tx<{ day: string; published: number; approved: number; initial_sent: number; follow_ups: number; responses: number; meetings: number }[]>`
      select day::text, published, approved, initial_sent, follow_ups, responses, meetings
      from app.metrics_daily(${ws.id}::uuid, ${cid}::uuid, ${chartFrom}::date, ${range.toYmd}::date, ${ws.timezone}, ${tx.json(filters)}::jsonb)`;
    // Breakdown of prospects first published in the period, with what has happened to them since.
    const breakdown = await tx<(Row & { category: string | null; country: string | null })[]>`
      with b as (
        select cp.id, coalesce(cp.category, 'Uncategorised') as category, coalesce(cp.country, 'Not recorded') as country, cp.approval_status
        from client_prospects cp
        where cp.workspace_id = ${ws.id} and (${cid}::uuid is null or cp.campaign_id = ${cid})
          and cp.first_published_at >= ${range.from.toISOString()}::timestamptz and cp.first_published_at < ${range.to.toISOString()}::timestamptz
          and (${filters.category ?? null}::text is null or cp.category = ${filters.category ?? null})
          and (${filters.country ?? null}::text is null or cp.country = ${filters.country ?? null})
          and (${filters.min_score ?? null}::numeric is null or cp.score_total >= ${filters.min_score ?? null}::numeric)
          and (${filters.max_score ?? null}::numeric is null or cp.score_total <= ${filters.max_score ?? null}::numeric))
      select b.category, b.country,
        1 as published,
        (b.approval_status in ('approved', 'not_required'))::int as approved,
        (b.approval_status = 'rejected')::int as rejected,
        exists (select 1 from client_outreach_events e where e.prospect_id = b.id and e.kind in ('initial', 'follow_up'))::int as contacted,
        exists (select 1 from responses r where r.prospect_id = b.id and r.category <> 'out_of_office')::int as replied,
        exists (select 1 from responses r where r.prospect_id = b.id and r.category in ('positive_interest', 'request_for_information'))::int as positive
      from b`;
    const reasons = await tx<{ reason_code: string; n: number }[]>`
      select d.reason_code, count(distinct d.prospect_id)::int as n
      from approval_decisions d join client_prospects cp on cp.id = d.prospect_id
      where d.workspace_id = ${ws.id} and d.decision = 'rejected' and d.reason_code is not null
        and d.decided_at >= ${range.from.toISOString()}::timestamptz and d.decided_at < ${range.to.toISOString()}::timestamptz
        and (${cid}::uuid is null or cp.campaign_id = ${cid})
        and (${filters.category ?? null}::text is null or cp.category = ${filters.category ?? null})
        and (${filters.country ?? null}::text is null or cp.country = ${filters.country ?? null})
      group by d.reason_code order by n desc`;
    const options = await tx<{ categories: string[] | null; countries: string[] | null }[]>`
      select array_agg(distinct category) filter (where category is not null) as categories, array_agg(distinct country) filter (where country is not null) as countries
      from client_prospects where workspace_id = ${ws.id}`;
    // Research quality: from the assurance stored on each published version (nothing estimated).
    const [quality] = await tx<{ published: number; recorded: number; threshold: number; deliverable: number; eligibility: number }[]>`
      select count(*)::int as published,
        count(*) filter (where cp.assurance is not null)::int as recorded,
        count(*) filter (where (cp.assurance->>'meets_threshold')::boolean)::int as threshold,
        count(*) filter (where (cp.assurance->>'deliverable_contact')::boolean)::int as deliverable,
        count(*) filter (where (cp.assurance->>'eligibility_documented')::boolean)::int as eligibility
      from client_prospects cp
      where cp.workspace_id = ${ws.id} and (${cid}::uuid is null or cp.campaign_id = ${cid})
        and cp.first_published_at >= ${range.from.toISOString()}::timestamptz and cp.first_published_at < ${range.to.toISOString()}::timestamptz
        and (${filters.category ?? null}::text is null or cp.category = ${filters.category ?? null})
        and (${filters.country ?? null}::text is null or cp.country = ${filters.country ?? null})`;
    return { m: mr!.m, daily, breakdown, reasons, opts: options[0]!, quality: quality! };
  });

  // Bucket the daily series (by week when the period is long).
  const weekly = data.daily.length > 62;
  const buckets = new Map<string, { label: string; v: number[] }>();
  for (const d of data.daily) {
    let key = d.day;
    if (weekly) {
      const dow = new Date(d.day + "T00:00:00Z").getUTCDay();
      key = addDays(d.day, -((dow + 6) % 7));
    }
    const b = buckets.get(key) ?? { label: weekly ? `w/c ${formatDate(key)}` : formatDate(key), v: [0, 0, 0, 0, 0] };
    b.v[0]! += Number(d.published);
    b.v[1]! += Number(d.approved);
    b.v[2]! += Number(d.initial_sent) + Number(d.follow_ups);
    b.v[3]! += Number(d.responses);
    b.v[4]! += Number(d.meetings);
    buckets.set(key, b);
  }
  const series = [...buckets.values()];
  const pts = (i: number): Point[] => series.map((b) => ({ label: b.label, value: b.v[i]! }));
  const group = (by: "category" | "country") => {
    const m = new Map<string, Row>();
    for (const r of data.breakdown) {
      const k = r[by] ?? "—";
      const x = m.get(k) ?? { key: k, published: 0, approved: 0, rejected: 0, contacted: 0, replied: 0, positive: 0 };
      x.published += r.published; x.approved += r.approved; x.rejected += r.rejected; x.contacted += r.contacted; x.replied += r.replied; x.positive += r.positive;
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.published - a.published);
  };
  const m = data.m;
  const hasFilters = Object.keys(filters).length > 0;
  const hasData = data.daily.some((d) => Number(d.published) + Number(d.approved) + Number(d.initial_sent) + Number(d.follow_ups) + Number(d.responses) + Number(d.meetings) > 0);

  return (
    <div className="space-y-5">
      <div className="panel px-4 py-3">
        <RangeForm range={range.key} from={range.fromYmd} to={range.toYmd} campaign={campaign?.id} campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))}>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">Category</span>
            <select name="category" defaultValue={sp.category ?? ""} className="field h-8 w-auto min-w-[120px] max-w-[180px] py-0 text-[13px]">
              <option value="">All</option>
              {(data.opts.categories ?? []).sort().map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">Country</span>
            <select name="country" defaultValue={sp.country ?? ""} className="field h-8 w-auto min-w-[120px] max-w-[180px] py-0 text-[13px]">
              <option value="">All</option>
              {(data.opts.countries ?? []).sort().map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">Score from</span>
            <input name="min_score" type="number" min={0} step="any" defaultValue={sp.min_score} className="field h-8 w-[84px] py-0 text-[13px]" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">to</span>
            <input name="max_score" type="number" min={0} step="any" defaultValue={sp.max_score} className="field h-8 w-[84px] py-0 text-[13px]" />
          </label>
        </RangeForm>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[12px] text-mute">
          <span>{range.label} · {formatLongDate(range.fromYmd)} – {formatLongDate(range.toYmd)} ({ws.timezone.replace(/_/g, " ")})</span>
          {hasFilters && <Link href={`${path}?campaign=${campaign?.id ?? ""}&range=${range.key}`} className="link">Clear filters</Link>}
        </p>
      </div>

      {!campaign ? (
        <Section><EmptyState title="No campaign yet." /></Section>
      ) : (
        <>
          <h2 className="eyebrow">Research quality</h2>
          <MetricTiles m={m} keys={pick(GROUP_KEYS.research)} cols={5} />
          {data.quality.published > 0 && (
            <p className="-mt-2 text-[12.5px] text-mute">
              Of {data.quality.published} prospects first published in the period: {data.quality.threshold} met the qualification threshold,
              {" "}{data.quality.deliverable} had a primary contact with external verification recorded as valid, and {data.quality.eligibility} had a documented outreach eligibility assessment
              {data.quality.recorded < data.quality.published ? ` (${data.quality.published - data.quality.recorded} published before these records were kept: not documented)` : ""}.
            </p>
          )}
          <h2 className="eyebrow">Client approvals</h2>
          <MetricTiles m={m} keys={pick(GROUP_KEYS.approvals)} cols={4} />
          <h2 className="eyebrow">Outreach</h2>
          <MetricTiles m={m} keys={pick(GROUP_KEYS.outreach)} cols={5} />
          <RateChips m={m} />

          <Section title="Activity over time" description={`${weekly ? "Per week" : "Per day"}. Emails combine initial emails and follow-ups. Out-of-office replies are excluded.${chartFrom !== range.fromYmd ? ` Showing the last 400 days.` : ""}`}>
            {!hasData ? (
              <EmptyState compact title="No recorded activity in this period." />
            ) : (
              <>
                <div className="grid gap-x-6 gap-y-6 sm:grid-cols-2 xl:grid-cols-5">
                  <ColumnSeries title="Prospects published" points={pts(0)} unit="published" />
                  <ColumnSeries title="Prospects approved" points={pts(1)} unit="approved" />
                  <ColumnSeries title="Emails sent" points={pts(2)} unit="emails" />
                  <ColumnSeries title="Responses" points={pts(3)} unit="responses" />
                  <ColumnSeries title="Meetings booked" points={pts(4)} unit="meetings" />
                </div>
                <details className="mt-4">
                  <summary className="cursor-pointer text-[12.5px] text-mute hover:text-ink">Show as a table</summary>
                  <div className="mt-2 max-h-[320px] overflow-auto">
                    <table className="data-table">
                      <thead><tr><th>{weekly ? "Week" : "Day"}</th><th className="text-right">Published</th><th className="text-right">Approved</th><th className="text-right">Emails</th><th className="text-right">Responses</th><th className="text-right">Meetings</th></tr></thead>
                      <tbody>
                        {series.filter((b) => b.v.some((x) => x > 0)).map((b) => (
                          <tr key={b.label}><td>{b.label}</td>{b.v.map((x, i) => <td key={i} className="tabular text-right">{x}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            )}
          </Section>

          <div className="grid gap-5 xl:grid-cols-2">
            <Section title="Prospect progress" description="Prospects counted in the period. Each bar is a separate count, not a cohort funnel; see the rates above for like-for-like ratios.">
              <BarList
                unit="prospects"
                rows={[
                  { label: "Published", value: Number(m.published ?? 0) },
                  { label: "Approved", value: Number(m.approved ?? 0) },
                  { label: "Contacted", value: Number(m.contacted ?? 0) },
                  { label: "Responded", value: Number(m.responded ?? 0) },
                  { label: "Positive", value: Number(m.positive ?? 0) },
                  { label: "Qualified opportunity", value: Number(m.qualified_opportunities ?? 0) },
                ]}
              />
            </Section>
            <Section title="Rejection reasons" description="Prospects rejected in the period, by the reason given.">
              {data.reasons.length === 0 ? (
                <EmptyState compact title="No rejections in this period." />
              ) : (
                <BarList unit="prospects" rows={data.reasons.map((r) => ({ label: labelOf(REJECTION_REASONS, r.reason_code), value: r.n }))} />
              )}
            </Section>
          </div>

          {(["category", "country"] as const).map((by) => {
            const rows = group(by);
            return (
              <Section key={by} title={by === "category" ? "By organisation category" : "By country"} bodyClassName="p-0"
                description="Prospects first published in the period, and what has happened to them since.">
                {rows.length === 0 ? (
                  <div className="px-4"><EmptyState compact title="No prospects were published in this period." /></div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{by === "category" ? "Category" : "Country"}</th>
                          <th className="text-right">Published</th><th className="text-right">Approved</th><th className="text-right">Rejected</th>
                          <th className="text-right">Contacted</th><th className="text-right">Replied</th><th className="text-right">Positive</th>
                          <th className="text-right"><span className="inline-flex items-center gap-1">Response rate <InfoTip text="Replied ÷ contacted, for prospects in this row." /></span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.key}>
                            <td>{r.key}</td>
                            {[r.published, r.approved, r.rejected, r.contacted, r.replied, r.positive].map((x, i) => <td key={i} className="tabular text-right">{x}</td>)}
                            <td className="tabular text-right text-mute">{r.contacted ? `${Math.round((r.replied / r.contacted) * 100)}%` : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            );
          })}
          <Notice tone="muted">All figures are counted from records ProdDock entered. Email opens, clicks and deliverability are not measured because no email tracking is used.</Notice>
        </>
      )}
    </div>
  );
}
