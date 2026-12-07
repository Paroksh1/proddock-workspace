"use client";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { createClientWorkspace } from "@/server/actions/admin";

const ZONES = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Toronto", "Australia/Sydney"];

export function NewClientForm() {
  return (
    <ActionForm action={createClientWorkspace}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="n-name">Client organisation name</label><input id="n-name" name="clientName" required className="field" /></div>
        <div><label className="label" htmlFor="n-web">Website</label><input id="n-web" name="website" className="field" /></div>
        <div><label className="label" htmlFor="n-country">Country</label><input id="n-country" name="country" className="field" /></div>
        <div><label className="label" htmlFor="n-ws">Workspace name</label><input id="n-ws" name="workspaceName" className="field" placeholder="Defaults to the organisation name" /></div>
        <div><label className="label" htmlFor="n-slug">Portal address</label><input id="n-slug" name="slug" className="field" placeholder="e.g. acme (lowercase, hyphens)" /><p className="hint">Used in the client portal link: /c/acme</p></div>
        <div><label className="label" htmlFor="n-tz">Workspace time zone</label>
          <select id="n-tz" name="timezone" className="field" defaultValue="Asia/Kolkata">{ZONES.map((z) => <option key={z}>{z}</option>)}</select>
          <p className="hint">Daily metrics and &ldquo;today&rdquo; are calculated in this zone.</p></div>
      </div>
      <div className="mt-4"><SubmitButton>Create client workspace</SubmitButton></div>
    </ActionForm>
  );
}
