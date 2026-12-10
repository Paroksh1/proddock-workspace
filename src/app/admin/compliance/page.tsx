import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { getAdminScope } from "@/server/scope";
import { sp } from "@/server/queries";
import { PageHeader, Section, EmptyState, Pill, Notice } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { effectivePolicy } from "@/lib/research/policy";
import { optOutRequests, privacyNoticeDeadlines } from "@/server/compliance";
import { ContactSourceForm, LaunchApprovalForm, ResolveOptOutForm, WithdrawLaunchForm } from "./forms";

export const metadata = { title: "Compliance" };

const DUE_TONE = { overdue: "negative", due_today: "caution", due_soon: "caution", open: "neutral", resolved: "positive", provided: "positive" } as const;
const DUE_LABEL = { overdue: "Overdue", due_today: "Due today", due_soon: "Due within 7 days", open: "Open", resolved: "Resolved", provided: "Provided" } as const;

const PRIVACY_ITEMS: { key: string; label: string; url?: boolean; date?: boolean }[] = [
  { key: "privacy_notice_url", label: "Privacy notice URL", url: true },
  { key: "privacy_notice_published_on", label: "Notice publication date", date: true },
  { key: "sender_identity", label: "Sender identity" },
  { key: "sender_postal_address", label: "Postal address" },
  { key: "opt_out_wording", label: "Opt-out wording" },
  { key: "footer_text_a", label: "Footer text A" },
  { key: "footer_text_b", label: "Footer text B" },
  { key: "footer_text_c", label: "Footer text C" },
];

