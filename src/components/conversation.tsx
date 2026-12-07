import { ArrowDownLeft, ArrowUpRight, AlertTriangle } from "lucide-react";
import { StatusPill, Pill, cx } from "@/components/ui";
import { RESPONSE_CATEGORY, OUTREACH_KIND, labelOf } from "@/lib/labels";
import { formatDateTime } from "@/lib/format";

export type TimelineEntry =
  | { type: "out"; id: string; at: string; kind: string; follow_up_number: number | null; recipient_name: string | null; recipient_email: string | null; sender_email: string | null; subject: string | null; body: string | null }
  | { type: "in"; id: string; at: string; category: string; contact_name: string | null; subject: string | null; content: string; interpretation: string | null; recommended_action: string | null; recorded_at: string };

/**
 * Chronological record of outbound emails (recorded by ProdDock after sending them externally)
 * and inbound replies (copied in manually). Not a mailbox.
 */
export function ConversationTimeline({ entries, tz, orgName }: { entries: TimelineEntry[]; tz: string; orgName: string }) {
  const sorted = [...entries].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return (
    <ol className="space-y-3">
      {sorted.map((e) =>
        e.type === "out" ? (
          <li key={`o${e.id}`} className="flex justify-end">
            <article className={cx("w-full max-w-[88%] rounded-[10px] border px-4 py-3 sm:max-w-[78%]", e.kind === "delivery_failed" ? "border-[#ecc7c1] bg-neg-soft/50" : "border-[#d9d3c6] bg-paper-2")}>
              <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
                {e.kind === "delivery_failed" ? <AlertTriangle aria-hidden className="h-3.5 w-3.5 text-neg" /> : <ArrowUpRight aria-hidden className="h-3.5 w-3.5 text-ink-2" />}
                <span className="font-semibold text-ink">ProdDock</span>
                <Pill tone="neutral">{labelOf(OUTREACH_KIND, e.kind)}{e.kind === "follow_up" && e.follow_up_number ? ` ${e.follow_up_number}` : ""}</Pill>
                <time className="ml-auto text-mute" dateTime={e.at}>{formatDateTime(e.at, tz)}</time>
              </header>
              {(e.recipient_name || e.recipient_email) && (
                <p className="mt-1 text-[12px] text-mute">To {[e.recipient_name, e.recipient_email && `<${e.recipient_email}>`].filter(Boolean).join(" ")}{e.sender_email ? ` · from ${e.sender_email}` : ""}</p>
              )}
              {e.subject && <p className="mt-1.5 text-[13.5px] font-medium">{e.subject}</p>}
              {e.body ? <p className="mt-1 whitespace-pre-line text-[13.5px] leading-relaxed">{e.body}</p> : e.kind !== "delivery_failed" && <p className="mt-1 text-[12.5px] text-faint">Email text was not recorded.</p>}
            </article>
          </li>
        ) : (
          <li key={`i${e.id}`} className="flex justify-start">
            <article className="w-full max-w-[88%] rounded-[10px] border border-line bg-surface px-4 py-3 shadow-[0_1px_0_rgba(0,0,0,0.02)] sm:max-w-[78%]">
              <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
                <ArrowDownLeft aria-hidden className="h-3.5 w-3.5 text-accent" />
                <span className="font-semibold text-ink">{e.contact_name ?? orgName}</span>
                <StatusPill map={RESPONSE_CATEGORY} value={e.category} />
                <time className="ml-auto text-mute" dateTime={e.at}>{formatDateTime(e.at, tz)}</time>
              </header>
              {e.subject && <p className="mt-1.5 text-[13.5px] font-medium">{e.subject}</p>}
              <p className="mt-1 whitespace-pre-line text-[13.5px] leading-relaxed">{e.content}</p>
              {(e.interpretation || e.recommended_action) && (
                <div className="mt-2.5 rounded-[6px] bg-surface-2 px-3 py-2 text-[12.5px]">
                  {e.interpretation && <p><span className="font-medium">ProdDock&apos;s reading:</span> {e.interpretation}</p>}
                  {e.recommended_action && <p className={cx(e.interpretation && "mt-1")}><span className="font-medium">Recommended next step:</span> {e.recommended_action}</p>}
                </div>
              )}
              <p className="mt-1.5 text-[11.5px] text-faint">Copied in by ProdDock {formatDateTime(e.recorded_at, tz)}</p>
            </article>
          </li>
        ),
      )}
    </ol>
  );
}
