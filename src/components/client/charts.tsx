"use client";
import { useId, useRef, useState } from "react";

/** Single data hue (one series per chart, so no categorical palette is needed). */
const MARK = "#2370cd";

export interface Point { label: string; value: number }

/**
 * One measure over time as thin columns from a shared baseline. Hover or arrow keys
 * reveal the exact value; the page also renders a table with every value.
 */
export function ColumnSeries({ title, points, unit }: { title: string; points: Point[]; unit: string }) {
  const [active, setActive] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const id = useId();
  const W = 320;
  const H = 112;
  const top = 14;
  const base = H - 16;
  const max = Math.max(1, ...points.map((p) => p.value));
  const band = W / Math.max(1, points.length);
  const bw = Math.max(2, Math.min(24, band - 2));
  const total = points.reduce((a, p) => a + p.value, 0);
  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || points.length === 0) return;
    const i = Math.floor(((clientX - r.left) / r.width) * points.length);
    setActive(Math.max(0, Math.min(points.length - 1, i)));
  };
  const a = active !== null ? points[active] : null;
  return (
    <figure className="min-w-0">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-[12.5px] text-mute">{title}</span>
        <span className="tabular text-[15px] font-semibold text-ink">{total}</span>
      </figcaption>
      <div className="relative mt-1">
        <svg
          ref={ref}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-[112px] w-full touch-none overflow-visible outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          preserveAspectRatio="none"
          role="img"
          aria-label={`${title}: ${total} ${unit} in total across ${points.length} periods. Use the arrow keys to read each period.`}
          aria-describedby={a ? id : undefined}
          tabIndex={0}
          onPointerMove={(e) => pick(e.clientX)}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((v) => v ?? points.length - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setActive((v) => Math.max(0, (v ?? points.length) - 1));
            if (e.key === "ArrowRight") setActive((v) => Math.min(points.length - 1, (v ?? -1) + 1));
          }}
        >
          <line x1={0} x2={W} y1={top} y2={top} stroke="var(--line)" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          {points.map((p, i) => {
            const h = p.value === 0 ? 0 : Math.max(2, ((base - top) * p.value) / max);
            const x = i * band + (band - bw) / 2;
            const y = base - h;
            const r = Math.min(4, bw / 2, h);
            return (
              <g key={i} opacity={active === null || active === i ? 1 : 0.45}>
                {h > 0 && <path d={`M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${base} Z`} fill={MARK} />}
              </g>
            );
          })}
          <line x1={0} x2={W} y1={base} y2={base} stroke="var(--line-2, #d4cfc3)" vectorEffect="non-scaling-stroke" />
          {active !== null && <line x1={active * band + band / 2} x2={active * band + band / 2} y1={top - 6} y2={base} stroke="var(--ink-2, #4a4740)" strokeOpacity={0.35} vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="pointer-events-none absolute left-0 top-[6px] -translate-y-1/2 bg-surface pr-1 text-[10.5px] tabular text-faint">{max}</span>
        <div className="mt-0.5 flex justify-between text-[10.5px] text-faint">
          <span>{points[0]?.label}</span>
          <span>{points[points.length - 1]?.label}</span>
        </div>
        {a && (
          <div
            id={id}
            role="status"
            className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-[6px] border border-line bg-surface px-2 py-1 text-[12px] shadow-md"
            style={{ left: `${((active! + 0.5) / points.length) * 100}%` }}
          >
            <strong className="tabular">{a.value}</strong> <span className="text-mute">{unit} · {a.label}</span>
          </div>
        )}
      </div>
    </figure>
  );
}

/** Horizontal bars with the value printed at each bar's tip. */
export function BarList({ rows, unit }: { rows: { label: string; value: number; note?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(110px,180px)_1fr] items-center gap-3 text-[13px]" title={`${r.label}: ${r.value} ${unit}`}>
          <span className="truncate text-ink-2">{r.label}{r.note && <span className="block text-[11.5px] text-faint">{r.note}</span>}</span>
          <span className="flex items-center gap-2">
            <span className="h-[14px] rounded-r-[4px]" style={{ width: `${(r.value / max) * 85}%`, minWidth: r.value > 0 ? 3 : 0, background: MARK }} />
            <span className="tabular text-[12.5px] font-medium text-ink">{r.value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
