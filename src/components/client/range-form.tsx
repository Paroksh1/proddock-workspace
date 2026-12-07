"use client";
import { useState, type ReactNode } from "react";
import { RANGE_OPTIONS } from "@/lib/format";
import { buttonClass } from "@/components/ui";

/** GET form for picking a campaign and date range. Custom dates appear only for "Custom range". */
export function RangeForm({
  range,
  from,
  to,
  campaign,
  campaigns,
  children,
}: {
  range: string;
  from: string;
  to: string;
  campaign?: string;
  campaigns?: { id: string; name: string }[];
  children?: ReactNode;
}) {
  const [r, setR] = useState(range);
  return (
    <form method="get" className="no-print flex flex-wrap items-end gap-2">
      {campaigns && campaigns.length > 1 && (
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-mute">Campaign</span>
          <select name="campaign" defaultValue={campaign} className="field h-8 w-auto min-w-[160px] py-0 text-[13px]">
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      )}
      {campaigns && campaigns.length === 1 && <input type="hidden" name="campaign" value={campaigns[0]!.id} />}
      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] text-mute">Period</span>
        <select name="range" value={r} onChange={(e) => setR(e.target.value)} className="field h-8 w-auto py-0 text-[13px]">
          {RANGE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </label>
      {r === "custom" && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">From</span>
            <input type="date" name="from" defaultValue={from} required className="field h-8 w-auto py-0 text-[13px]" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">To</span>
            <input type="date" name="to" defaultValue={to} required className="field h-8 w-auto py-0 text-[13px]" />
          </label>
        </>
      )}
      {children}
      <button className={buttonClass("secondary", "sm", "h-8")}>Apply</button>
    </form>
  );
}
