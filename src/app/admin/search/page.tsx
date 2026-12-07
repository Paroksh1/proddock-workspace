import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { sp } from "@/server/queries";
import { PageHeader, Section, EmptyState, Status } from "@/components/ui";
import { RESEARCH_STATUS, APPROVAL_STATUS, BATCH_STATUS } from "@/lib/labels";
import { formatDate } from "@/lib/format";

export const metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = (sp((await searchParams).q) ?? "").trim().slice(0, 100);
  const scope = await getAdminScope(user);
  const ws = scope.workspaceId;
  const like = `%${q.replace(/[%_\\]/g, "")}%`;
  const r = q.length < 2 ? null : await asUser(user.id, async (tx) => ({
    prospects: await tx<{ id: string; organisation_name: string; project_name: string | null; city: string | null; research_status: string; approval_status: string; workspace_name: string; current_version_id: string | null }[]>`
      select p.id, p.organisation_name, p.project_name, p.city, p.research_status, p.approval_status, w.name as workspace_name, p.current_version_id
      from prospects p join workspaces w on w.id = p.workspace_id
      where (${ws}::uuid is null or p.workspace_id = ${ws}) and (p.organisation_name ilike ${like} or p.project_name ilike ${like} or p.city ilike ${like} or p.website ilike ${like} or p.parent_company ilike ${like})
      order by (p.archived_at is null) desc, similarity(p.organisation_name, ${q}) desc limit 30`,
    contacts: await tx<{ id: string; prospect_id: string; full_name: string | null; job_title: string | null; email: string | null; organisation_name: string }[]>`
      select c.id, c.prospect_id, c.full_name, c.job_title, c.email, p.organisation_name
      from prospect_contacts c join prospects p on p.id = c.prospect_id
      where (${ws}::uuid is null or c.workspace_id = ${ws}) and (c.full_name ilike ${like} or c.email ilike ${like} or c.job_title ilike ${like}) limit 30`,
    batches: await tx<{ id: string; title: string; status: string; research_date: string }[]>`
      select id, title, status, research_date from batches where (${ws}::uuid is null or workspace_id = ${ws}) and title ilike ${like} order by research_date desc limit 20`,
    campaigns: await tx<{ id: string; name: string; workspace_name: string }[]>`
      select c.id, c.name, w.name as workspace_name from campaigns c join workspaces w on w.id = c.workspace_id where (${ws}::uuid is null or c.workspace_id = ${ws}) and c.name ilike ${like} limit 20`,
    reports: await tx<{ id: string; title: string }[]>`select id, title from reports where (${ws}::uuid is null or workspace_id = ${ws}) and title ilike ${like} order by period_end desc limit 20`,
  }));
  const total = r ? r.prospects.length + r.contacts.length + r.batches.length + r.campaigns.length + r.reports.length : 0;
  return (
    <>
      <PageHeader title={q ? `Search: “${q}”` : "Search"} description={scope.workspace ? `In ${scope.workspace.name}` : "Across all client workspaces"} />
      <form method="get" className="mb-4 flex max-w-xl gap-2"><label className="flex-1"><span className="sr-only">Search</span><input name="q" defaultValue={q} autoFocus className="field" placeholder="Organisation, project, contact, email, batch…" /></label>
        <button className="h-8.5 rounded-[6px] border border-ink bg-ink px-3 text-[13px] font-medium text-white">Search</button></form>
      {!r ? <EmptyState title="Type at least two characters." /> : total === 0 ? <EmptyState title="Nothing found." /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {r.prospects.length > 0 && <Section title={`Prospects (${r.prospects.length})`}><ul className="space-y-2 text-[13px]">{r.prospects.map((p) => (
            <li key={p.id}><Link href={`/admin/prospects/${p.id}`} className="font-medium hover:underline">{p.organisation_name}</Link>
              <span className="text-mute"> · {[p.project_name, p.city, scope.workspaceId ? null : p.workspace_name].filter(Boolean).join(" · ")}</span>
              <span className="mt-0.5 flex gap-3"><Status map={RESEARCH_STATUS} value={p.research_status} />{p.current_version_id && <Status map={APPROVAL_STATUS} value={p.approval_status} />}</span></li>))}</ul></Section>}
          {r.contacts.length > 0 && <Section title={`Contacts (${r.contacts.length})`}><ul className="space-y-1.5 text-[13px]">{r.contacts.map((c) => (
            <li key={c.id}><Link href={`/admin/prospects/${c.prospect_id}`} className="font-medium hover:underline">{c.full_name ?? c.job_title}</Link><span className="text-mute"> · {[c.job_title, c.email, c.organisation_name].filter(Boolean).join(" · ")}</span></li>))}</ul></Section>}
          {r.batches.length > 0 && <Section title="Batches"><ul className="space-y-1.5 text-[13px]">{r.batches.map((b) => (
            <li key={b.id}><Link href={`/admin/batches/${b.id}`} className="font-medium hover:underline">{b.title}</Link> <span className="text-mute">· {formatDate(b.research_date)}</span> <Status map={BATCH_STATUS} value={b.status} /></li>))}</ul></Section>}
          {r.campaigns.length > 0 && <Section title="Campaigns"><ul className="space-y-1.5 text-[13px]">{r.campaigns.map((c) => <li key={c.id}><Link href={`/admin/campaigns/${c.id}`} className="font-medium hover:underline">{c.name}</Link> <span className="text-mute">· {c.workspace_name}</span></li>)}</ul></Section>}
          {r.reports.length > 0 && <Section title="Reports"><ul className="space-y-1.5 text-[13px]">{r.reports.map((x) => <li key={x.id}><Link href={`/admin/reports/${x.id}`} className="font-medium hover:underline">{x.title}</Link></li>)}</ul></Section>}
        </div>
      )}
    </>
  );
}
