import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal } from "@/server/portal";
import { PageHeader, Section, EmptyState, Stat, StatGrid, Pill, Notice } from "@/components/ui";
import { RangeForm } from "@/components/client/range-form";
import { OUTREACH_KIND, labelOf, toneOf } from "@/lib/labels";
import { resolveRange, formatDateTime, formatLongDate, ymdInTz } from "@/lib/format";
import { ExportLinks } from "../export-links";

export const metadata: Metadata = { title: "Outreach Activity" };

type SP = { range?: string; from?: string; to?: string; kind?: string };

export default async function OutreachActivity({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await portal(slug);
  const { user, ws, base } = ctx;
  const range = resolveRange(sp.range ?? "campaign", ws.timezone, { campaignStart: null, customFrom: sp.from, customTo: sp.to });
  const kind = sp.kind && OUTREACH_KIND[sp.kind] && sp.kind !== "note" ? sp.kind : null;
  const today = ymdInTz(new Date(), ws.timezone);
  const data = await asUser(user.id, async (tx) => {
    const events = await tx<{ id: string; prospect_id: string; organisation_name: string; kind: string; follow_up_number: number | null; recipient_name: string | null; subject: string | null; occurred_at: string; is_exception: boolean }[]>`
      select e.id, e.prospect_id, cp.organisation_name, e.kind, e.follow_up_number, e.recipient_name, e.subject, e.occurred_at, e.is_exception
      from client_outreach_events e join client_prospects cp on cp.id = e.prospect_id
      where e.workspace_id = ${ws.id} and e.occurred_at >= ${range.from.toISOString()}::timestamptz and e.occurred_at < ${range.to.toISOString()}::timestamptz
        and (${kind}::text is null or e.kind = ${kind})
      order by e.occurred_at desc limit 500`;
    const planned = await tx<{ id: string; organisation_name: string; next_follow_up_on: string }[]>`
      select id, organisation_name, next_follow_up_on from client_prospects
      where workspace_id = ${ws.id} and next_follow_up_on >= ${today}::date and not do_not_contact
        and outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response') order by next_follow_up_on limit 20`;
    return { events, planned };
  });
  const initial = data.events.filter((e) => e.kind === "initial").length;
  const follow = data.events.filter((e) => e.kind === "follow_up").length;
  const unique = new Set(data.events.filter((e) => e.kind === "initial" || e.kind === "follow_up").map((e) => e.prospect_id)).size;
  const failed = data.events.filter((e) => e.kind === "delivery_failed").length;
  const days = new Map<string, (typeof data.events)[number][]>();
  for (const e of data.events) {
    const d = ymdInTz(new Date(e.occurred_at), ws.timezone);
    days.set(d, [...(days.get(d) ?? []), e]);
  }

  return (
    <>
      <PageHeader
        title="Outreach Activity"
        description="Emails ProdDock sent from its own mail client and then recorded here. The platform does not send or track email."
        actions={<ExportLinks ctx={ctx} kinds={["outreach"]} />}
      />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <p className="text-[12.5px] text-mute">{range.label}{range.key !== "campaign" && <> · {formatLongDate(range.fromYmd)} – {formatLongDate(range.toYmd)}</>}</p>
        <RangeForm range={range.key} from={range.fromYmd} to={range.toYmd}>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-mute">Activity</span>
            <select name="kind" defaultValue={kind ?? ""} className="field h-8 w-auto py-0 text-[13px]">
              <option value="">All</option>
              <option value="initial">Initial emails</option>
              <option value="follow_up">Follow-ups</option>
              <option value="scheduled">Scheduled externally</option>
              <option value="delivery_failed">Delivery failed</option>
              <option value="status_update">Status updates</option>
            </select>
          </label>
        </RangeForm>
      </div>
      <StatGrid cols={4}>
        <Stat label="Initial emails recorded" value={initial} definition="Initial outreach emails in this period. Counts emails, not prospects." />
        <Stat label="Follow-ups recorded" value={follow} definition="Follow-up emails in this period. Counts emails, not prospects." />
        <Stat label="Unique prospects contacted" value={unique} definition="Distinct prospects that received an initial email or follow-up in this period." />
        <Stat label="Delivery failures" value={failed} definition="Emails ProdDock recorded as undelivered (for example, a bounce). Not counted as contact." />
      </StatGrid>
      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Section title="Activity log" bodyClassName="p-0">
          {data.events.length === 0 ? (
            <div className="px-4"><EmptyState title="No outreach recorded in this period." /></div>
          ) : (
            <div>
              {[...days.entries()].map(([day, evs]) => (
                <div key={day}>
                  <h3 className="sticky top-12 z-[1] border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] font-semibold text-mute">{formatLongDate(day)} · {evs.length}</h3>
                  <ul className="divide-y divide-line">
                    {evs.map((e) => (
                      <li key={e.id}>
                        <Link href={`${base}/conversations/${e.prospect_id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-surface-2">
                          <Pill tone={toneOf(OUTREACH_KIND, e.kind)}>{labelOf(OUTREACH_KIND, e.kind)}{e.kind === "follow_up" && e.follow_up_number ? ` ${e.follow_up_number}` : ""}</Pill>
                          <span className="min-w-0 flex-1 truncate text-[13.5px]"><span className="font-medium">{e.organisation_name}</span>{e.recipient_name && <span className="text-mute"> · {e.recipient_name}</span>}{e.subject && <span className="text-mute"> · {e.subject}</span>}</span>
                          <span className="tabular text-[12px] text-mute">{formatDateTime(e.occurred_at, ws.timezone).split(", ").pop()}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title="Planned follow-ups" description="Dates planned by ProdDock. Each follow-up is sent manually, never automatically." bodyClassName="p-0">
          {data.planned.length === 0 ? (
            <div className="px-4"><EmptyState compact title="No follow-ups planned." /></div>
          ) : (
            <ul className="divide-y divide-line">
              {data.planned.map((p) => (
                <li key={p.id}>
                  <Link href={`${base}/prospects/${p.id}#outreach`} className="flex items-center justify-between gap-2 px-4 py-2 hover:bg-surface-2">
                    <span className="truncate text-[13.5px]">{p.organisation_name}</span>
                    <span className="shrink-0 text-[12.5px] text-mute">{formatLongDate(p.next_follow_up_on)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <Notice tone="muted" className="mt-5">Open and click rates are not shown because no email tracking is used.</Notice>
    </>
  );
}
