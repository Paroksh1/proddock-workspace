import { REPORT_SECTIONS, REPORT_METRICS } from "@/lib/report-sections";
import { formatDateTime, formatLongDate, pct } from "@/lib/format";
import { Pill, cx } from "@/components/ui";
import { InfoTip } from "@/components/client/info-tip";

export interface RevisionData {
  title: string;
  revision: number;
  kind: string;
  period_start: string;
  period_end: string;
  cutoff_at: string;
  sections: Record<string, string | null>;
  metrics: Record<string, number | { num: number; den: number } | string>;
  revision_note: string | null;
  published_at: string;
  published_by_name?: string | null;
}

const RATES: { key: string; label: string; tip: string }[] = [
  { key: "approval_rate", label: "Approval rate", tip: "Approved ÷ prospects with a final approve or reject decision in the period." },
  { key: "response_rate", label: "Response rate", tip: "Prospects first contacted in the period who replied (excluding out-of-office) ÷ prospects first contacted in the period." },
  { key: "positive_rate", label: "Positive response rate", tip: "Prospects first contacted in the period with a positive reply ÷ prospects first contacted in the period." },
];

export function ReportView({ r, tz }: { r: RevisionData; tz: string }) {
  const endInclusive = new Date(new Date(r.period_end).getTime() - 1);
  return (
    <article className="space-y-5">
      <header>
        <p className="eyebrow">{r.kind === "weekly" ? "Weekly report" : "Daily report"}{r.revision > 1 ? ` · revision ${r.revision}` : ""}</p>
        <h2 className="mt-1 text-[19px] font-semibold">{r.title}</h2>
        <p className="mt-1 text-[12.5px] text-mute">
          Period {formatLongDate(r.period_start, tz)}{r.kind === "weekly" ? ` – ${formatLongDate(endInclusive, tz)}` : ""} · figures as of {formatDateTime(r.cutoff_at, tz)} · published {formatDateTime(r.published_at, tz)}{r.published_by_name ? ` by ${r.published_by_name}` : ""}
        </p>
        {r.revision_note && <p className="mt-2 rounded-[6px] bg-caution-soft px-3 py-2 text-[13px] text-caution">Revision note: {r.revision_note}</p>}
      </header>
      <section aria-label="Metrics">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-line bg-line sm:grid-cols-5">
          {REPORT_METRICS.map((m) => (
            <div key={m.key} className="bg-surface px-3 py-2.5">
              <p className="text-[12px] text-mute">{m.label}</p>
              <p className="tabular text-[20px] font-semibold">{typeof r.metrics[m.key] === "number" ? (r.metrics[m.key] as number) : 0}</p>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {RATES.map((rate) => {
            const v = r.metrics[rate.key] as { num: number; den: number } | undefined;
            const p = v ? pct(v.num, v.den) : null;
            return (
              <span key={rate.key} className="inline-flex items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 py-1 text-[12.5px]">
                {rate.label}: <strong className="tabular">{p ?? "—"}</strong>
                {v && v.den > 0 && <span className="tabular text-faint">({v.num}/{v.den})</span>}
                {(!v || v.den === 0) && <span className="text-faint">not enough data</span>}
                <InfoTip text={rate.tip} />
              </span>
            );
          })}
        </div>
        <p className="mt-1.5 text-[11.5px] text-faint">Figures are a snapshot captured at publication and do not change if records are corrected later. Open and click tracking is not used.</p>
      </section>
      {REPORT_SECTIONS.map((s) => {
        const text = r.sections?.[s.key];
        if (!text) return null;
        return (
          <section key={s.key} className={cx("border-t border-line pt-4", s.key === "decisions_needed" && "rounded-[8px] border border-[#efcdbf] bg-accent-soft/40 px-4 pb-4")}>
            <h3 className="mb-1.5 flex items-center gap-2 text-[14px] font-semibold">{s.label}{s.key === "decisions_needed" && <Pill tone="accent">Your input</Pill>}</h3>
            <p className="whitespace-pre-line text-[14px] leading-relaxed">{text}</p>
          </section>
        );
      })}
    </article>
  );
}
