import Link from "next/link";
import { requireStaff, listAccessibleWorkspaces } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { loadStaff, sp } from "@/server/queries";
import { PageHeader, Notice } from "@/components/ui";
import { PageHelp } from "@/components/page-help";
import type { CampaignSettings } from "@/lib/campaign-fields";
import { CampaignForm, type CampaignFormValues } from "../campaign-form";

export const metadata = { title: "New campaign" };

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const scope = await getAdminScope(user);
  const workspaces = await listAccessibleWorkspaces(user.id);
  const from = sp(q.from);
  const { staff, previous, source } = await asUser(user.id, async (tx) => {
    const staff = await loadStaff(tx);
    const previous = await tx<{ id: string; name: string; workspace_name: string }[]>`
      select c.id, c.name, w.name as workspace_name from campaigns c join workspaces w on w.id = c.workspace_id
      where app.is_workspace_staff(c.workspace_id) and c.archived_at is null order by c.created_at desc limit 100`;
    const [source] = from && /^[0-9a-f-]{36}$/i.test(from)
      ? await tx<{ id: string; workspace_id: string; name: string; objective: string | null; approval_required: boolean; message_approval_required: boolean; client_contact_name: string | null; settings: CampaignSettings; has_scorecard: boolean }[]>`
          select id, workspace_id, name, objective, approval_required, message_approval_required, client_contact_name, settings, scorecard_template_id is not null as has_scorecard
          from campaigns where id = ${from} and app.is_workspace_staff(workspace_id)`
      : [];
    return { staff, previous, source };
  });
  const wanted = sp(q.workspace) ?? source?.workspace_id ?? scope.workspaceId ?? (workspaces.length === 1 ? workspaces[0]!.id : "");
  const initial: CampaignFormValues = source
    ? { workspaceId: wanted, name: `${source.name} (copy)`, objective: source.objective ?? "", status: "active", approvalRequired: source.approval_required,
        messageApprovalRequired: source.message_approval_required, startDate: "", endDate: "", assignedStaffId: user.id,
        clientContactName: source.client_contact_name ?? "", settings: source.settings ?? {}, copyScorecardFrom: source.has_scorecard ? source.id : undefined }
    : { workspaceId: wanted, name: "", objective: "", status: "active", approvalRequired: true, messageApprovalRequired: false, startDate: "", endDate: "", assignedStaffId: user.id, clientContactName: "", settings: {} };
  return (
    <>
      <PageHeader title="New campaign" crumbs={[{ label: "Campaigns", href: "/admin/campaigns" }, { label: "New" }]}
        description="A few essentials now. Advanced settings can be filled in any time; each save is kept as a version." />
      <PageHelp
        purpose="set up the campaign that research, approvals and reports belong to."
        todo="Choose the client, name the campaign, add the target market and daily target. Then add the scorecard on the next screen."
        client="The campaign name, objective and targeting appear on the client's Campaign page once the campaign is active. Draft campaigns are hidden."
        visibility="mixed"
      />
      {previous.length > 0 && (
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          <label className="text-[12.5px]"><span className="label">Start from a previous campaign (optional)</span>
            <select name="from" defaultValue={source?.id ?? ""} className="field !w-auto max-w-[420px]">
              <option value="">Blank campaign</option>
              {previous.map((c) => <option key={c.id} value={c.id}>{c.workspace_name} · {c.name}</option>)}
            </select>
          </label>
          <button className="h-9 rounded-[6px] border border-line px-3 text-[13px] hover:bg-paper-2">Use its settings</button>
          {source && <Link href="/admin/campaigns/new" className="text-[13px] text-mute underline">Clear</Link>}
        </form>
      )}
      {source && (
        <Notice tone="info" className="mb-4" title={`Copying settings from ${source.name}`}>
          Targeting, exclusions, outreach approach, operating rhythm{source.has_scorecard ? " and the current scorecard" : ""} are copied. Prospects, batches, approvals, outreach and reports are not. You can pick a different client below.
        </Notice>
      )}
      <CampaignForm key={source?.id ?? "blank"} workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} staff={staff} initial={initial} />
    </>
  );
}
