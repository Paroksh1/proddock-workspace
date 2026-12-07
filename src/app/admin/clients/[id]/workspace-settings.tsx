"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { updateWorkspace } from "@/server/actions/admin";

export function WorkspaceSettingsForm({ ws }: { ws: { id: string; name: string; timezone: string; clientExportsEnabled: boolean; status: string } }) {
  return (
    <ActionForm action={updateWorkspace}>
      <input type="hidden" name="workspaceId" value={ws.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="w-name">Workspace name</label><input id="w-name" name="name" defaultValue={ws.name} required className="field" /></div>
        <div><label className="label" htmlFor="w-tz">Time zone</label><input id="w-tz" name="timezone" defaultValue={ws.timezone} required className="field" /><p className="hint">IANA name, e.g. Asia/Kolkata.</p></div>
        <div><label className="label" htmlFor="w-exp">Client exports</label>
          <select id="w-exp" name="clientExportsEnabled" defaultValue={String(ws.clientExportsEnabled)} className="field"><option value="false">Disabled</option><option value="true">Enabled (CSV and PDF, without internal data)</option></select></div>
        <div><label className="label" htmlFor="w-status">Status</label>
          <select id="w-status" name="status" defaultValue={ws.status} className="field"><option value="active">Active</option><option value="archived">Archived (client loses access, data kept)</option></select></div>
      </div>
      <div className="mt-4"><SubmitButton>Save settings</SubmitButton></div>
    </ActionForm>
  );
}
