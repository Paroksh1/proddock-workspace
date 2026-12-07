import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadCampaignOptions, loadStaff, sp, qs } from "@/server/queries";
import { PageHelp } from "@/components/page-help";
import { PageHeader, LinkButton, Section, EmptyState, Pagination, Pill, SampleBadge } from "@/components/ui";
import { options, RESEARCH_STATUS, APPROVAL_STATUS, OUTREACH_STATUS, PRIORITY } from "@/lib/labels";
import { ProspectTable, type ProspectListRow } from "./prospect-table";

const PAGE = 50;

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const params = await searchParams;
  const f = {
    workspace: sp(params.workspace),
    campaign: sp(params.campaign),
    batch: sp(params.batch),
    research: sp(params.research),
    approval: sp(params.approval),
    outreach: sp(params.outreach),
    priority: sp(params.priority),
    researcher: sp(params.researcher),
    q: sp(params.q)?.trim(),
    archived: sp(params.archived),
    page: sp(params.page),
  };
  const scope = await getAdminScope(user, f.workspace);
  const page = Math.max(1, Number(f.page) || 1);
  const ws = scope.workspaceId;
  const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

  const data = await asUser(user.id, async (tx) => {
    const campaigns = await loadCampaignOptions(tx, ws);
    const staff = await loadStaff(tx, ws);
    const batches = await tx<{ id: string; title: string; status: string; campaign_id: string }[]>`
      select id, title, status, campaign_id from batches
      where status in ('draft', 'ready') and (${ws}::uuid is null or workspace_id = ${ws})
        and (${uuid(f.campaign)}::uuid is null or campaign_id = ${uuid(f.campaign)})
      order by research_date desc, sequence desc limit 50`;
    const like = f.q ? `%${f.q.replace(/[%_]/g, "")}%` : null;
    const where = tx`
      p.archived_at is ${f.archived === "1" ? tx`not null` : tx`null`}
      and (${ws}::uuid is null or p.workspace_id = ${ws})
      and (${uuid(f.campaign)}::uuid is null or p.campaign_id = ${uuid(f.campaign)})
      and (${uuid(f.batch)}::uuid is null or p.batch_id = ${uuid(f.batch)})
      and (${f.batch === "none" ? true : false} = false or p.batch_id is null)
      and (${f.research ?? null}::text is null or p.research_status = ${f.research ?? null})
      and (${f.approval ?? null}::text is null or p.approval_status = ${f.approval ?? null})
      and (${f.outreach ?? null}::text is null or p.outreach_status = ${f.outreach ?? null})
      and (${f.priority ?? null}::text is null or p.priority = ${f.priority ?? null})
      and (${uuid(f.researcher)}::uuid is null or i.assigned_researcher_id = ${uuid(f.researcher)})
      and (${like}::text is null or p.organisation_name ilike ${like} or p.project_name ilike ${like} or p.city ilike ${like}
           or exists (select 1 from prospect_contacts pc where pc.prospect_id = p.id and (pc.full_name ilike ${like} or pc.email ilike ${like})))`;
    const [{ total }] = await tx<{ total: number }[]>`
      select count(*)::int as total from prospects p left join prospect_internal i on i.prospect_id = p.id where ${where}`;
    const rows = await tx<ProspectListRow[]>`
      select p.id, p.organisation_name, p.project_name, p.city, p.country, p.priority, p.score_total, p.score_max, p.score_threshold,
             p.research_status, p.approval_status, p.outreach_status, p.outcome, p.do_not_contact, p.current_version_id is not null as published,
             p.has_unpublished_changes, p.is_sample, p.updated_at, c.name as campaign_name, w.name as workspace_name,
             b.title as batch_title, b.id as batch_id, b.status as batch_status, r.full_name as researcher_name,
             (select coalesce(pc.full_name, pc.job_title) from prospect_contacts pc where pc.prospect_id = p.id order by pc.is_primary desc, pc.sort limit 1) as contact
      from prospects p
      join campaigns c on c.id = p.campaign_id
      join workspaces w on w.id = p.workspace_id
      left join batches b on b.id = p.batch_id
      left join prospect_internal i on i.prospect_id = p.id
      left join profiles r on r.id = i.assigned_researcher_id
      where ${where}
      order by p.updated_at desc
      limit ${PAGE} offset ${(page - 1) * PAGE}`;
    return { campaigns, staff, batches, rows, total };
  });

  const base = { workspace: f.workspace, campaign: f.campaign, batch: f.batch, research: f.research, approval: f.approval, outreach: f.outreach, priority: f.priority, researcher: f.researcher, q: f.q, archived: f.archived };
  const filtersActive = Object.entries(base).some(([k, v]) => v && k !== "workspace");
  return (
    <>
      <PageHeader
        title="Prospects"
        description="Every researched organisation across campaigns. Drafts stay private to ProdDock until their batch is published."
        actions={
          <>
            <LinkButton href="/admin/import" variant="primary">Import research</LinkButton>
            <LinkButton href={`/admin/prospects/new${qs({ campaign: f.campaign, batch: uuid(f.batch) ?? undefined })}`} variant="primary">Add prospect</LinkButton>
          </>
        }
      />
      <PageHelp
        purpose="find and edit any researched organisation."
        todo="Use Import research for a day's work and Add prospect for one-offs. Open a row to edit it in full."
        client="Only prospects whose batch is published, and only their published version."
        visibility="mixed"
      ><p className="mt-2"><strong>Fit score</strong> is points against the campaign scorecard, e.g. 7/9. <strong>Qualification threshold</strong> is the score the campaign treats as qualified; lower scores can still be published, with a flag. <strong>Research confidence</strong> is how sure we are of the facts: high when confirmed by a primary source, low when inferred.</p></PageHelp>
      <form className="panel mb-4 grid gap-2 px-3 py-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8" method="get">
        {f.workspace && <input type="hidden" name="workspace" value={f.workspace} />}
        <label className="xl:col-span-2">
          <span className="sr-only">Search</span>
          <input name="q" defaultValue={f.q} className="field" placeholder="Organisation, project, city or contact" />
        </label>
        <Select name="campaign" value={f.campaign} label="Campaign" opts={data.campaigns.map((c) => ({ value: c.id, label: scope.workspaceId ? c.name : `${c.workspace_name} · ${c.name}` }))} />
        <Select name="research" value={f.research} label="Research status" opts={options(RESEARCH_STATUS)} />
        <Select name="approval" value={f.approval} label="Approval" opts={options(APPROVAL_STATUS)} />
        <Select name="outreach" value={f.outreach} label="Outreach" opts={options(OUTREACH_STATUS)} />
        <Select name="priority" value={f.priority} label="Priority" opts={options(PRIORITY)} />
        <Select name="researcher" value={f.researcher} label="Researcher" opts={data.staff.map((s) => ({ value: s.id, label: s.full_name }))} />
        <Select name="batch" value={f.batch} label="Batch" opts={[{ value: "none", label: "Not in a batch" }, ...data.batches.map((b) => ({ value: b.id, label: b.title }))]} />
        <label className="inline-flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" name="archived" value="1" defaultChecked={f.archived === "1"} /> Archived only
        </label>
        <div className="flex gap-2 xl:col-span-2">
          <button className="h-8.5 rounded-[6px] border border-ink bg-ink px-3 text-[13px] font-medium text-white">Apply filters</button>
          {filtersActive && <Link href={`/admin/prospects${qs({ workspace: f.workspace })}`} className="link self-center text-[13px]">Clear</Link>}
        </div>
      </form>

      <Section
        title={<span className="tabular">{data.total} prospect{data.total === 1 ? "" : "s"}</span>}
        description={scope.workspace ? <>Showing {scope.workspace.name} {scope.workspace.is_sample && <SampleBadge />}</> : "Showing all client workspaces"}
        bodyClassName="p-0"
      >
        {data.rows.length === 0 ? (
          <div className="px-4">
            <EmptyState
              title={filtersActive ? "No prospects match these filters." : "No prospects yet."}
              action={!filtersActive ? <LinkButton href="/admin/prospects/new" variant="primary">Add the first prospect</LinkButton> : undefined}
            >
              {!filtersActive && "Add prospects one at a time or import a CSV, then group them into a daily batch for the client."}
            </EmptyState>
          </div>
        ) : (
          <ProspectTable rows={data.rows} batches={data.batches} />
        )}
      </Section>
      <Pagination page={page} pageSize={PAGE} total={data.total} hrefFor={(p) => `/admin/prospects${qs(base, { page: String(p) })}`} />
      <p className="mt-3 text-[12px] text-faint">
        <Pill tone="muted">Tip</Pill> Select rows to assign them to a draft batch or mark them internally reviewed.
      </p>
    </>
  );
}

function Select({ name, value, label, opts }: { name: string; value?: string; label: string; opts: { value: string; label: string }[] }) {
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field">
        <option value="">{label}: all</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}
