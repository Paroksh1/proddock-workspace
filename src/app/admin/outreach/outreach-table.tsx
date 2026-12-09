"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { MessageSquarePlus } from "lucide-react";
import { Status, Pill, Button, buttonClass, cx, Notice } from "@/components/ui";
import { Modal } from "@/components/client/confirm";
import { QuickResponseForm } from "@/components/admin/quick-response-form";
import { OUTREACH_STATUS, OUTCOME, APPROVAL_STATUS } from "@/lib/labels";
import { formatDate, formatDateTime, toLocalInput, timeAgo } from "@/lib/format";
import { matchMessages, parseMessages, type MatchResult } from "@/lib/outreach-import";
import { bulkRecordOutreach, submitEmailDrafts } from "@/server/actions/outreach";

export interface OutreachRow {
  id: string; organisation_name: string; project_name: string | null; outreach_status: string; approval_status: string; outcome: string;
  next_follow_up_on: string | null; follow_up_review_required: boolean; last_activity_at: string; campaign_name: string; workspace_name: string;
  timezone: string; message_approval_required: boolean; today: string; contact: string | null; contact_name: string | null; emails: string[];
  last_sent: string | null; follow_ups: number; draft_status: string | null; draft_subject: string | null; draft_body: string | null; block_reason: string | null;
  verification: string | null; eligibility: string | null; policy: boolean;
}

type Kind = "initial" | "follow_up" | "follow_up_date" | "scheduled" | "delivery_failed" | "paused" | "ready";
const KINDS: { value: Kind; label: string; button: string }[] = [
  { value: "initial", label: "Initial email sent", button: "Record initial outreach" },
  { value: "follow_up", label: "Follow-up sent", button: "Record follow-up" },
  { value: "follow_up_date", label: "Set next follow-up date", button: "Set next follow-up" },
  { value: "scheduled", label: "Scheduled externally", button: "Scheduled externally" },
  { value: "delivery_failed", label: "Delivery failed", button: "Delivery failed" },
  { value: "paused", label: "Pause outreach", button: "Pause" },
  { value: "ready", label: "Mark ready for outreach", button: "Mark ready" },
];
const WITH_MESSAGE: Kind[] = ["initial", "follow_up", "scheduled"];
const CONTACTED = ["initial_sent", "follow_up_pending", "awaiting_response", "response_received", "completed", "delivery_failed", "paused"];

interface Msg { subject: string; body: string; source: "draft" | "edited" | "imported" | "none" }

