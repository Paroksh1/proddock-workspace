import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, sp, qs } from "@/server/queries";
import { PageHelp } from "@/components/page-help";
import { PageHeader, LinkButton, Section, EmptyState, Status, TabLinks, Pill, cx } from "@/components/ui";
import { BATCH_STATUS, options } from "@/lib/labels";
import { formatDate, formatDateTime, ymdInTz, addDays } from "@/lib/format";

export const metadata = { title: "Research batches" };

interface Row {
  id: string; title: string; research_date: string; status: string; kind: string; campaign_name: string; workspace_name: string;
  published_at: string | null; first_viewed_at: string | null; total: number; pending: number; approved: number; rejected: number;
  changes: number; on_hold: number; drafts: number; timezone: string; is_sample: boolean;
}

export default async function BatchesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const f = { workspace: sp(q.workspace), campaign: sp(q.campaign), status: sp(q.status), view: sp(q.view) ?? "list", month: sp(q.month) };
  const scope = await getAdminScope(user, f.workspace);
  const ws = scope.workspaceId;
  const camp = f.campaign && /^[0-9a-f-]{36}$/i.test(f.campaign) ? f.campaign : null;
  const { rows, campaigns } = await asUser(user.id, async (tx) => ({
    campaigns: await loadCampaignOptions(tx, ws),
    rows: await tx<Row[]>`
      select b.id, b.title, b.research_date, b.status, b.kind, c.name as campaign_name, w.name as workspace_name, w.timezone, b.is_sample,
             b.published_at, b.first_viewed_at,
             count(p.id)::int as total,
             count(p.id) filter (where p.approval_status = 'pending_approval')::int as pending,
             count(p.id) filter (where p.approval_status = 'approved')::int as approved,
             count(p.id) filter (where p.approval_status = 'rejected')::int as rejected,
             count(p.id) filter (where p.approval_status = 'changes_requested')::int as changes,
             count(p.id) filter (where p.approval_status = 'on_hold')::int as on_hold,
             count(p.id) filter (where p.research_status in ('draft', 'in_progress'))::int as drafts
      from batches b join campaigns c on c.id = b.campaign_id join workspaces w on w.id = b.workspace_id
      left join prospects p on p.batch_id = b.id and p.archived_at is null
      where (${ws}::uuid is null or b.workspace_id = ${ws}) and (${camp}::uuid is null or b.campaign_id = ${camp})
        and (${f.status ?? null}::text is null or b.status = ${f.status ?? null})
        and (${f.status ?? null}::text is not null or b.status <> 'archived')
      group by b.id, c.name, w.name, w.timezone
      order by b.research_date desc, b.sequence desc limit 300`,
  }));
  const base = { workspace: f.workspace, campaign: f.campaign, status: f.status };
  const tz = rows[0]?.timezone ?? "UTC";
  const today = ymdInTz(new Date(), tz);
  const month = f.month && /^\d{4}-\d{2}$/.test(f.month) ? f.month : today.slice(0, 7);

  return (
    <>
      <PageHeader title="Research batches" description="Daily batches are prepared as drafts, previewed, then published to the client for review."
        actions={<LinkButton href={`/admin/batches/new${qs({ campaign: camp })}`} variant="primary">New batch</LinkButton>} />
      <PageHelp
        purpose="every day's research, grouped as it was published to the client."
        todo="Importing research creates today's draft batch automatically. Open a draft batch to review and publish it."
        client="Published batches appear under Research Batches with one notification per batch. Drafts are invisible."
        visibility="mixed"
      />
      <TabLinks current={f.view === "calendar" ? "calendar" : "list"} tabs={[
        { key: "list", label: "List", href: `/admin/batches${qs(base)}` },
        { key: "calendar", label: "Calendar", href: `/admin/batches${qs(base, { view: "calendar" })}` },
      ]} />
      <form method="get" className="mb-4 flex flex-wrap gap-2">
        {f.view === "calendar" && <input type="hidden" name="view" value="calendar" />}
        <select name="campaign" defaultValue={f.campaign ?? ""} className="field w-auto">
          <option value="">All campaigns</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}`}</option>)}
        </select>
        <select name="status" defaultValue={f.status ?? ""} className="field w-auto">
          <option value="">Active statuses</option>
          {options(BATCH_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button className="h-8.5 rounded-[6px] border border-line-2 bg-surface px-3 text-[13px] font-medium">Filter</button>
      </form>

      {f.view === "calendar" ? (
        <Calendar rows={rows} month={month} today={today} base={base} />
      ) : (
        <Section bodyClassName="p-0">
          {rows.length === 0 ? (
            <div className="px-4"><EmptyState title="No batches yet." action={<LinkButton href="/admin/batches/new" variant="primary">Create the first batch</LinkButton>} /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th>Batch</th><th>Research date</th><th>Status</th><th className="text-right">Prospects</th><th>Client review</th><th>Published</th></tr></thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id}>
                      <td className="min-w-[220px]">
                        <Link href={`/admin/batches/${b.id}`} className="font-medium hover:underline">{b.title}</Link>
                        <span className="block text-[12px] text-mute">{scope.workspaceId ? "" : `${b.workspace_name} · `}{b.campaign_name}{b.kind === "supplement" ? " · supplement" : ""}</span>
                        {b.is_sample && <Pill tone="caution">Sample</Pill>}
                      </td>
                      <td className="whitespace-nowrap">{formatDate(b.research_date)}</td>
                      <td><Status map={BATCH_STATUS} value={b.status} />{b.drafts > 0 && !b.published_at && <span className="block text-[12px] text-caution">{b.drafts} still in draft</span>}</td>
                      <td className="tabular text-right">{b.total}</td>
                      <td className="text-[12.5px]">
                        {b.published_at ? <Progress b={b} /> : <span className="text-faint">Not published</span>}
                      </td>
                      <td className="whitespace-nowrap text-[12.5px] text-mute">
                        {b.published_at ? formatDateTime(b.published_at, b.timezone) : "—"}
                        {b.published_at && <span className="block text-faint">{b.first_viewed_at ? `Opened ${formatDate(b.first_viewed_at, b.timezone)}` : "Not opened yet"}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}
    </>
  );
}

function Progress({ b }: { b: Row }) {
  const decided = b.total - b.pending;
  const w = b.total ? Math.round((decided / b.total) * 100) : 0;
  return (
    <div className="min-w-[150px]">
      <div className="flex justify-between text-[12px] text-mute"><span className="tabular">{decided}/{b.total} reviewed</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-paper-2" role="progressbar" aria-valuenow={w} aria-valuemin={0} aria-valuemax={100} aria-label="Review progress">
        <div className="h-full bg-pos" style={{ width: `${w}%` }} />
      </div>
      <p className="mt-1 text-[11.5px] text-faint">{b.approved} approved · {b.rejected} rejected · {b.changes} changes · {b.on_hold} hold</p>
    </div>
  );
}

function Calendar({ rows, month, today, base }: { rows: Row[]; month: string; today: string; base: Record<string, string | undefined> }) {
  const first = `${month}-01`;
  const dow = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7;
  const start = addDays(first, -dow);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const byDay = new Map<string, Row[]>();
  rows.forEach((r) => byDay.set(r.research_date, [...(byDay.get(r.research_date) ?? []), r]));
  const prev = addDays(first, -1).slice(0, 7);
  const next = addDays(first, 32).slice(0, 7);
  const label = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(first + "T00:00:00Z"));
  return (
    <Section title={label} actions={
      <div className="flex gap-1.5">
        <LinkButton size="sm" href={`/admin/batches${qs(base, { view: "calendar", month: prev })}`}>Previous</LinkButton>
        <LinkButton size="sm" href={`/admin/batches${qs(base, { view: "calendar", month: today.slice(0, 7) })}`}>Today</LinkButton>
        <LinkButton size="sm" href={`/admin/batches${qs(base, { view: "calendar", month: next })}`}>Next</LinkButton>
      </div>}>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-[6px] border border-line bg-line text-[12px]">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bg-surface-2 px-2 py-1 font-medium text-mute">{d}</div>)}
        {days.map((d) => (
          <div key={d} className={cx("min-h-[84px] bg-surface p-1.5", d.slice(0, 7) !== month && "bg-paper text-faint")}>
            <div className={cx("tabular mb-1 text-[11.5px]", d === today && "inline-block rounded-[3px] bg-accent px-1 font-semibold text-white")}>{Number(d.slice(8))}</div>
            <ul className="space-y-1">
              {(byDay.get(d) ?? []).map((b) => (
                <li key={b.id}>
                  <Link href={`/admin/batches/${b.id}`} className="block truncate rounded-[3px] border border-line px-1 py-0.5 hover:border-ink-2" title={`${b.title} · ${b.total} prospects`}>
                    <Status map={BATCH_STATUS} value={b.status} className="text-[11px]" />
                    <span className="block truncate text-ink">{b.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
