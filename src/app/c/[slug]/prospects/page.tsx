import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal, portalCampaigns } from "@/server/portal";
import { qs } from "@/server/queries";
import { PageHeader, Section, EmptyState, Status, StatusPill, Pill, Pagination, buttonClass } from "@/components/ui";
import { APPROVAL_STATUS, OUTREACH_STATUS, OUTCOME, PRIORITY, options, labelOf, toneOf } from "@/lib/labels";
import { formatScore, formatDate, timeAgo } from "@/lib/format";
import { ExportLinks } from "../export-links";

export const metadata: Metadata = { title: "All Prospects" };

type SP = { q?: string; approval?: string; outreach?: string; category?: string; batch?: string; campaign?: string; page?: string };
const PAGE = 50;

export default async function ClientProspects({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const ctx = await portal(slug);
  const { user, ws, base } = ctx;
  const campaigns = await portalCampaigns(user.id, ws.id);
  const page = Math.max(1, Number(sp.page) || 1);
  const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const f = {
    q: sp.q?.trim() ? `%${sp.q.trim().replace(/[%_\\]/g, (m) => "\\" + m)}%` : null,
    approval: sp.approval && APPROVAL_STATUS[sp.approval] ? sp.approval : null,
    outreach: sp.outreach && OUTREACH_STATUS[sp.outreach] ? sp.outreach : null,
    category: sp.category || null,
    batch: uuid(sp.batch),
    campaign: uuid(sp.campaign),
  };
  const data = await asUser(user.id, async (tx) => {
    const where = tx`
      cp.workspace_id = ${ws.id}
      and (${f.q}::text is null or cp.organisation_name ilike ${f.q} or cp.project_name ilike ${f.q} or cp.city ilike ${f.q} or cp.country ilike ${f.q} or cp.category ilike ${f.q})
      and (${f.approval}::text is null or cp.approval_status = ${f.approval})
      and (${f.outreach}::text is null or cp.outreach_status = ${f.outreach})
      and (${f.category}::text is null or cp.category = ${f.category})
      and (${f.batch}::uuid is null or cp.batch_id = ${f.batch})
      and (${f.campaign}::uuid is null or cp.campaign_id = ${f.campaign})`;
    const [{ total }] = (await tx<{ total: number }[]>`select count(*)::int as total from client_prospects cp where ${where}`) as unknown as [{ total: number }];
    const rows = await tx<{ id: string; organisation_name: string; project_name: string | null; city: string | null; country: string | null; category: string | null;
      priority: string; score_total: number | null; score_max: number | null; approval_status: string; outreach_status: string; outcome: string; do_not_contact: boolean;
      last_activity_at: string; first_published_at: string; batch_title: string | null; is_sample: boolean }[]>`
      select cp.id, cp.organisation_name, cp.project_name, cp.city, cp.country, cp.category, cp.priority, cp.score_total, cp.score_max,
             cp.approval_status, cp.outreach_status, cp.outcome, cp.do_not_contact, cp.last_activity_at, cp.first_published_at, b.title as batch_title, cp.is_sample
      from client_prospects cp left join batches b on b.id = cp.batch_id where ${where}
      order by cp.last_activity_at desc, cp.organisation_name limit ${PAGE} offset ${(page - 1) * PAGE}`;
    const categories = await tx<{ category: string }[]>`select distinct category from client_prospects where workspace_id = ${ws.id} and category is not null order by category`;
    const batches = await tx<{ id: string; title: string }[]>`select id, title from batches where workspace_id = ${ws.id} and published_at is not null order by published_at desc limit 60`;
    return { total, rows, categories, batches };
  });
  const keep = { q: sp.q, approval: f.approval, outreach: f.outreach, category: f.category, batch: f.batch, campaign: f.campaign };
  const filtered = Object.values(keep).some(Boolean);

  return (
    <>
      <PageHeader
        title="All Prospects"
        description="Every prospect ProdDock has published to you, with its separate research, approval and outreach status."
        actions={<ExportLinks ctx={ctx} kinds={["prospects", "decisions"]} />}
      />
      <Section bodyClassName="p-0">
        <form method="get" className="no-print flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
          <label className="flex min-w-[200px] flex-1 flex-col gap-1">
            <span className="text-[11.5px] text-mute">Search</span>
            <input name="q" defaultValue={sp.q} placeholder="Organisation, project, city…" className="field h-8 py-0 text-[13px]" />
          </label>
          {campaigns.length > 1 && <Sel name="campaign" label="Campaign" value={f.campaign} opts={campaigns.map((c) => ({ value: c.id, label: c.name }))} />}
          <Sel name="approval" label="Approval" value={f.approval} opts={options(APPROVAL_STATUS).filter((o) => o.value !== "not_submitted")} />
          <Sel name="outreach" label="Outreach" value={f.outreach} opts={options(OUTREACH_STATUS)} />
          <Sel name="category" label="Category" value={f.category} opts={data.categories.map((c) => ({ value: c.category, label: c.category }))} />
          <Sel name="batch" label="Batch" value={f.batch} opts={data.batches.map((b) => ({ value: b.id, label: b.title }))} />
          <button className={buttonClass("secondary", "sm", "h-8")}>Apply</button>
          {filtered && <Link href={`${base}/prospects`} className="h-8 px-1 text-[13px] leading-8 text-mute hover:text-ink">Clear</Link>}
        </form>
        {data.rows.length === 0 ? (
          <div className="px-4">
            <EmptyState title={filtered ? "No prospects match these filters." : "No research has been published yet."}>
              {filtered ? "Try clearing a filter." : "Prospects appear here once ProdDock publishes a research batch."}
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr><th>Organisation</th><th>Location · category</th><th className="text-right">Score</th><th>Approval</th><th>Outreach</th><th>Outcome</th><th>Last activity</th></tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="min-w-[200px]">
                        <Link href={`${base}/prospects/${r.id}`} className="font-medium hover:underline">{r.organisation_name}</Link>
                        <span className="block text-[12px] text-mute">{[r.project_name, r.batch_title].filter(Boolean).join(" · ")}</span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {r.priority === "high" && <Pill tone={toneOf(PRIORITY, r.priority)}>High priority</Pill>}
                          {r.do_not_contact && <Pill tone="negative">Do not contact</Pill>}
                        </span>
                      </td>
                      <td className="text-[12.5px]">{[r.city, r.country].filter(Boolean).join(", ") || "—"}<span className="block text-mute">{r.category ?? "—"}</span></td>
                      <td className="tabular text-right text-[12.5px]">{formatScore(r.score_total, r.score_max)}</td>
                      <td><Status map={APPROVAL_STATUS} value={r.approval_status} /></td>
                      <td><Status map={OUTREACH_STATUS} value={r.outreach_status} /></td>
                      <td>{r.outcome === "not_established" ? <span className="text-[12.5px] text-faint">—</span> : <StatusPill map={OUTCOME} value={r.outcome} />}</td>
                      <td className="whitespace-nowrap text-[12.5px] text-mute" title={formatDate(r.last_activity_at, ws.timezone)}>{timeAgo(r.last_activity_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {data.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}/prospects/${r.id}`} className="block px-4 py-3 hover:bg-surface-2">
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-medium">{r.organisation_name}</span>
                      <span className="tabular text-[12.5px] text-mute">{formatScore(r.score_total, r.score_max)}</span>
                    </span>
                    <span className="block text-[12.5px] text-mute">{[r.city, r.country].filter(Boolean).join(", ")}{r.category ? ` · ${r.category}` : ""}</span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      <Status map={APPROVAL_STATUS} value={r.approval_status} />
                      <Status map={OUTREACH_STATUS} value={r.outreach_status} />
                      {r.outcome !== "not_established" && <Pill tone={toneOf(OUTCOME, r.outcome)}>{labelOf(OUTCOME, r.outcome)}</Pill>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>
      <Pagination page={page} pageSize={PAGE} total={data.total} hrefFor={(p) => `${base}/prospects${qs(keep, { page: String(p) })}`} />
    </>
  );
}

function Sel({ name, label, value, opts }: { name: string; label: string; value: string | null; opts: { value: string; label: string }[] }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11.5px] text-mute">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field h-8 w-auto min-w-[120px] max-w-[200px] py-0 text-[13px]">
        <option value="">Any</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}