export function OutreachTable({ rows, view }: { rows: OutreachRow[]; view: string }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<Kind | null>(null);
  const tz = rows[0]?.timezone ?? "UTC";
  const [at, setAt] = useState(() => toLocalInput(new Date(), tz));
  const [next, setNext] = useState("");
  const [sender, setSender] = useState("");
  const [followNo, setFollowNo] = useState("");
  const [msgs, setMsgs] = useState<Record<string, Msg>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importErr, setImportErr] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchResult[] | null>(null);
  const [shared, setShared] = useState({ open: false, subject: "", body: "", confirmed: false });
  const [respond, setRespond] = useState<OutreachRow | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string; blocked?: { name: string; reason: string }[] } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const selected = rows.filter((r) => sel.has(r.id));
  const mixedTz = new Set(selected.map((r) => r.timezone)).size > 1;
  const all = sel.size === rows.length && rows.length > 0;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const msgFor = (r: OutreachRow): Msg => msgs[r.id] ?? (r.draft_body ? { subject: r.draft_subject ?? "", body: r.draft_body, source: "draft" } : { subject: "", body: "", source: "none" });
  const setMsg = (id: string, patch: Partial<Msg>, source: Msg["source"] = "edited") =>
    setMsgs((m) => { const r = byId.get(id)!; const cur = m[id] ?? msgFor(r); return { ...m, [id]: { ...cur, ...patch, source } }; });

  const openKind = (k: Kind) => {
    setResult(null);
    setAt(toLocalInput(new Date(), tz));
    setKind(k);
  };

  const runImport = (text: string) => {
    setImportErr(null);
    const parsed = parseMessages(text);
    if (parsed.error) { setImportErr(parsed.error); setMatches(null); return; }
    const res = matchMessages(parsed.messages, rows.map((r) => ({ id: r.id, name: r.organisation_name, emails: r.emails })));
    setMatches(res);
  };
  const applyMatch = (prospectId: string, m: { subject: string | null; body: string | null }) => {
    setMsg(prospectId, { subject: m.subject ?? "", body: m.body ?? "" }, "imported");
    setSel((s) => new Set(s).add(prospectId));
  };
  // Campaigns with email approval: send the matched messages to the client as drafts, without opening each prospect.
  const submitMatched = () =>
    start(async () => {
      const items = (matches ?? []).flatMap((m) => m.status === "matched" && m.message.body
        ? [{ prospectId: m.prospectId, recipientEmail: m.message.email ?? "", subject: m.message.subject ?? "", body: m.message.body }] : []);
      const r = await submitEmailDrafts({ items });
      const failed = r.data?.failed.map((f) => ({ name: byId.get(f.prospectId)?.organisation_name ?? f.prospectId, reason: f.reason }));
      setResult({ ok: r.ok, text: (r.ok ? r.message : r.error) ?? "", blocked: failed });
      if (r.ok) { setImportOpen(false); router.refresh(); }
    });
  const applyAllMatched = () => {
    for (const r of matches ?? []) if (r.status === "matched") applyMatch(r.prospectId, r.message);
    setImportOpen(false);
  };

  const missingBody = kind && (kind === "initial" || kind === "follow_up") ? selected.filter((r) => !msgFor(r).body.trim()).length : 0;
  const submit = () =>
    start(async () => {
      const k = kind!;
      const r = await bulkRecordOutreach({
        prospectIds: [...sel], kind: k, occurredAt: at, senderEmail: sender, nextFollowUpOn: next, followUpNumber: followNo,
        rows: WITH_MESSAGE.includes(k) ? selected.map((x) => { const m = msgFor(x); return { prospectId: x.id, subject: m.subject, body: m.body }; }) : undefined,
        confirmed: true,
      });
      setResult({ ok: r.ok, text: (r.ok ? r.message : r.error) ?? "", blocked: r.data?.blocked });
      if (r.ok) { setKind(null); setSel(new Set()); setMsgs({}); router.refresh(); }
    });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[13px]">
        <span className="tabular font-medium">{sel.size ? `${sel.size} selected` : "Select prospects, then:"}</span>
        {KINDS.map((k) => (
          <Button key={k.value} size="sm" variant={k.value === (view === "followups" ? "follow_up" : "initial") ? "primary" : "secondary"} disabled={sel.size === 0} onClick={() => openKind(k.value)}>{k.button}</Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => { setImportErr(null); setMatches(null); setImportOpen(true); }}>Import messages (JSON/CSV)</Button>
        {sel.size > 0 && <button className={buttonClass("ghost", "sm", "ml-auto")} onClick={() => setSel(new Set())}>Clear</button>}
      </div>
      {Object.values(msgs).some((m) => m.source === "imported") && (
        <p className="border-b border-line px-4 py-1.5 text-[12.5px] text-mute">{Object.values(msgs).filter((m) => m.source === "imported").length} imported message(s) ready. They are used when you record outreach for those prospects.</p>
      )}
      {result && (
        <div role={result.ok ? "status" : "alert"} className={cx("border-b border-line px-4 py-2 text-[13px]", result.ok ? "bg-pos-soft text-pos" : "bg-neg-soft text-neg")}>
          {result.text}
          {result.blocked && result.blocked.length > 0 && <ul className="mt-1 list-disc pl-5 text-caution">{result.blocked.map((b) => <li key={b.name}>{b.name}: {b.reason}</li>)}</ul>}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead><tr>
            <th className="w-8"><input type="checkbox" aria-label="Select all" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
            <th>Prospect</th><th>Contact</th><th>Outreach</th><th>Last sent</th><th>Next follow-up</th><th>Message</th><th className="sr-only">Actions</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const m = msgs[r.id];
              return (
                <tr key={r.id} className={cx(sel.has(r.id) && "bg-paper-2/60")}>
                  <td><input type="checkbox" aria-label={`Select ${r.organisation_name}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="min-w-[200px]"><Link href={`/admin/outreach/${r.id}`} className="font-medium hover:underline">{r.organisation_name}</Link>
                    <span className="block text-[12px] text-mute">{r.workspace_name} · {r.campaign_name}</span>
                    {r.block_reason && <span className="mt-0.5 block text-[12px] text-caution">{r.block_reason}</span>}
                    {r.follow_up_review_required && <Pill tone="accent">Reply to review</Pill>}</td>
                  <td className="max-w-[240px] text-[12.5px]"><span className="block truncate">{r.contact ?? <span className="text-faint">No contact</span>}</span>
                    {r.policy && <span className="block truncate text-[11.5px] text-mute" title="Latest external verification · eligibility assessment for the primary address">
                      {r.verification ? `Verified: ${r.verification.replace(/_/g, " ")}` : "Verification not documented"} · {r.eligibility ? `Eligibility: ${r.eligibility.replace(/_/g, " ")}` : "eligibility not recorded"}</span>}</td>
                  <td><Status map={OUTREACH_STATUS} value={r.outreach_status} />{r.outcome !== "not_established" && <span className="block"><Status map={OUTCOME} value={r.outcome} /></span>}
                    {r.approval_status !== "approved" && <span className="block text-[12px] text-mute"><Status map={APPROVAL_STATUS} value={r.approval_status} /></span>}</td>
                  <td className="whitespace-nowrap text-[12.5px]">{r.last_sent ? <>{formatDateTime(r.last_sent, r.timezone)}<span className="block text-faint">{r.follow_ups ? `${r.follow_ups} follow-up${r.follow_ups === 1 ? "" : "s"}` : "initial only"}</span></> : "—"}</td>
                  <td className={cx("whitespace-nowrap text-[12.5px]", r.next_follow_up_on && r.next_follow_up_on <= r.today && "font-medium text-accent-ink")}>
                    {r.next_follow_up_on ? formatDate(r.next_follow_up_on) : "—"}{r.next_follow_up_on && r.next_follow_up_on < r.today && <span className="block text-[11.5px]">overdue</span>}</td>
                  <td className="max-w-[200px] text-[12.5px]">
                    {m?.source === "imported" ? <Pill tone="accent">Imported</Pill> : r.draft_status ? <span>{r.draft_status.replace(/_/g, " ")} draft</span> : <span className="text-faint">none</span>}
                    {(m?.subject || r.draft_subject) && <span className="block truncate text-faint">{m?.subject || r.draft_subject}</span>}
                    {r.message_approval_required && <span className="block text-[11.5px] text-faint">approval required</span>}</td>
                  <td className="text-right">
                    {CONTACTED.includes(r.outreach_status) && (
                      <Button size="sm" variant="ghost" onClick={() => setRespond(r)} title="Record a reply received in the external mailbox"><MessageSquarePlus className="h-3.5 w-3.5" /> Response</Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-2 text-[12px] text-faint">Last activity {rows[0] ? timeAgo(rows[0].last_activity_at) : "—"}. Times are in each workspace&apos;s time zone.</p>

      <Modal open={kind !== null} onOpenChange={(o) => !o && setKind(null)} wide
        title={`${KINDS.find((k) => k.value === kind)?.label ?? ""}: ${sel.size} prospect${sel.size === 1 ? "" : "s"}`}
        description="Records what happened in the external mailbox. Nothing is sent from here.">
        {kind && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-4">
              {kind !== "follow_up_date" && (
                <div className="sm:col-span-2"><label className="label" htmlFor="bk-at">{kind === "scheduled" ? "Scheduled for" : "Actual date and time"} ({tz})<span className="text-negative"> *</span></label>
                  <input id="bk-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="field" /></div>
              )}
              {(kind === "initial" || kind === "follow_up") && (
                <div className="sm:col-span-2"><label className="label" htmlFor="bk-sender">Sender email (optional)</label><input id="bk-sender" type="email" value={sender} onChange={(e) => setSender(e.target.value)} className="field" placeholder="the approved mailbox" /></div>
              )}
              {kind === "follow_up" && (
                <div><label className="label" htmlFor="bk-no">Follow-up number</label><input id="bk-no" type="number" min={1} max={20} value={followNo} onChange={(e) => setFollowNo(e.target.value)} className="field" placeholder="auto" />
                  <p className="hint">Blank counts from history.</p></div>
              )}
              {(kind === "initial" || kind === "follow_up" || kind === "follow_up_date") && (
                <div><label className="label" htmlFor="bk-next">Next follow-up{kind === "follow_up_date" && <span className="text-negative"> *</span>}</label><input id="bk-next" type="date" value={next} onChange={(e) => setNext(e.target.value)} className="field" /></div>
              )}
            </div>
            {mixedTz && <p className="text-[12.5px] text-caution">The selection spans different time zones; the time is read in each prospect&apos;s own workspace zone.</p>}

            {WITH_MESSAGE.includes(kind) ? (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-[13px] font-medium">Message sent to each prospect</p>
                  <button type="button" className="text-[12.5px] underline" onClick={() => setShared((s) => ({ ...s, open: !s.open }))}>{shared.open ? "Close" : "Same text for all…"}</button>
                </div>
                {shared.open && (
                  <div className="mb-2 space-y-2 rounded-[6px] border border-line p-3">
                    <input className="field" placeholder="Subject" value={shared.subject} onChange={(e) => setShared((s) => ({ ...s, subject: e.target.value }))} aria-label="Shared subject" />
                    <textarea className="field min-h-[80px]" placeholder="Body" value={shared.body} onChange={(e) => setShared((s) => ({ ...s, body: e.target.value }))} aria-label="Shared body" />
                    <label className="flex items-start gap-2 text-[12.5px]"><input type="checkbox" checked={shared.confirmed} onChange={(e) => setShared((s) => ({ ...s, confirmed: e.target.checked }))} className="mt-0.5" />
                      <span>This exact text was sent to every selected prospect. It replaces their individual messages below.</span></label>
                    <Button size="sm" disabled={!shared.confirmed || !shared.body.trim()} onClick={() => {
                      for (const r of selected) setMsg(r.id, { subject: shared.subject, body: shared.body });
                      setShared({ open: false, subject: "", body: "", confirmed: false });
                    }}>Apply to {selected.length}</Button>
                  </div>
                )}
                <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                  {selected.map((r) => {
                    const m = msgFor(r);
                    return (
                      <div key={r.id} className={cx("rounded-[6px] border px-3 py-2", r.block_reason ? "border-caution/50" : "border-line")}>
                        <p className="text-[12.5px]"><span className="font-medium">{r.organisation_name}</span> <span className="text-mute">· {r.contact ?? "no contact"}</span>
                          <span className="ml-1 text-faint">({m.source === "draft" ? "saved draft" : m.source === "imported" ? "imported" : m.source === "edited" ? "edited" : "no message yet"})</span>
                          {r.block_reason && <span className="block text-caution">Will be skipped: {r.block_reason}</span>}</p>
                        <input className="field mt-1 !h-8 text-[13px]" placeholder="Subject" value={m.subject} onChange={(e) => setMsg(r.id, { subject: e.target.value })} aria-label={`Subject for ${r.organisation_name}`} />
                        <textarea className="field mt-1 min-h-[64px] text-[13px]" placeholder="Paste the email exactly as sent" value={m.body} onChange={(e) => setMsg(r.id, { body: e.target.value })} aria-label={`Body for ${r.organisation_name}`} />
                      </div>
                    );
                  })}
                </div>
                {missingBody > 0 && <p className="mt-1 text-[12.5px] text-caution">{missingBody} without a message body will be recorded without one. Nothing is filled in for you.</p>}
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto rounded-[6px] border border-line px-3 py-2 text-[12.5px]">
                {selected.map((r) => <p key={r.id}>{r.organisation_name} <span className="text-mute">· {r.contact ?? "no contact"}</span>{r.block_reason && kind !== "paused" && kind !== "follow_up_date" && <span className="text-caution"> · will be skipped: {r.block_reason}</span>}</p>)}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setKind(null)}>Cancel</Button>
              <Button variant="primary" disabled={pending || (kind !== "follow_up_date" && !at) || (kind === "follow_up_date" && !next)} onClick={submit}>
                {pending ? "Recording…" : `Record for ${sel.size}`}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={importOpen} onOpenChange={setImportOpen} wide title="Import messages"
        description="Match messages you wrote elsewhere to prospects in this list. Matching uses the prospect ID, then a recorded contact email, then the organisation name.">
        <div className="space-y-3 text-[13px]">
          <p className="text-mute">JSON: <code>[{"{"}&quot;prospect_id&quot;, &quot;organisation&quot;, &quot;email&quot;, &quot;subject&quot;, &quot;body&quot;{"}"}]</code>. CSV: the same column names. Only prospects in the current view and filter can be matched.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" accept=".json,.csv,.txt,application/json,text/csv" aria-label="Message file" className="text-[12.5px]"
              onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 2_000_000) { setImportErr("The file is larger than 2 MB."); return; } const t = await f.text(); setImportText(t); runImport(t); }} />
          </div>
          <textarea className="field min-h-[110px] font-mono text-[12px]" placeholder="…or paste JSON or CSV here" value={importText} onChange={(e) => setImportText(e.target.value)} aria-label="Messages to import" />
          <div className="flex gap-2"><Button size="sm" onClick={() => runImport(importText)} disabled={!importText.trim()}>Match</Button></div>
          {importErr && <Notice tone="negative">{importErr}</Notice>}
          {matches && (
            <div className="space-y-2">
              <p><strong>{matches.filter((m) => m.status === "matched").length}</strong> matched · <strong>{matches.filter((m) => m.status === "ambiguous").length}</strong> need a choice · <strong>{matches.filter((m) => m.status === "unmatched").length}</strong> not matched</p>
              <div className="max-h-[40vh] overflow-y-auto rounded-[6px] border border-line">
                <table className="data-table">
                  <thead><tr><th>#</th><th>Message</th><th>Prospect</th></tr></thead>
                  <tbody>
                    {matches.map((m) => (
                      <tr key={m.message.line}>
                        <td className="text-faint">{m.message.line}</td>
                        <td className="max-w-[260px]"><span className="block truncate">{m.message.organisation ?? m.message.email ?? m.message.prospectId ?? "—"}</span><span className="block truncate text-faint">{m.message.subject ?? "(no subject)"}</span></td>
                        <td>
                          {m.status === "matched" ? <span className="text-pos">{byId.get(m.prospectId)?.organisation_name} <span className="text-faint">by {m.by}</span></span> : (
                            <div>
                              <span className="block text-[12px] text-caution">{m.reason}</span>
                              <select className="field mt-1 !h-8 text-[12.5px]" defaultValue="" aria-label={`Choose the prospect for message ${m.message.line}`}
                                onChange={(e) => { if (e.target.value) { applyMatch(e.target.value, m.message); setMatches((list) => list!.map((x) => x.message.line === m.message.line ? { message: x.message, status: "matched", prospectId: e.target.value, by: "id" } : x)); } }}>
                                <option value="">Choose the prospect…</option>
                                {(m.status === "ambiguous" ? m.candidates.map((id) => byId.get(id)!).filter(Boolean) : rows).map((r) => <option key={r.id} value={r.id}>{r.organisation_name}{r.contact ? ` · ${r.contact}` : ""}</option>)}
                              </select>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setImportOpen(false)}>Close</Button>
                {rows.some((r) => r.message_approval_required) && (
                  <Button disabled={pending || !matches.some((m) => m.status === "matched")} onClick={submitMatched}>{pending ? "Submitting…" : "Submit matched as drafts for client approval"}</Button>
                )}
                <Button variant="primary" disabled={!matches.some((m) => m.status === "matched")} onClick={applyAllMatched}>Use matched messages and select them</Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal open={!!respond} onOpenChange={(o) => { if (!o) { setRespond(null); router.refresh(); } }} wide title={respond ? `Record a response: ${respond.organisation_name}` : "Record a response"}
        description="A reply received in the external mailbox. Recorded history only; nothing is sent.">
        {respond && (
          <QuickResponseForm prospectId={respond.id} onDone={() => { setRespond(null); router.refresh(); }}
            prospects={[{ id: respond.id, name: respond.organisation_name, campaign: respond.campaign_name, contact: respond.contact_name, tz: respond.timezone }]} />
        )}
      </Modal>
    </div>
  );
}
