"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { saveCampaign } from "@/server/actions/campaigns";
import { SETTING_GROUPS, SETTING_FIELDS, WEEK_DAYS, type CampaignSettings } from "@/lib/campaign-fields";
import { effectivePolicy } from "@/lib/research/policy";
import { PolicyFields } from "./policy-fields";

export interface CampaignFormValues {
  id?: string;
  lockVersion?: number;
  workspaceId: string;
  name: string;
  objective: string;
  status: string;
  approvalRequired: boolean;
  messageApprovalRequired: boolean;
  startDate: string;
  endDate: string;
  assignedStaffId: string;
  clientContactName: string;
  settings: CampaignSettings;
  /** When duplicating: the campaign whose current scorecard is copied on create. */
  copyScorecardFrom?: string;
}

/** The few settings asked for up front. Everything else sits under "Advanced settings". */
const QUICK_KEYS = ["target_regions", "target_org_types", "daily_research_target", "client_timezone"];

export function CampaignForm({ initial, workspaces, staff }: { initial: CampaignFormValues; workspaces: { id: string; name: string }[]; staff: { id: string; full_name: string }[] }) {
  const s = initial.settings;
  const val = (k: string) => {
    const v = s[k];
    if (Array.isArray(v)) return v.join("\n");
    return v === null || v === undefined ? "" : String(v);
  };
  const days = Array.isArray(s.working_days) ? (s.working_days as string[]) : ["Mon", "Tue", "Wed", "Thu", "Fri"];
  return (
    <ActionForm action={saveCampaign} className="space-y-5">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.lockVersion !== undefined && <input type="hidden" name="lockVersion" value={initial.lockVersion} />}
      {initial.copyScorecardFrom && <input type="hidden" name="copyScorecardFrom" value={initial.copyScorecardFrom} />}
      <section className="panel px-5 py-5">
        <h2 className="text-[14px] font-semibold">Campaign</h2>
        <p className="mb-3 text-[12.5px] text-mute"><span className="text-negative">*</span> required. Everything else can be added later.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="c-ws">Client<span className="text-negative"> *</span></label>
            {initial.id ? <><input type="hidden" name="workspaceId" value={initial.workspaceId} /><input id="c-ws" className="field" readOnly value={workspaces.find((w) => w.id === initial.workspaceId)?.name ?? ""} /></> : (
              <select id="c-ws" name="workspaceId" defaultValue={initial.workspaceId} required className="field"><option value="">Choose…</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>)}</div>
          <div><label className="label" htmlFor="c-name">Campaign name<span className="text-negative"> *</span></label><input id="c-name" name="name" defaultValue={initial.name} required className="field" placeholder="e.g. NCR racket-sport facilities, Q1" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="c-obj">Objective</label><textarea id="c-obj" name="objective" rows={2} defaultValue={initial.objective} className="field" placeholder="e.g. Introduce sports-flooring services to developers building clubhouses in Delhi NCR." /></div>
          {SETTING_FIELDS.filter((f) => QUICK_KEYS.includes(f.key)).map((f) => (
            <div key={f.key}>
              <label className="label" htmlFor={`s-${f.key}`}>{f.key === "target_regions" ? "Target market (countries, regions, cities)" : f.label}</label>
              {f.kind === "list"
                ? <textarea id={`s-${f.key}`} name={`s.${f.key}`} rows={2} defaultValue={val(f.key)} className="field" />
                : <input id={`s-${f.key}`} name={`s.${f.key}`} type={f.kind === "number" ? "number" : "text"} step="any" defaultValue={val(f.key)} className="field"
                    placeholder={f.key === "daily_research_target" ? "e.g. 30" : f.key === "client_timezone" ? "Asia/Kolkata" : undefined} />}
              {f.hint && <p className="hint">{f.key === "daily_research_target" ? "Prospects to research per working day. Shown on the Today page." : f.hint}</p>}
            </div>
          ))}
          <div><label className="label" htmlFor="c-appr">Client approval before outreach</label>
            <select id="c-appr" name="approvalRequired" defaultValue={String(initial.approvalRequired)} className="field"><option value="true">Required (recommended)</option><option value="false">Not required — client can still hold or reject</option></select></div>
        </div>
      </section>
      <PolicyFields policy={effectivePolicy(initial.settings as Record<string, unknown>)} isNew={!initial.id} />
      <details className="group" open={Boolean(initial.id)}>
        <summary className="panel cursor-pointer list-none px-5 py-3 text-[14px] font-semibold marker:hidden">
          Advanced settings <span className="font-normal text-mute">— status, owner, dates, outreach approach, exclusions, definitions (optional)</span>
        </summary>
        <div className="mt-5 space-y-5">
          <section className="panel px-5 py-5">
            <h2 className="mb-3 text-[14px] font-semibold">Ownership and dates</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="c-status">Status</label>
                <select id="c-status" name="status" defaultValue={initial.status} className="field"><option value="draft">Draft (hidden from client)</option><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="archived">Archived</option></select></div>
              <div><label className="label" htmlFor="c-owner">Assigned ProdDock team member</label>
                <select id="c-owner" name="assignedStaffId" defaultValue={initial.assignedStaffId} className="field"><option value="">Unassigned</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
              <div><label className="label" htmlFor="c-start">Start date</label><input id="c-start" name="startDate" type="date" defaultValue={initial.startDate} className="field" /></div>
              <div><label className="label" htmlFor="c-end">End date</label><input id="c-end" name="endDate" type="date" defaultValue={initial.endDate} className="field" /></div>
              <div><label className="label" htmlFor="c-contact">Client point of contact</label><input id="c-contact" name="clientContactName" defaultValue={initial.clientContactName} className="field" /></div>
              <div><label className="label" htmlFor="c-msg">Email draft approval</label>
                <select id="c-msg" name="messageApprovalRequired" defaultValue={String(initial.messageApprovalRequired)} className="field"><option value="false">Not required</option><option value="true">Required before outreach</option></select></div>
            </div>
          </section>
          {SETTING_GROUPS.map((g) => (
            <section key={g.key} className="panel px-5 py-5">
              <h2 className="text-[14px] font-semibold">{g.label}</h2>
              <p className="mb-3 text-[12.5px] text-mute">{g.description}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {SETTING_FIELDS.filter((f) => f.group === g.key && !QUICK_KEYS.includes(f.key)).map((f) => (
                  <div key={f.key} className={f.kind === "textarea" || f.kind === "list" || f.kind === "days" ? "sm:col-span-2" : undefined}>
                    <label className="label" htmlFor={`s-${f.key}`}>{f.label}</label>
                    {f.kind === "days" ? (
                      <fieldset id={`s-${f.key}`} className="flex flex-wrap gap-3 text-[13px]">
                        <legend className="sr-only">{f.label}</legend>
                        {WEEK_DAYS.map((d) => <label key={d} className="inline-flex items-center gap-1.5"><input type="checkbox" name={`s.${f.key}`} value={d} defaultChecked={days.includes(d)} />{d}</label>)}
                      </fieldset>
                    ) : f.kind === "textarea" || f.kind === "list" ? (
                      <textarea id={`s-${f.key}`} name={`s.${f.key}`} rows={3} defaultValue={val(f.key)} className="field" />
                    ) : (
                      <input id={`s-${f.key}`} name={`s.${f.key}`} type={f.kind === "number" ? "number" : "text"} step="any" defaultValue={val(f.key)} className="field" />
                    )}
                    {f.hint && <p className="hint">{f.hint}</p>}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </details>
      <section className="panel sticky bottom-3 flex flex-wrap items-end gap-3 px-5 py-3 shadow-lg">
        {initial.id && <div className="min-w-[260px] flex-1"><label className="label" htmlFor="c-note">Change note (visible in the version history)</label><input id="c-note" name="changeNote" className="field" placeholder="What changed and why" /></div>}
        <SubmitButton>{initial.id ? "Save as new settings version" : "Create campaign"}</SubmitButton>
      </section>
    </ActionForm>
  );
}
