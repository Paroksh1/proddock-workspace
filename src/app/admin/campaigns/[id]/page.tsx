import { notFound } from "next/navigation";
import { requireStaff, getWorkspaceById, listAccessibleWorkspaces } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { loadStaff, loadComments, sp } from "@/server/queries";
import { PageHeader, Section, TabLinks, Notice, StatusPill, Pill, LinkButton, EmptyState, SampleBadge } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { CAMPAIGN_STATUS } from "@/lib/labels";
import { formatDateTime } from "@/lib/format";
import type { CampaignSettings } from "@/lib/campaign-fields";
import { CampaignForm } from "../campaign-form";
import { ContextExport } from "@/components/admin/context-export";
import { effectivePolicy, policyGaps } from "@/lib/research/policy";
import { ScorecardEditor } from "../scorecard-editor";

export const metadata = { title: "Campaign" };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const tab = sp(q.tab) ?? "settings";
  const data = await asUser(user.id, async (tx) => {
    const [c] = await tx<{ id: string; workspace_id: string; name: string; objective: string | null; status: string; approval_required: boolean; message_approval_required: boolean; start_date: string | null; end_date: string | null; assigned_staff_id: string | null; client_contact_name: string | null; settings: CampaignSettings; settings_version: number; lock_version: number; scorecard_template_id: string | null; is_sample: boolean }[]>`
      select id, workspace_id, name, objective, status, approval_required, message_approval_required, start_date, end_date, assigned_staff_id, client_contact_name, settings, settings_version, lock_version, scorecard_template_id, is_sample
      from campaigns where id = ${id}`;
    if (!c) return null;
    const templates = await tx<{ id: string; name: string; version: number; max_score: number; threshold: number; notes: string | null; is_current: boolean; created_at: string; by: string | null; used: number }[]>`
      select t.id, t.name, t.version, t.max_score, t.threshold, t.notes, t.is_current, t.created_at, pr.full_name as by,
        (select count(*) from score_assessments s where s.template_id = t.id and s.is_current)::int as used
      from scorecard_templates t left join profiles pr on pr.id = t.created_by where t.campaign_id = ${id} order by t.version desc`;
    const criteria = c.scorecard_template_id ? await tx<{ label: string; description: string | null; points: number }[]>`
      select label, description, points from scorecard_criteria where template_id = ${c.scorecard_template_id} order by sort` : [];
    const revisions = await tx<{ id: string; version: number; changed_fields: string[]; summary: string | null; changed_at: string; by: string | null }[]>`
      select r.id, r.version, r.changed_fields, r.summary, r.changed_at, pr.full_name as by from campaign_revisions r left join profiles pr on pr.id = r.changed_by
      where r.campaign_id = ${id} order by r.version desc`;
    const staff = await loadStaff(tx, c.workspace_id);
    const comments = await loadComments(tx, "campaign", id);
    return { c, templates, criteria, revisions, staff, comments };
  });
  if (!data) notFound();
  const { c } = data;
  const ws = await getWorkspaceById(user, c.workspace_id);
  const workspaces = await listAccessibleWorkspaces(user.id);
  const current = data.templates.find((t) => t.id === c.scorecard_template_id);
  const policy = effectivePolicy(c.settings as Record<string, unknown>);
  const gaps = policyGaps(policy, !!current || (c.settings as Record<string, unknown>)?.min_qualification_score != null);
  return (
    <>
      <PageHeader crumbs={[{ label: "Campaigns", href: "/admin/campaigns" }, { label: ws.name, href: `/admin/clients/${ws.id}` }, { label: c.name }]}
        title={c.name} meta={<><StatusPill map={CAMPAIGN_STATUS} value={c.status} /><Pill tone="muted">Settings v{c.settings_version}</Pill>{current ? <Pill tone="muted">Scorecard v{current.version}</Pill> : <Pill tone="caution">No scorecard</Pill>}{policy ? <Pill tone="positive">Qualification policy</Pill> : <Pill tone="caution">Policy not adopted</Pill>}{c.is_sample && <SampleBadge />}</>}
        actions={<><LinkButton href={`/c/${ws.slug}/campaign`}>Client view</LinkButton><LinkButton href={`/admin/prospects?campaign=${id}`}>Prospects</LinkButton><LinkButton href={`/admin/campaigns/new?from=${id}`}>Duplicate settings</LinkButton></>} />
      {sp(q.created) && <Notice tone="positive" className="mb-4" title="Campaign created">Set up the scorecard next, so prospects can be scored consistently.</Notice>}
      {gaps.length > 0 && (
        <Notice tone="caution" className="mb-4" title={policy ? "Configuration needs your input" : "Qualification policy not adopted"}>
          <ul className="list-disc pl-4">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          {!policy && <p className="mt-1">Adopt it under Settings → Qualification &amp; Outreach Policy. Existing research and client decisions are kept.</p>}
        </Notice>
      )}
      <Section title="Export research context" description="Give the external research environment this campaign's current requirements, without explaining them again each day." className="mb-4">
        <ContextExport campaignId={id} />
      </Section>
      <TabLinks current={tab} tabs={[
        { key: "settings", label: "Settings", href: `/admin/campaigns/${id}` },
        { key: "scorecard", label: "Scorecard", href: `/admin/campaigns/${id}?tab=scorecard` },
        { key: "history", label: "Version history", count: data.revisions.length, href: `/admin/campaigns/${id}?tab=history` },
        { key: "discussion", label: "Discussion", count: data.comments.filter((t) => !t.root.resolved_at).length, href: `/admin/campaigns/${id}?tab=discussion` },
      ]} />
      {tab === "settings" && (
        <CampaignForm workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} staff={data.staff}
          initial={{ id, lockVersion: c.lock_version, workspaceId: c.workspace_id, name: c.name, objective: c.objective ?? "", status: c.status, approvalRequired: c.approval_required, messageApprovalRequired: c.message_approval_required,
            startDate: c.start_date ?? "", endDate: c.end_date ?? "", assignedStaffId: c.assigned_staff_id ?? "", clientContactName: c.client_contact_name ?? "", settings: c.settings ?? {} }} />
      )}
      {tab === "scorecard" && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Section title={current ? `Edit scorecard (currently version ${current.version})` : "Create the scorecard"} description="Scores are assigned manually by ProdDock. Saving creates a new version; existing scores keep the version they were assessed with.">
            <ScorecardEditor campaignId={id} initial={current ? { name: current.name, threshold: current.threshold, notes: current.notes ?? "", criteria: data.criteria } : null} />
          </Section>
          <Section title="Versions">
            {data.templates.length === 0 ? <EmptyState compact title="No scorecard yet." /> : (
              <ul className="space-y-2 text-[13px]">{data.templates.map((t) => (
                <li key={t.id}><span className="font-medium">v{t.version}</span> {t.is_current && <Pill tone="positive">Current</Pill>}
                  <span className="block text-mute">max {t.max_score}, threshold {t.threshold} · {t.used} current score{t.used === 1 ? "" : "s"}</span>
                  <span className="block text-[12px] text-faint">{formatDateTime(t.created_at, ws.timezone)}{t.by ? ` · ${t.by}` : ""}</span></li>))}</ul>
            )}
          </Section>
        </div>
      )}
      {tab === "history" && (
        <Section title="Settings versions" description="Each save records which fields changed. The client sees the current version and when it changed.">
          {data.revisions.length === 0 ? <EmptyState compact title="No versions recorded." /> : (
            <ol className="space-y-3 text-[13px]">{data.revisions.map((r) => (
              <li key={r.id}><span className="font-medium">Version {r.version}</span> <span className="text-mute">· {formatDateTime(r.changed_at, ws.timezone)}{r.by ? ` · ${r.by}` : ""}</span>
                {r.changed_fields.length > 0 && <span className="block text-ink-2">Changed: {r.changed_fields.join(", ")}</span>}
                {r.summary && <span className="block text-mute">“{r.summary}”</span>}</li>))}</ol>
          )}
        </Section>
      )}
      {tab === "discussion" && (
        <Section title="Discussion">
          <CommentThreads threads={data.comments} workspaceId={c.workspace_id} targetType="campaign" targetId={id} tz={ws.timezone} viewerIsStaff canComment />
        </Section>
      )}
    </>
  );
}
