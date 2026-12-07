import type { Metadata } from "next";
import Link from "next/link";
import { asUser } from "@/lib/db";
import { portal, portalCampaigns, pickCampaign, sharedComments } from "@/server/portal";
import { PageHeader, Section, EmptyState, StatusPill, DefinitionList, Pill, cx } from "@/components/ui";
import { CommentThreads } from "@/components/client/comments";
import { CAMPAIGN_STATUS } from "@/lib/labels";
import { SETTING_GROUPS, SETTING_FIELDS, displaySetting } from "@/lib/campaign-fields";
import { formatDateTime, formatLongDate } from "@/lib/format";

export const metadata: Metadata = { title: "Campaign Settings" };

export default async function CampaignSettings({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ campaign?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const { user, ws, base, canDecide } = await portal(slug);
  const campaigns = await portalCampaigns(user.id, ws.id);
  const c = pickCampaign(campaigns, sp.campaign);
  if (!c) {
    return (
      <>
        <PageHeader title="Campaign Settings" />
        <Section><EmptyState title="No campaign has been shared with you yet." /></Section>
      </>
    );
  }
  const data = await asUser(user.id, async (tx) => {
    const [tpl] = await tx<{ name: string; version: number; max_score: number; threshold: number; notes: string | null; id: string }[]>`
      select t.id, t.name, t.version, t.max_score, t.threshold, t.notes from campaigns c join scorecard_templates t on t.id = c.scorecard_template_id where c.id = ${c.id}`;
    const criteria = tpl ? await tx<{ label: string; description: string | null; points: number }[]>`select label, description, points from scorecard_criteria where template_id = ${tpl.id} order by sort` : [];
    const history = await tx<{ version: number; changed_fields: string[]; summary: string | null; changed_at: string; name: string | null }[]>`
      select r.version, r.changed_fields, r.summary, r.changed_at, p.full_name as name from campaign_revisions r left join profiles p on p.id = r.changed_by
      where r.campaign_id = ${c.id} order by r.version desc limit 30`;
    const threads = await sharedComments(tx, "campaign", c.id);
    return { tpl, criteria, history, threads };
  });
  const s = c.settings as Record<string, unknown>;
  const fieldLabel = (k: string) => SETTING_FIELDS.find((f) => f.key === k)?.label ?? k.replace(/_/g, " ");

  return (
    <>
      <PageHeader
        title="Campaign Settings"
        description="The operating agreement ProdDock works to. To change anything, leave feedback below: ProdDock updates the settings and the change is recorded in the history."
        meta={
          <>
            <span className="text-[14px] font-semibold">{c.name}</span>
            <StatusPill map={CAMPAIGN_STATUS} value={c.status} />
            <span className="text-[12.5px] text-mute">Version {c.settings_version} · updated {formatDateTime(c.updated_at, ws.timezone)}</span>
          </>
        }
      />
      {campaigns.length > 1 && (
        <nav aria-label="Campaigns" className="mb-4 flex flex-wrap gap-1.5">
          {campaigns.map((x) => (
            <Link key={x.id} href={`${base}/campaign?campaign=${x.id}`} className={cx("rounded-[6px] border px-2.5 py-1 text-[13px]", x.id === c.id ? "border-ink bg-ink text-white" : "border-line bg-surface hover:bg-surface-2")}>{x.name}</Link>
          ))}
        </nav>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <Section title="Campaign">
            <DefinitionList
              items={[
                { label: "Objective", value: c.objective, wide: true },
                { label: "Start date", value: c.start_date ? formatLongDate(c.start_date) : null },
                { label: "End date", value: c.end_date ? formatLongDate(c.end_date) : null },
                { label: "Prospect approval", value: c.approval_required ? "Your approval is required before any outreach" : "Approval not required for this campaign" },
                { label: "Email approval", value: c.message_approval_required ? "You approve each first email before it is sent" : "ProdDock writes emails within the agreed tone" },
                { label: "ProdDock lead", value: c.assigned_staff_name },
                { label: "Your contact", value: c.client_contact_name },
              ]}
            />
          </Section>
          {SETTING_GROUPS.map((g) => {
            const items = SETTING_FIELDS.filter((f) => f.group === g.key).map((f) => ({ label: f.label, value: displaySetting(s[f.key]), wide: f.kind === "textarea" }));
            if (!items.some((i) => i.value)) return null;
            return (
              <Section key={g.key} title={g.label} description={g.description}>
                <DefinitionList items={items} />
              </Section>
            );
          })}
          <Section title="Scoring approach" description="Scores are assigned by ProdDock researchers. A score never approves a prospect on its own.">
            {!data.tpl ? (
              <EmptyState compact title="No scorecard is set for this campaign." />
            ) : (
              <>
                <p className="text-[13.5px]">{data.tpl.name} (version {data.tpl.version}) · maximum {Number(data.tpl.max_score)} · qualification threshold {Number(data.tpl.threshold)}</p>
                {data.tpl.notes && <p className="mt-1 text-[13px] text-mute">{data.tpl.notes}</p>}
                {data.criteria.length > 0 && (
                  <table className="data-table mt-3">
                    <thead><tr><th>Criterion</th><th className="text-right">Points</th></tr></thead>
                    <tbody>
                      {data.criteria.map((k) => (
                        <tr key={k.label}><td>{k.label}{k.description && <span className="block text-[12px] text-mute">{k.description}</span>}</td><td className="tabular text-right">{Number(k.points)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </Section>
        </div>
        <div className="space-y-5">
          <Section title="Feedback on the campaign" description="Shared with ProdDock.">
            <CommentThreads threads={data.threads} workspaceId={ws.id} targetType="campaign" targetId={c.id} tz={ws.timezone} viewerIsStaff={false} canComment={canDecide} emptyText="No feedback yet." />
          </Section>
          <Section title="Change history" bodyClassName="p-0">
            {data.history.length === 0 ? (
              <div className="px-4"><EmptyState compact title="No changes recorded." /></div>
            ) : (
              <ol className="divide-y divide-line">
                {data.history.map((h) => (
                  <li key={h.version} className="px-4 py-2.5 text-[13px]">
                    <p className="flex items-center gap-2"><span className="font-medium">Version {h.version}</span><span className="text-[12px] text-mute">{formatDateTime(h.changed_at, ws.timezone)}</span></p>
                    {h.summary && <p className="mt-0.5">{h.summary}</p>}
                    {h.changed_fields.length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-1">{h.changed_fields.slice(0, 8).map((f) => <Pill key={f} tone="muted">{fieldLabel(f)}</Pill>)}{h.changed_fields.length > 8 && <span className="text-[12px] text-mute">+{h.changed_fields.length - 8} more</span>}</p>
                    )}
                    <p className="mt-0.5 text-[12px] text-mute">{h.name ?? "ProdDock"}</p>
                  </li>
                ))}
              </ol>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