export default async function CompliancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireStaff();
  const q = await searchParams;
  const scope = await getAdminScope(user, sp(q.workspace));
  const ws = scope.workspaceId ?? undefined;
  const data = await asUser(user.id, async (tx) => {
    const optOuts = await optOutRequests(tx, ws);
    const notices = await privacyNoticeDeadlines(tx, ws);
    const campaigns = await tx<{ id: string; name: string; workspace_id: string; workspace_name: string; settings: Record<string, unknown>; launch_approved_on: string | null;
      launch_approved_by_name: string | null; launch_approval_reference: string | null; block: string | null }[]>`
      select c.id, c.name, c.workspace_id, w.name as workspace_name, c.settings, c.launch_approved_on::text, c.launch_approved_by_name, c.launch_approval_reference,
             app.send_ready_block_reason(c, null) as block
        from campaigns c join workspaces w on w.id = c.workspace_id
       where (${ws ?? null}::uuid is null or c.workspace_id = ${ws ?? null}::uuid)
         and c.settings->'qualification_policy' is not null
         and (coalesce((c.settings->'qualification_policy'->>'official_website_source_only')::boolean, false)
           or coalesce((c.settings->'qualification_policy'->>'require_privacy_footer_config')::boolean, false)
           or coalesce((c.settings->'qualification_policy'->>'require_launch_approval')::boolean, false))
       order by w.name, c.name`;
    const ids = campaigns.map((c) => c.id);
    const contacts = await tx<{ id: string; prospect_id: string; campaign_id: string; organisation_name: string; full_name: string | null; email: string; source_host: string | null;
      email_discovered_on: string | null; privacy_footer_type: string | null; historical_source_approval: string | null; source_problem: string | null }[]>`
      select pc.id, pc.prospect_id, p.campaign_id, p.organisation_name, pc.full_name, pc.email, app.domain_of(pc.email_source_url) as source_host,
             pc.email_discovered_on::text, pc.privacy_footer_type, pc.historical_source_approval,
             app.source_block_reason(p, c.settings->'qualification_policy', pc) as source_problem
        from prospect_contacts pc join prospects p on p.id = pc.prospect_id join campaigns c on c.id = p.campaign_id
       where p.campaign_id = any (${ids}::uuid[]) and p.archived_at is null and pc.email_normalized is not null
       order by p.organisation_name, pc.is_primary desc, pc.sort`;
    return { optOuts, notices, campaigns, contacts };
  });
  const openOptOuts = data.optOuts.filter((o) => o.due_state !== "resolved");
  return (
    <>
      <PageHeader title="Compliance"
        description="Opt-out requests and their two-business-day response deadline, privacy-notice deadlines for retained contact data, contact sources and campaign launch approval. Every block shown here is enforced in the database." />
      {openOptOuts.some((o) => o.due_state === "overdue") && <Notice tone="negative" className="mb-4" title="An opt-out response is overdue.">Handle it and mark it resolved below.</Notice>}

      <Section title="Opt-out requests" description="Recorded as suppressions on the client's exclusion list, from a recorded unsubscribe response or added manually there. Outreach is blocked as soon as they are recorded."
        actions={scope.workspaceId && <a className="text-[13px] underline" href={`/api/export/suppressions?workspace=${scope.workspaceId}`}>Export suppression list (CSV)</a>}
        bodyClassName="p-0" className="mb-5">
        {data.optOuts.length === 0 ? <div className="px-4"><EmptyState title="No opt-out requests recorded." /></div> : (
          <ul className="divide-y divide-line">{data.optOuts.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]">
              <div className="min-w-0">
                <div className="font-medium">{o.organisation ?? o.domain_or_email} <span className="font-normal text-mute">· {o.workspace_name} · {o.level === "contact" ? "one address" : "whole organisation"}</span></div>
                <div className="text-mute">Received {formatDate(o.requested_on)}{o.request_channel ? ` via ${o.request_channel}` : ""} · response due {formatDate(o.response_due_on)}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={DUE_TONE[o.due_state]}>{DUE_LABEL[o.due_state]}</Pill>
                {o.due_state !== "resolved" && <ResolveOptOutForm id={o.id} />}
              </div>
            </li>
          ))}</ul>
        )}
        {!scope.workspaceId && <p className="px-4 pb-3 text-[12.5px] text-mute">Choose a client in the workspace selector to export its suppression list.</p>}
      </Section>

      <Section title="Privacy notice deadlines (Article 14)" description="Retained addresses in campaigns that use the official-website source rule, whose privacy information has not yet been provided. The ordinary deadline is one month from collection, or earlier at first communication."
        bodyClassName="p-0" className="mb-5">
        {data.notices.length === 0 ? <div className="px-4"><EmptyState title="No open privacy-notice deadlines." /></div> : (
          <table className="w-full text-[13px]">
            <thead className="text-left text-[12px] text-mute"><tr><th className="px-4 py-2">Organisation</th><th className="px-2 py-2">Contact</th><th className="px-2 py-2">Collected</th><th className="px-2 py-2">Notice due</th><th className="px-2 py-2">Footer</th><th className="px-4 py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-line">{data.notices.map((n) => (
              <tr key={n.contact_id}><td className="px-4 py-2"><Link className="hover:underline" href={`/admin/prospects/${n.prospect_id}`}>{n.organisation_name}</Link></td>
                <td className="px-2 py-2">{n.full_name ?? n.email}</td><td className="px-2 py-2">{formatDate(n.collected_on)}</td><td className="px-2 py-2">{formatDate(n.notice_due_on)}</td>
                <td className="px-2 py-2">{n.privacy_footer_type ?? "—"}</td><td className="px-4 py-2"><Pill tone={DUE_TONE[n.notice_status]}>{DUE_LABEL[n.notice_status]}</Pill></td></tr>
            ))}</tbody>
          </table>
        )}
      </Section>

      {data.campaigns.length === 0 ? (
        <Section title="Campaign send-readiness"><EmptyState title="No campaign uses the source, privacy-notice or launch-approval controls." /></Section>
      ) : data.campaigns.map((c) => {
        const pol = effectivePolicy(c.settings);
        const contacts = data.contacts.filter((x) => x.campaign_id === c.id);
        return (
          <Section key={c.id} className="mb-5" title={`${c.workspace_name} · ${c.name}`}
            description={c.block ? `Not ready to send: ${c.block}` : "Campaign-level conditions are met. Each address is still checked individually."}>
            <div className="space-y-4 text-[13px]">
              {pol?.require_privacy_footer_config && (
                <div><div className="mb-1 font-medium">Privacy footer configuration</div>
                  <div className="flex flex-wrap gap-1.5">{PRIVACY_ITEMS.map((it) => {
                    const v = typeof c.settings[it.key] === "string" ? (c.settings[it.key] as string).trim() : "";
                    const ok = it.url ? /^https?:\/\/\S+$/i.test(v) : it.date ? /^\d{4}-\d{2}-\d{2}$/.test(v) : !!v;
                    return <Pill key={it.key} tone={ok ? "positive" : "negative"}>{it.label}: {ok ? "set" : "missing"}</Pill>;
                  })}</div>
                  <p className="hint mt-1">Edited under the campaign&apos;s Outreach approach settings. The privacy notice URL is entered only once the client has published it.</p></div>
              )}
              {pol?.require_launch_approval && (
                <div><div className="mb-1 font-medium">Written client launch approval</div>
                  {c.launch_approved_on ? (
                    <div className="space-y-2"><p>Recorded: {c.launch_approved_by_name}, {formatDate(c.launch_approved_on)}. {c.launch_approval_reference}</p>
                      {user.isSuperAdmin && <WithdrawLaunchForm campaignId={c.id} />}</div>
                  ) : (
                    <div className="space-y-2"><Pill tone="negative">Not recorded: nothing in this campaign can be marked ready to send</Pill>
                      {user.isSuperAdmin && <><p className="hint">Record only once the client&apos;s written launch approval has been received and the conditions above are met.</p><LaunchApprovalForm campaignId={c.id} /></>}</div>
                  )}</div>
              )}
              {pol?.official_website_source_only && (
                <div><div className="mb-1 font-medium">Contact sources ({contacts.filter((x) => !x.source_problem).length} of {contacts.length} meet the official-website source rule)</div>
                  <ul className="divide-y divide-line rounded-[6px] border border-line">{contacts.map((x) => (
                    <li key={x.id} className="space-y-2 px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link className="font-medium hover:underline" href={`/admin/prospects/${x.prospect_id}`}>{x.organisation_name}</Link>
                        <span className="text-mute">{x.full_name ?? ""} · source {x.source_host ?? "not recorded"}</span>
                        {x.source_problem ? <Pill tone="negative" title={x.source_problem}>Blocked</Pill> : <Pill tone="positive">Source rule met</Pill>}
                      </div>
                      {x.source_problem && <p className="text-[12.5px] text-neg">{x.source_problem}</p>}
                      <ContactSourceForm contactId={x.id} footerType={x.privacy_footer_type} approval={x.historical_source_approval} collectedOn={x.email_discovered_on} />
                    </li>
                  ))}</ul></div>
              )}
            </div>
          </Section>
        );
      })}
    </>
  );
}
