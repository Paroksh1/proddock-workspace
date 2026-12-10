"use client";
import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { createUserAccount, resetUserPassword, setUserActive, saveMembership, removeMembership } from "@/server/actions/admin";
import { addExclusion, liftExclusion } from "@/server/actions/campaigns";
import type { ActionResult } from "@/lib/action";
import { Button, buttonClass } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { options, EXCLUSION_REASON } from "@/lib/labels";

function PasswordReveal({ result }: { result: ActionResult<{ email: string; password: string }> | null }) {
  const [copied, setCopied] = useState(false);
  if (!result?.ok || !result.data) return null;
  return (
    <div className="mt-3 rounded-[6px] border border-[#c7dfd0] bg-pos-soft px-3 py-2.5 text-[13px] text-pos" role="status">
      <p className="font-medium">Temporary password for {result.data.email}</p>
      <div className="mt-1.5 flex items-center gap-2">
        <code className="rounded bg-surface px-2 py-1 font-mono text-[13px] text-ink">{result.data.password}</code>
        <button type="button" className={buttonClass("secondary", "sm")} onClick={async () => { await navigator.clipboard.writeText(result.data!.password); setCopied(true); }}>
          {copied ? <Check aria-hidden className="h-3.5 w-3.5" /> : <Copy aria-hidden className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-1.5 text-[12px]">Shown once. Share it privately (not by the same channel as the email address). The person must set a new password at first sign-in.</p>
    </div>
  );
}

export function CreateUserForm({ workspaces, fixedWorkspaceId, defaultRole = "client" }: { workspaces: { id: string; name: string }[]; fixedWorkspaceId?: string; defaultRole?: "client" | "operations" | "super_admin" }) {
  const [role, setRole] = useState(defaultRole);
  const [res, setRes] = useState<ActionResult<{ email: string; password: string }> | null>(null);
  return (
    <div>
      <ActionForm action={async (p, fd) => { const r = await createUserAccount(p, fd); setRes(r); return r; }} resetOnSuccess>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="u-name">Full name</label><input id="u-name" name="fullName" required className="field" /></div>
          <div><label className="label" htmlFor="u-email">Email address</label><input id="u-email" name="email" type="email" required className="field" autoComplete="off" /></div>
          <div><label className="label" htmlFor="u-title">Job title</label><input id="u-title" name="title" className="field" /></div>
          <div>
            <label className="label" htmlFor="u-role">Account type</label>
            <select id="u-role" name="globalRole" value={role} onChange={(e) => setRole(e.target.value as typeof role)} className="field">
              <option value="client">Client user</option>
              <option value="operations">ProdDock operations</option>
              <option value="super_admin">ProdDock super admin</option>
            </select>
          </div>
          {role !== "super_admin" && (
            <>
              {fixedWorkspaceId ? <input type="hidden" name="workspaceId" value={fixedWorkspaceId} /> : (
                <div>
                  <label className="label" htmlFor="u-ws">Workspace</label>
                  <select id="u-ws" name="workspaceId" className="field" required={role === "client"}>
                    <option value="">{role === "client" ? "Choose…" : "None yet"}</option>
                    {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="label" htmlFor="u-mrole">Workspace role</label>
                <select id="u-mrole" name="memberRole" className="field" key={role}>
                  {role === "client" ? (
                    <><option value="client_reviewer">Client reviewer (can decide)</option><option value="client_viewer">Client viewer (read only)</option></>
                  ) : (
                    <><option value="operations">Operations</option><option value="">No workspace access yet</option></>
                  )}
                </select>
              </div>
              {role === "operations" && (
                <div className="flex flex-col gap-1.5 text-[13px] sm:col-span-2">
                  <label className="inline-flex items-center gap-2"><input type="checkbox" name="canPublish" /> Can publish batches, revisions and reports</label>
                  <label className="inline-flex items-center gap-2"><input type="checkbox" name="canDelete" /> Can archive records</label>
                </div>
              )}
            </>
          )}
        </div>
        <div className="mt-3"><SubmitButton>Create account</SubmitButton></div>
      </ActionForm>
      <PasswordReveal result={res} />
    </div>
  );
}

export function ResetPasswordButton({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<ActionResult<{ email: string; password: string }> | null>(null);
  return (
    <>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => { setRes(null); setOpen(true); }}>Reset password</button>
      <Modal open={open} onOpenChange={setOpen} title={`Reset password for ${name}?`} description="Their current password stops working immediately and they must choose a new one at sign-in.">
        {!res?.ok ? (
          <ActionForm action={async (p, fd) => { const r = await resetUserPassword(p, fd); setRes(r); return r; }}>
            <input type="hidden" name="userId" value={userId} />
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><SubmitButton variant="danger">Reset password</SubmitButton></div>
          </ActionForm>
        ) : <PasswordReveal result={res} />}
      </Modal>
    </>
  );
}

export function ActiveToggle({ userId, active }: { userId: string; active: boolean }) {
  return (
    <ActionForm action={setUserActive} showMessage={false}>
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <SubmitButton variant={active ? "ghost" : "secondary"} size="sm">{active ? "Deactivate" : "Reactivate"}</SubmitButton>
    </ActionForm>
  );
}

export function MembershipForm({ workspaceId, people }: { workspaceId: string; people: { id: string; full_name: string; email: string; global_role: string }[] }) {
  const [uid, setUid] = useState("");
  const person = people.find((p) => p.id === uid);
  const staff = person && person.global_role !== "client";
  return (
    <ActionForm action={saveMembership} resetOnSuccess>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="m-user">Person</label>
          <select id="m-user" name="userId" value={uid} onChange={(e) => setUid(e.target.value)} className="field" required>
            <option value="">Choose an existing account…</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name} · {p.email}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="m-role">Role</label>
          <select id="m-role" name="role" className="field" key={String(staff)}>
            {staff ? <option value="operations">Operations</option> : <><option value="client_reviewer">Client reviewer</option><option value="client_viewer">Client viewer</option></>}
          </select>
        </div>
        <SubmitButton>Grant access</SubmitButton>
      </div>
      {staff && (
        <div className="mt-2 flex flex-wrap gap-4 text-[13px]">
          <label className="inline-flex items-center gap-2"><input type="checkbox" name="canPublish" /> Can publish</label>
          <label className="inline-flex items-center gap-2"><input type="checkbox" name="canDelete" /> Can archive</label>
        </div>
      )}
    </ActionForm>
  );
}

export function MemberPermissionForm({ workspaceId, userId, role, canPublish, canDelete }: { workspaceId: string; userId: string; role: string; canPublish: boolean; canDelete: boolean }) {
  return (
    <ActionForm action={saveMembership} showMessage={false} className="flex flex-wrap items-center gap-2 text-[12.5px]">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <input type="hidden" name="userId" value={userId} />
      <select name="role" defaultValue={role} className="field h-7 w-auto py-0 text-[12.5px]" aria-label="Role">
        {role === "operations" ? <option value="operations">Operations</option> : <><option value="client_reviewer">Client reviewer</option><option value="client_viewer">Client viewer</option></>}
      </select>
      {role === "operations" && (
        <>
          <label className="inline-flex items-center gap-1"><input type="checkbox" name="canPublish" defaultChecked={canPublish} /> Publish</label>
          <label className="inline-flex items-center gap-1"><input type="checkbox" name="canDelete" defaultChecked={canDelete} /> Archive</label>
        </>
      )}
      <SubmitButton size="sm" variant="secondary">Update</SubmitButton>
    </ActionForm>
  );
}

export function RemoveMemberButton({ workspaceId, userId, name }: { workspaceId: string; userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setOpen(true)}>Remove access</button>
      <Modal open={open} onOpenChange={setOpen} title={`Remove ${name} from this workspace?`} description="They lose access immediately. Their past decisions and comments are kept.">
        <ActionForm action={removeMembership} onSuccess={() => setOpen(false)}>
          <input type="hidden" name="workspaceId" value={workspaceId} /><input type="hidden" name="userId" value={userId} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><SubmitButton variant="danger">Remove access</SubmitButton></div>
        </ActionForm>
      </Modal>
    </>
  );
}

export function ExclusionForm({ workspaceId, campaigns }: { workspaceId: string; campaigns: { id: string; name: string }[] }) {
  return (
    <ActionForm action={addExclusion} resetOnSuccess>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label className="label" htmlFor="x-org">Organisation</label><input id="x-org" name="organisation" className="field" /></div>
        <div><label className="label" htmlFor="x-dom">Domain or email</label><input id="x-dom" name="domainOrEmail" className="field" placeholder="example.com" /></div>
        <div><label className="label" htmlFor="x-reason">Reason</label>
          <select id="x-reason" name="reason" className="field">{options(EXCLUSION_REASON).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
        <div><label className="label" htmlFor="x-level">Level</label>
          <select id="x-level" name="level" className="field"><option value="organisation">Organisation (name, website domain or email domain)</option><option value="contact">One contact address only</option></select>
          <p className="hint">Opt-outs, hard bounces and complaints become suppressions: imports can never clear them.</p></div>
        <div><label className="label" htmlFor="x-scope">Applies to</label>
          <select id="x-scope" name="campaignId" className="field"><option value="">All campaigns in this workspace</option>{campaigns.map((c) => <option key={c.id} value={c.id}>Only {c.name}</option>)}</select></div>
        <div><label className="label" htmlFor="x-rev">Revisit on</label><input id="x-rev" name="revisitOn" type="date" className="field" /></div>
        <div><label className="label" htmlFor="x-notes">Notes</label><input id="x-notes" name="notes" className="field" /></div>
        <div><label className="label" htmlFor="x-req">Opt-out received on</label><input id="x-req" name="requestedOn" type="date" className="field" />
          <p className="hint">For opt-outs, hard bounces and complaints. Defaults to today. The response is due two business days later.</p></div>
        <div><label className="label" htmlFor="x-chan">Received through</label><input id="x-chan" name="requestChannel" className="field" placeholder="e.g. Reply to the outreach mailbox" /></div>
      </div>
      <p className="hint mt-2">Opt-outs, hard bounces and complaints apply to every campaign of this client. They take effect immediately: matching prospects are paused, follow-ups cleared, unsent drafts withdrawn and scheduled sends cancelled.</p>
      <div className="mt-3"><SubmitButton>Add exclusion</SubmitButton></div>
    </ActionForm>
  );
}

export function LiftExclusionButton({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setOpen(true)}>Lift</button>
      <Modal open={open} onOpenChange={setOpen} title={`Lift the exclusion for ${label}?`} description="Outreach will no longer be blocked by this entry. The record and reason stay in the history.">
        <ActionForm action={liftExclusion} onSuccess={() => setOpen(false)}>
          <input type="hidden" name="id" value={id} />
          <label className="label" htmlFor={`lift-${id}`}>Reason</label>
          <input id={`lift-${id}`} name="reason" required className="field" />
          <div className="mt-3 flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><SubmitButton variant="danger">Lift exclusion</SubmitButton></div>
        </ActionForm>
      </Modal>
    </>
  );
}
