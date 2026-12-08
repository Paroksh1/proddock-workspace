import { assuranceLines, summariseAssurance, type Assurance } from "@/lib/research/assurance";

/** Client-facing batch assurance summary, computed only from stored assurance records. */
export function AssuranceSummary({ items, className }: { items: (Assurance | null | undefined)[]; className?: string }) {
  const s = summariseAssurance(items);
  const lines = assuranceLines(s);
  if (lines.length === 0) return null;
  return (
    <div className={className}>
      <ul className="list-disc space-y-1 pl-5 text-[13.5px]">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {s.providers.length > 0 && <p className="mt-2 text-[12.5px] text-mute">Verification provider{s.providers.length === 1 ? "" : "s"}: {s.providers.join(", ")}.</p>}
      <p className="mt-2 text-[12px] text-faint">These are the checks ProdDock documented before publishing. Verification reflects the provider&apos;s result on the date shown and can change; the eligibility assessments are ProdDock&apos;s documented basis for outreach, not legal advice.</p>
    </div>
  );
}
