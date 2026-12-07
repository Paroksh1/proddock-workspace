"use client";
import Link from "next/link";
import { useState } from "react";
import { Copy, Check, Plus, Trash2, KeyRound } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { buttonClass } from "@/components/ui";
import { createClientWorkspace, type NewClientResult } from "@/server/actions/admin";
import type { ActionResult } from "@/lib/action";

const ZONES = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Toronto", "Australia/Sydney"];

type Row = { key: number; name: string; email: string; password: string; role: "client_reviewer" | "client_viewer" };
let nextKey = 1;
const emptyRow = (): Row => ({ key: nextKey++, name: "", email: "", password: "", role: "client_reviewer" });

/** A 16-character password that meets the policy (12+ characters, lower, upper, digit). */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(13));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("") + "Aa7";
}

function CopyButton({ text, label, children = "Copy" }: { text: string; label: string; children?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className={buttonClass("secondary", "sm")} aria-label={label}
      onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
      {copied ? <Check aria-hidden className="h-3.5 w-3.5" /> : <Copy aria-hidden className="h-3.5 w-3.5" />}{copied ? "Copied" : children}
    </button>
  );
}

function Created({ r }: { r: NewClientResult }) {
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const link = `${origin}${r.loginPath}`;
  const all = [`${r.name} portal: ${link}`, ...r.logins.map((l) => `${l.name}: ${l.email} / ${l.password}`)].join("\n");
  return (
    <div className="space-y-4">
      <div className="rounded-[6px] border border-[#c7dfd0] bg-pos-soft px-4 py-3 text-[13px] text-pos">
        <p className="font-medium">{r.name} is ready. The portal is private: only the people below can open it.</p>
      </div>
      <div>
        <p className="label">Client portal link</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <code className="rounded bg-surface-2 px-2 py-1 font-mono text-[13px]">{link}</code>
          <CopyButton text={link} label="Copy portal link" />
        </div>
      </div>
      <div>
        <p className="label">Logins</p>
        <div className="mt-1 overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Email</th><th>Password</th><th>Access</th></tr></thead>
            <tbody>
              {r.logins.map((l) => (
                <tr key={l.email}>
                  <td>{l.name}</td>
                  <td>{l.email}</td>
                  <td><span className="flex items-center gap-2"><code className="font-mono text-[13px]">{l.password}</code><CopyButton text={l.password} label={`Copy password for ${l.email}`} /></span></td>
                  <td>{l.role === "client_reviewer" ? "Reviewer (approves)" : "Viewer (read only)"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint mt-2">
          Shown once: copy them now. Send the link and email by one channel and the password by another (for example email, then WhatsApp).
          {r.mustChange ? " They choose their own password the first time they sign in." : " They keep this password until you reset it."}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={all} label="Copy link and all logins">Copy link and all logins</CopyButton>
        <Link href={`/admin/clients/${r.workspaceId}`} className={buttonClass("primary", "md")}>Open the client workspace</Link>
        <button type="button" className={buttonClass("ghost", "md")} onClick={() => window.location.reload()}>Create another client</button>
      </div>
    </div>
  );
}

export function NewClientForm() {
  const [rows, setRows] = useState<Row[]>(() => [emptyRow()]);
  const [show, setShow] = useState(true);
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <ActionForm action={createClientWorkspace as (p: ActionResult, fd: FormData) => Promise<ActionResult>}>
      {(state) => state.ok && state.data ? <Created r={state.data as NewClientResult} /> : (
        <>
          <h2 className="text-[14px] font-semibold">1. Client</h2>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className="label" htmlFor="n-name">Client organisation name *</label><input id="n-name" name="clientName" required className="field" placeholder="e.g. Acme Sports Tours" /></div>
            <div><label className="label" htmlFor="n-slug">Portal address</label><input id="n-slug" name="slug" className="field" placeholder="e.g. acme (lowercase, hyphens)" /><p className="hint">The portal link becomes /c/acme. Left blank, it is made from the name.</p></div>
            <div><label className="label" htmlFor="n-tz">Client time zone</label>
              <select id="n-tz" name="timezone" className="field" defaultValue="Asia/Kolkata">{ZONES.map((z) => <option key={z}>{z}</option>)}</select>
              <p className="hint">Daily metrics and &ldquo;today&rdquo; are calculated in this zone.</p></div>
            <div><label className="label" htmlFor="n-web">Website</label><input id="n-web" name="website" className="field" /></div>
            <div><label className="label" htmlFor="n-country">Country</label><input id="n-country" name="country" className="field" /></div>
          </div>

          <h2 className="mt-6 text-[14px] font-semibold">2. Who at the client can sign in</h2>
          <p className="hint">Each person gets their own login to this client&apos;s portal only. Type a password, or press Generate.</p>
          <div className="mt-2 space-y-3">
            {rows.map((r, i) => (
              <fieldset key={r.key} className="rounded-[8px] border border-line px-3 py-3">
                <legend className="px-1 text-[12px] text-mute">Person {i + 1}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div><label className="label" htmlFor={`p-name-${r.key}`}>Name *</label>
                    <input id={`p-name-${r.key}`} name="personName" className="field" required value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></div>
                  <div><label className="label" htmlFor={`p-email-${r.key}`}>Email (their login) *</label>
                    <input id={`p-email-${r.key}`} name="personEmail" type="email" className="field" required autoComplete="off" value={r.email} onChange={(e) => set(r.key, { email: e.target.value })} /></div>
                  <div><label className="label" htmlFor={`p-pw-${r.key}`}>Password</label>
                    <div className="flex gap-2">
                      <input id={`p-pw-${r.key}`} name="personPassword" type={show ? "text" : "password"} className="field font-mono" autoComplete="new-password" spellCheck={false}
                        value={r.password} onChange={(e) => set(r.key, { password: e.target.value })} placeholder="Blank = generated for you" />
                      <button type="button" className={buttonClass("secondary", "md")} onClick={() => set(r.key, { password: generatePassword() })}><KeyRound aria-hidden className="h-3.5 w-3.5" />Generate</button>
                    </div>
                    <p className="hint">At least 12 characters with a lower-case letter, a capital and a number.</p></div>
                  <div><label className="label" htmlFor={`p-role-${r.key}`}>Access</label>
                    <select id={`p-role-${r.key}`} name="personRole" className="field" value={r.role} onChange={(e) => set(r.key, { role: e.target.value as Row["role"] })}>
                      <option value="client_reviewer">Reviewer: approves or rejects prospects</option>
                      <option value="client_viewer">Viewer: read only</option>
                    </select></div>
                </div>
                {rows.length > 1 && (
                  <button type="button" className={buttonClass("ghost", "sm", "mt-2")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />Remove person {i + 1}
                  </button>
                )}
              </fieldset>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setRows((rs) => [...rs, emptyRow()])}><Plus aria-hidden className="h-3.5 w-3.5" />Add another person</button>
            <label className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show passwords</label>
          </div>
          <label className="mt-4 flex items-start gap-2 text-[13px]">
            <input type="checkbox" name="mustChange" defaultChecked className="mt-0.5" />
            <span>Ask each person to choose their own password the first time they sign in
              <span className="hint block">Recommended. Untick if they should keep the password you set here.</span></span>
          </label>
          <div className="mt-5"><SubmitButton pendingLabel="Creating…">Create client and logins</SubmitButton></div>
        </>
      )}
    </ActionForm>
  );
}
