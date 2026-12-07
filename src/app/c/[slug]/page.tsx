import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, CalendarClock, Mail } from "lucide-react";
import { asUser } from "@/lib/db";
import { portal, portalCampaigns, pickCampaign } from "@/server/portal";
import { PageHeader, Section, EmptyState, Pill, StatusPill, Avatar, DefinitionList, LinkButton, cx } from "@/components/ui";
import { MetricTiles, RateChips, type Metrics } from "@/components/metrics";
import { RangeForm } from "@/components/client/range-form";
import { CAMPAIGN_STATUS, MEETING_STATUS } from "@/lib/labels";
import { displaySetting } from "@/lib/campaign-fields";
import { resolveRange, formatDate, formatDateTime, formatLongDate, timeAgo, ymdInTz, plural } from "@/lib/format";

export const metadata: Metadata = { title: "Overview" };

type SP = { campaign?: string; range?: string; from?: string; to?: string };

interface ActionItem { key: string; label: string; detail?: string; href: string; tone: "accent" | "neutral" }

const THREAD_LINK: Record<string, (base: string, id: string) => string> = {
  prospect: (b, id) => `${b}/prospects/${id}#discussion`,
  batch: (b, id) => `${b}/batches/${id}#discussion`,
  campaign: (b) => `${b}/campaign#discussion`,
  report: (b, id) => `${b}/reports/${id}#discussion`,
  meeting: (b, id) => `${b}/opportunities#meeting-${id}`,
};

