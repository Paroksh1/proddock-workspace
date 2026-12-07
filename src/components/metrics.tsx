import { Stat, StatGrid } from "@/components/ui";
import { InfoTip } from "@/components/client/info-tip";
import { pct } from "@/lib/format";

export type Metrics = Record<string, number | { num: number; den: number } | string>;

export const CLIENT_METRICS: { key: string; label: string; tip: string }[] = [
  { key: "published", label: "Prospects published", tip: "Prospects whose research was first published for your review in this period." },
  { key: "approved", label: "Prospects approved", tip: "Unique prospects you approved in this period." },
  { key: "contacted", label: "Prospects contacted", tip: "Unique prospects with an initial email or follow-up recorded by ProdDock in this period." },
  { key: "initial_sent", label: "Initial emails sent", tip: "Initial outreach emails ProdDock recorded as sent in this period. Counts emails, not prospects." },
  { key: "follow_ups_sent", label: "Follow-ups sent", tip: "Follow-up emails recorded in this period. Counts emails, not prospects." },
  { key: "responses_total", label: "Responses received", tip: "Replies recorded in this period, excluding automatic out-of-office replies. Counts replies, not prospects." },
  { key: "positive", label: "Positive responses", tip: "Unique prospects whose reply in this period showed interest or asked for more information." },
  { key: "meetings_booked", label: "Meetings booked", tip: "Meetings confirmed in this period." },
];

export const RATES: { key: string; label: string; tip: string }[] = [
  { key: "approval_rate", label: "Approval rate", tip: "Prospects approved ÷ prospects that received a final approve or reject decision in the period." },
  { key: "response_rate", label: "Response rate", tip: "Prospects first contacted in the period that sent a genuine reply (out-of-office excluded) ÷ prospects first contacted in the period." },
  { key: "positive_rate", label: "Positive response rate", tip: "Prospects first contacted in the period with a positive reply ÷ prospects first contacted in the period." },
  { key: "meeting_rate", label: "Meeting conversion", tip: "Prospects first contacted in the period with a booked meeting ÷ prospects first contacted in the period." },
];

const n = (v: unknown) => (typeof v === "number" ? v : 0);

export function MetricTiles({ m, keys = CLIENT_METRICS, cols = 4 }: { m: Metrics; keys?: typeof CLIENT_METRICS; cols?: 4 | 5 }) {
  return (
    <StatGrid cols={cols}>
      {keys.map((k) => (
        <Stat key={k.key} label={k.label} value={n(m[k.key])} definition={k.tip} />
      ))}
    </StatGrid>
  );
}

export function RateChips({ m }: { m: Metrics }) {
  return (
    <div className="flex flex-wrap gap-2">
      {RATES.map((rate) => {
        const v = m[rate.key] as { num: number; den: number } | undefined;
        const p = v ? pct(v.num, v.den) : null;
        return (
          <span key={rate.key} className="inline-flex items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 py-1 text-[12.5px]">
            {rate.label}: <strong className="tabular">{p ?? "—"}</strong>
            {v && v.den > 0 ? <span className="tabular text-faint">({v.num} of {v.den})</span> : <span className="text-faint">not enough data yet</span>}
            <InfoTip text={rate.tip} />
          </span>
        );
      })}
    </div>
  );
}