export default async function Overview({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { user, ws, base, canDecide, preview } = await portal(slug);
  const campaigns = await portalCampaigns(user.id, ws.id);
  const campaign = pickCampaign(campaigns, sp.campaign);
  const range = resolveRange(sp.range, ws.timezone, { campaignStart: campaign?.start_date, customFrom: sp.from, customTo: sp.to });
  const today = ymdInTz(new Date(), ws.timezone);

  const data = await asUser(user.id, async (tx) => {
    const cid = campaign?.id ?? null;
    const [mr] = await tx<{ m: Metrics }[]>`
      select app.campaign_metrics(${ws.id}::uuid, ${cid}::uuid, ${range.from.toISOString()}::timestamptz, ${range.to.toISOString()}::timestamptz, '{}'::jsonb) as m`;
    const m = mr!.m;
    const pending = await tx<{ id: string; organisation_name: string; version_published_at: string }[]>`
      select id, organisation_name, version_published_at from client_prospects
      where workspace_id = ${ws.id} and approval_status = 'pending_approval' and (${cid}::uuid is null or campaign_id = ${cid})
      order by version_published_at`;
    const drafts = await tx<{ id: string; prospect_id: string; organisation_name: string; subject: string | null }[]>`
      select d.id, d.prospect_id, cp.organisation_name, d.subject from outreach_drafts d join client_prospects cp on cp.id = d.prospect_id
      where d.workspace_id = ${ws.id} and d.status = 'submitted' order by d.updated_at`;
    const questions = await tx<{ id: string; title: string }[]>`
      select id, title from batches where workspace_id = ${ws.id} and client_questions is not null and client_questions <> ''
        and status in ('published', 'under_review', 'partially_reviewed') order by published_at desc limit 5`;
    const attention = await tx<{ prospect_id: string; organisation_name: string; received_at: string }[]>`
      select r.prospect_id, cp.organisation_name, r.received_at from responses r join client_prospects cp on cp.id = r.prospect_id
      where r.workspace_id = ${ws.id} and r.client_attention_required and r.received_at > now() - interval '30 days'
      order by r.received_at desc limit 5`;
    const involvement = await tx<{ id: string; organisation_name: string; description: string }[]>`
      select o.id, cp.organisation_name, o.description from opportunities o join client_prospects cp on cp.id = o.prospect_id
      where o.workspace_id = ${ws.id} and o.client_involvement_required and o.archived_at is null and o.stage not in ('won', 'lost')
      order by o.last_activity_at desc limit 5`;
    // Open shared discussions where ProdDock spoke last: a question or reply is waiting for the client.
    const threads = await tx<{ id: string; target_type: string; target_id: string; body: string; created_at: string }[]>`
      select root.id, root.target_type, root.target_id, last.body, last.created_at
      from comments root
      cross join lateral (select c.body, c.created_at, c.author_is_staff from comments c
                          where c.id = root.id or c.parent_id = root.id order by c.created_at desc limit 1) last
      where root.workspace_id = ${ws.id} and root.parent_id is null and root.visibility = 'shared' and root.resolved_at is null
        and last.author_is_staff
      order by last.created_at desc limit 5`;
    const [report] = await tx<{ report_id: string; title: string; kind: string; published_at: string; worked_on: string | null; decisions: string | null; revision: number }[]>`
      select report_id, title, kind, published_at, sections->>'worked_on' as worked_on, sections->>'decisions_needed' as decisions, revision
      from report_revisions where workspace_id = ${ws.id} and (${cid}::uuid is null or campaign_id = ${cid})
      order by published_at desc limit 1`;
    const activity = await tx<{ id: string; summary: string; actor_name: string | null; actor_is_staff: boolean | null; created_at: string }[]>`
      select id, summary, actor_name, actor_is_staff, created_at from client_activity where workspace_id = ${ws.id}
      order by created_at desc limit 12`;
    const meetings = await tx<{ id: string; title: string; starts_at: string; timezone: string; status: string; organisation_name: string }[]>`
      select m.id, m.title, m.starts_at, m.timezone, m.status, cp.organisation_name from meetings m join client_prospects cp on cp.id = m.prospect_id
      where m.workspace_id = ${ws.id} and m.starts_at >= now() - interval '2 hours'
        and m.status in ('proposed', 'awaiting_confirmation', 'confirmed', 'rescheduled')
      order by m.starts_at limit 6`;
    const followUps = await tx<{ id: string; organisation_name: string; next_follow_up_on: string }[]>`
      select id, organisation_name, next_follow_up_on from client_prospects
      where workspace_id = ${ws.id} and next_follow_up_on >= ${today}::date and not do_not_contact
        and outreach_status in ('initial_sent', 'follow_up_pending', 'awaiting_response')
      order by next_follow_up_on limit 6`;
    const [totals] = await tx<{ published: number; reviewed: number }[]>`
      select count(*)::int as published, count(*) filter (where approval_status <> 'pending_approval')::int as reviewed
      from client_prospects where workspace_id = ${ws.id} and (${cid}::uuid is null or campaign_id = ${cid})`;
    return { m, pending, drafts, questions, attention, involvement, threads, report, activity, meetings, followUps, totals: totals! };
  });

  const actions: ActionItem[] = [];
  if (data.pending.length)
    actions.push({
      key: "pending",
      label: `${plural(data.pending.length, "prospect")} awaiting your decision`,
      detail: data.pending.slice(0, 3).map((p) => p.organisation_name).join(", ") + (data.pending.length > 3 ? ` and ${data.pending.length - 3} more` : ""),
      href: `${base}/review`,
      tone: "accent",
    });
  for (const d of data.drafts)
    actions.push({ key: `d${d.id}`, label: `Email draft for ${d.organisation_name} awaits approval`, detail: d.subject ?? undefined, href: `${base}/prospects/${d.prospect_id}#outreach`, tone: "accent" });
  for (const q of data.questions)
    actions.push({ key: `q${q.id}`, label: `ProdDock has questions about ${q.title}`, href: `${base}/batches/${q.id}`, tone: "neutral" });
  for (const t of data.threads)
    actions.push({ key: `t${t.id}`, label: "ProdDock replied in a discussion", detail: t.body.length > 120 ? t.body.slice(0, 117) + "…" : t.body, href: THREAD_LINK[t.target_type]?.(base, t.target_id) ?? base, tone: "neutral" });
  for (const r of data.attention)
    actions.push({ key: `r${r.prospect_id}${r.received_at}`, label: `Reply from ${r.organisation_name} needs your input`, detail: `Received ${formatDate(r.received_at, ws.timezone)}`, href: `${base}/conversations/${r.prospect_id}`, tone: "accent" });
  for (const o of data.involvement)
    actions.push({ key: `o${o.id}`, label: `Opportunity with ${o.organisation_name} needs your involvement`, detail: o.description, href: `${base}/opportunities#opportunity-${o.id}`, tone: "neutral" });
  if (data.report?.decisions)
    actions.push({ key: "report", label: `Decisions requested in "${data.report.title}"`, detail: data.report.decisions.slice(0, 140), href: `${base}/reports/${data.report.report_id}`, tone: "neutral" });

  const s = (campaign?.settings ?? {}) as Record<string, unknown>;
  const targeting = [
    { label: "Target industries", value: displaySetting(s.target_industries) },
    { label: "Organisation types", value: displaySetting(s.target_org_types) },
    { label: "Regions", value: displaySetting(s.target_regions) },
    { label: "Decision-maker roles", value: displaySetting(s.decision_maker_roles) },
  ];

  return (
    <>
      <PageHeader
        title={preview ? `${ws.clientOrgName}: overview` : `Welcome, ${user.fullName.split(" ")[0]}`}
        description={campaign ? `Here is where ${campaign.name} stands.` : "Your ProdDock workspace."}
      />

      {!campaign ? (
        <Section>
          <EmptyState title="No campaign has been shared with you yet.">
            ProdDock will set up your campaign and publish research here for your review.
          </EmptyState>
        </Section>
      ) : (
        <div className="space-y-5">
          <Section
            title="Action required"
            description={actions.length ? "Decisions and questions waiting for you." : undefined}
            className={cx(actions.length > 0 && "border-[#efcdbf]")}
            bodyClassName="p-0"
            actions={data.pending.length > 0 && canDecide ? <LinkButton href={`${base}/review`} variant="primary" size="sm">Open Review Centre</LinkButton> : undefined}
          >
            {actions.length === 0 ? (
              <div className="px-4"><EmptyState compact title="You are up to date.">Nothing needs your decision right now.</EmptyState></div>
            ) : (
              <ul className="divide-y divide-line">
                {actions.map((a) => (
                  <li key={a.key}>
                    <Link href={a.href} className="group flex items-start gap-3 px-4 py-2.5 hover:bg-surface-2">
                      <span aria-hidden className={cx("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", a.tone === "accent" ? "bg-accent" : "bg-faint")} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium">{a.label}</span>
                        {a.detail && <span className="mt-0.5 block truncate text-[12.5px] text-mute">{a.detail}</span>}
                      </span>
                      <ArrowUpRight aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint group-hover:text-ink" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {data.totals.published > 0 && (
              <div className="border-t border-line px-4 py-2.5">
                <div className="flex items-center justify-between text-[12.5px] text-mute">
                  <span className="tabular">{data.totals.reviewed} of {data.totals.published} published prospects reviewed</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper-2" role="progressbar" aria-valuemin={0} aria-valuemax={data.totals.published} aria-valuenow={data.totals.reviewed} aria-label="Review progress">
                  <div className="h-full rounded-full bg-pos" style={{ width: `${Math.round((data.totals.reviewed / data.totals.published) * 100)}%` }} />
                </div>
              </div>
            )}
          </Section>

          <section aria-labelledby="perf">
            <div className="mb-2.5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="perf" className="text-[14px] font-semibold">Performance</h2>
                <p className="text-[12.5px] text-mute">
                  {range.label}
                  {range.key !== "today" && <> · {formatLongDate(range.fromYmd)} – {formatLongDate(range.toYmd)}</>} · counted from recorded activity only
                </p>
              </div>
              <RangeForm range={range.key} from={range.fromYmd} to={range.toYmd} campaign={campaign.id} campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))} />
            </div>
            <MetricTiles m={data.m} />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <RateChips m={data.m} />
              <Link href={`${base}/analytics?campaign=${campaign.id}&range=${range.key}${range.key === "custom" ? `&from=${range.fromYmd}&to=${range.toYmd}` : ""}`} className="text-[12.5px] text-mute hover:text-ink">
                Detailed analytics →
              </Link>
            </div>
          </section>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-5">
              <Section title="Latest progress update" actions={data.report ? <Link href={`${base}/reports`} className="text-[12.5px] text-mute hover:text-ink">All reports</Link> : undefined}>
                {!data.report ? (
                  <EmptyState compact title="No progress report has been published yet." />
                ) : (
                  <Link href={`${base}/reports/${data.report.report_id}`} className="group block">
                    <p className="eyebrow">{data.report.kind === "weekly" ? "Weekly report" : "Daily update"} · {formatDateTime(data.report.published_at, ws.timezone)}</p>
                    <p className="mt-1 text-[15px] font-semibold group-hover:underline">{data.report.title}</p>
                    {data.report.worked_on && <p className="mt-1.5 line-clamp-4 whitespace-pre-line text-[13.5px] text-ink-2">{data.report.worked_on}</p>}
                  </Link>
                )}
              </Section>

              <Section title="Recent activity" bodyClassName="p-0">
                {data.activity.length === 0 ? (
                  <div className="px-4"><EmptyState compact title="No activity yet." /></div>
                ) : (
                  <ol className="divide-y divide-line">
                    {data.activity.map((a) => (
                      <li key={a.id} className="flex gap-3 px-4 py-2.5">
                        <Avatar name={a.actor_name ?? "ProdDock"} staff={a.actor_is_staff ?? true} size={22} />
                        <div className="min-w-0">
                          <p className="text-[13.5px]">{a.summary}</p>
                          <p className="mt-0.5 text-[12px] text-mute">
                            {a.actor_name ? `${a.actor_name}${a.actor_is_staff ? " · ProdDock" : ""}` : "ProdDock"} · <time dateTime={a.created_at} title={formatDateTime(a.created_at, ws.timezone)}>{timeAgo(a.created_at)}</time>
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
            </div>

            <div className="space-y-5">
              <Section title="Campaign" actions={<Link href={`${base}/campaign`} className="text-[12.5px] text-mute hover:text-ink">Settings</Link>}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold">{campaign.name}</span>
                  <StatusPill map={CAMPAIGN_STATUS} value={campaign.status} />
                  {campaign.is_sample && <Pill tone="caution">Sample data</Pill>}
                </div>
                <DefinitionList
                  cols={1}
                  items={[
                    { label: "Objective", value: campaign.objective },
                    { label: "Started", value: campaign.start_date ? formatLongDate(campaign.start_date) : null },
                    ...targeting,
                  ]}
                />
              </Section>

              <Section title="Upcoming" description="Planned activities recorded by ProdDock. Nothing is sent or booked automatically." bodyClassName="p-0">
                {data.meetings.length === 0 && data.followUps.length === 0 ? (
                  <div className="px-4"><EmptyState compact title="Nothing scheduled yet." /></div>
                ) : (
                  <ul className="divide-y divide-line">
                    {data.meetings.map((m) => (
                      <li key={m.id}>
                        <Link href={`${base}/opportunities#meeting-${m.id}`} className="flex items-start gap-2.5 px-4 py-2.5 hover:bg-surface-2">
                          <CalendarClock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-[13.5px] font-medium">{m.title}</span>
                              <StatusPill map={MEETING_STATUS} value={m.status} />
                            </span>
                            <span className="block text-[12px] text-mute">{m.organisation_name} · {formatDateTime(m.starts_at, ws.timezone)}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                    {data.followUps.map((f) => (
                      <li key={f.id}>
                        <Link href={`${base}/prospects/${f.id}#outreach`} className="flex items-start gap-2.5 px-4 py-2.5 hover:bg-surface-2">
                          <Mail aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-faint" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px]">Planned follow-up: {f.organisation_name}</span>
                            <span className="block text-[12px] text-mute">{formatLongDate(f.next_follow_up_on)}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
