"use client";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, ChevronRight, ClipboardCopy, Download, FileUp, RotateCcw } from "lucide-react";
import { Button, Notice, Pill, buttonClass, cx } from "@/components/ui";
import {
  applyDefaults, checkProspect, hasErrors, parseResearchJson, type BatchDefaults, type Issue, type ResearchProspect, type TemplateInfo,
} from "@/lib/research/format";
import { parseResearchText } from "@/lib/research/text-parser";
import { TABLE_FIELDS, autoMap, tableToResearch } from "@/lib/research/table-map";
import { RESEARCH_JSON_SCHEMA, EXAMPLE_RESEARCH, claudeInstructions } from "@/lib/research/claude-kit";
import { checkResearch, importResearch, readResearchFile, type ImportResultData, type RowCheck } from "@/server/actions/research-import";

export interface CampaignChoice {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  status: string;
  services: string | null;
  today: string;
  template: TemplateInfo | null;
}
export interface DraftBatch { id: string; title: string; campaign_id: string; research_date: string }

interface Row {
  key: string;
  prospect: ResearchProspect;
  parseIssues: Issue[];
  include: boolean;
  allowFlagged: boolean;
}

type Source = { kind: "json" | "file" | "spreadsheet" | "document"; filename: string | null };

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function download(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function flagsOf(ck: RowCheck | undefined) {
  return { dup: !!ck?.duplicates.length, exc: !!ck?.exclusions.length, before: !!ck?.alreadyImported, same: ck?.sameAsRow ?? null };
}

export function ImportCentre({ campaigns, batches, initialCampaignId }: { campaigns: CampaignChoice[]; batches: DraftBatch[]; initialCampaignId: string | null }) {
  const [campaignId, setCampaignId] = useState(initialCampaignId ?? (campaigns.length === 1 ? campaigns[0]!.id : ""));
  const campaign = campaigns.find((c) => c.id === campaignId) ?? null;
  const [batchChoice, setBatchChoice] = useState<string>("today");
  const [researchDate, setResearchDate] = useState(campaign?.today ?? "");
  const [method, setMethod] = useState<"paste" | "file">("paste");
  const [jsonText, setJsonText] = useState("");
  const [docText, setDocText] = useState<string | null>(null);
  const [table, setTable] = useState<{ headers: string[]; rows: string[][]; mapping: Record<number, string>; truncated: boolean } | null>(null);
  const [source, setSource] = useState<Source>({ kind: "json", filename: null });
  const [fileIssues, setFileIssues] = useState<Issue[]>([]);
  const [defaults, setDefaults] = useState<BatchDefaults>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<RowCheck[] | null>(null);
  const [checkedFor, setCheckedFor] = useState("");
  const [submissionKey, setSubmissionKey] = useState(newKey);
  const [result, setResult] = useState<ImportResultData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [checking, setChecking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const template = campaign?.template ?? null;
  const batchOptions = batches.filter((b) => b.campaign_id === campaignId);
  const effective = useMemo(() => rows.map((r) => applyDefaults(r.prospect, defaults)), [rows, defaults]);
  const issues = useMemo(() => effective.map((p, i) => [...rows[i]!.parseIssues, ...checkProspect(p, template)]), [effective, rows, template]);

  // Server-side checks (duplicates, exclusion list, earlier imports) whenever identity fields change.
  const identity = JSON.stringify([campaignId, effective.map((p) => [p.organisation.name, p.organisation.website, p.opportunity.project_name, p.contacts.map((c) => c.email)])]);
  useEffect(() => {
    if (!campaign || effective.length === 0 || identity === checkedFor) return;
    const t = setTimeout(async () => {
      setChecking(true);
      const res = await checkResearch({ workspaceId: campaign.workspaceId, campaignId: campaign.id, prospects: effective });
      setChecking(false);
      if (res.ok && res.data) {
        setChecks(res.data.checks);
        setCheckedFor(identity);
        // Flagged rows start unselected; the administrator opts them in.
        setRows((rs) => rs.map((r, i) => {
          const f = flagsOf(res.data!.checks[i]);
          return (f.dup || f.exc || f.before || f.same !== null) && !r.allowFlagged ? { ...r, include: false } : r;
        }));
      } else if (!res.ok) setMsg({ ok: false, text: res.error ?? "Could not check for duplicates." });
    }, 450);
    return () => clearTimeout(t);
  }, [identity, checkedFor, campaign, effective]);

  const loadProspects = useCallback((list: ResearchProspect[], rowIssues: Issue[][], fIssues: Issue[], src: Source) => {
    setRows(list.map((p, i) => ({ key: newKey(), prospect: p, parseIssues: rowIssues[i] ?? [], include: true, allowFlagged: false })));
    setFileIssues(fIssues);
    setSource(src);
    setChecks(null);
    setCheckedFor("");
    setResult(null);
    setSubmissionKey(newKey());
    setOpen(null);
  }, []);

  const reset = () => {
    setRows([]);
    setJsonText("");
    setDocText(null);
    setTable(null);
    setFileIssues([]);
    setResult(null);
    setMsg(null);
    setChecks(null);
    setSubmissionKey(newKey());
    if (fileRef.current) fileRef.current.value = "";
  };

  const validateJson = () => {
    setMsg(null);
    const r = parseResearchJson(jsonText);
    if (r.researchDate) setResearchDate(r.researchDate);
    if (r.prospects.length === 0) {
      setFileIssues(r.fileIssues);
      setRows([]);
      return;
    }
    loadProspects(r.prospects, r.rowIssues, r.fileIssues, { kind: "json", filename: null });
  };

  const onFile = (file: File) => {
    setMsg(null);
    const fd = new FormData();
    fd.set("file", file);
    start(async () => {
      const res = await readResearchFile(fd);
      if (!res.ok || !res.data) {
        setMsg({ ok: false, text: res.error ?? "The file could not be read." });
        return;
      }
      const d = res.data;
      setTable(null);
      setDocText(null);
      if (d.kind === "table") {
        setTable({ headers: d.headers!, rows: d.rows!, mapping: autoMap(d.headers!), truncated: !!d.truncated });
        setRows([]);
        setSource({ kind: "spreadsheet", filename: d.filename });
        setFileIssues(d.truncated ? [{ level: "warning", message: "Only the first 500 rows were read." }] : []);
        return;
      }
      if (d.kind === "text") setDocText(d.text ?? "");
      if (d.kind === "json" && d.researchDate) setResearchDate(d.researchDate);
      loadProspects(d.prospects ?? [], d.rowIssues ?? [], d.fileIssues ?? [], { kind: d.kind === "json" ? "file" : "document", filename: d.filename });
    });
  };

  const applyMapping = () => {
    if (!table) return;
    const list = tableToResearch(table.rows, table.mapping);
    const mapped = new Set(Object.values(table.mapping));
    const fIssues: Issue[] = [];
    if (!mapped.has("organisation_name")) fIssues.push({ level: "error", message: "Map a column to Organisation name." });
    const unmapped = table.headers.filter((_, i) => !table.mapping[i]);
    if (unmapped.length) fIssues.push({ level: "info", message: `Not imported (unmapped columns): ${unmapped.slice(0, 8).join(", ")}${unmapped.length > 8 ? "…" : ""}.` });
    loadProspects(list, [], fIssues, source);
  };

  const reparseText = () => {
    if (docText === null) return;
    const r = parseResearchText(docText.split("\f"));
    loadProspects(r.prospects, r.rowIssues, r.fileIssues, source);
  };

  const edit = (key: string, fn: (p: ResearchProspect) => void) =>
    setRows((rs) => rs.map((r) => {
      if (r.key !== key) return r;
      const p = structuredClone(r.prospect);
      fn(p);
      return { ...r, prospect: p };
    }));

  const copy = async (what: string, body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      download(`${what}.txt`, body, "text/plain");
    }
  };

  const selected = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => r.include && !hasErrors(issues[i]!));
  const counts = {
    errors: issues.filter(hasErrors).length,
    flagged: checks ? checks.filter((c) => { const f = flagsOf(c); return f.dup || f.exc || f.before || f.same !== null; }).length : 0,
  };

  const doImport = () => {
    if (!campaign) return;
    setMsg(null);
    start(async () => {
      const res = await importResearch({
        workspaceId: campaign.workspaceId,
        campaignId: campaign.id,
        batchId: batchChoice === "today" ? null : batchChoice,
        researchDate: batchChoice === "today" ? researchDate || null : null,
        submissionKey,
        source,
        rows: selected.map(({ r, i }) => ({ prospect: effective[i]!, allowFlagged: r.allowFlagged })),
      });
      if (!res.ok || !res.data) setMsg({ ok: false, text: res.error ?? "Import failed." });
      else {
        setResult(res.data);
        setMsg({ ok: true, text: res.message ?? "Imported." });
      }
    });
  };

  if (campaigns.length === 0) return null;

  // ---------------------------------------------------------------------------------------------
  if (result) {
    return (
      <div className="space-y-4">
        <Notice tone="positive" title={msg?.text}>
          Imported prospects are unpublished drafts in <span className="font-medium">{result.batchTitle}</span>. Review and publish them when ready; the client sees nothing until then.
        </Notice>
        {result.skipped.length > 0 && (
          <div className="panel p-4">
            <p className="mb-2 text-[13px] font-medium">Skipped ({result.skipped.length})</p>
            <ul className="space-y-1 text-[13px]">
              {result.skipped.map((s) => <li key={s.index}><span className="font-medium">{s.name}</span>: <span className="text-mute">{s.reason}</span></li>)}
            </ul>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Link href={`/admin/batches/${result.batchId}`} className={buttonClass("primary")}>Review &amp; publish batch →</Link>
          <Button onClick={reset}><RotateCcw className="h-4 w-4" /> Import more research</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* 1–3: where the research goes */}
      <div className="panel grid gap-4 p-4 md:grid-cols-3">
        <div>
          <label className="label" htmlFor="imp-campaign">1. Client and campaign <span className="text-negative">*</span></label>
          <select id="imp-campaign" className="field" value={campaignId} onChange={(e) => { setCampaignId(e.target.value); setBatchChoice("today"); setResearchDate(campaigns.find((c) => c.id === e.target.value)?.today ?? ""); }}>
            <option value="">Choose…</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.workspaceName} · {c.name}{c.status !== "active" ? ` (${c.status})` : ""}</option>)}
          </select>
          {campaign && <p className="hint">{template ? `Scorecard: out of ${template.max_score}, threshold ${template.threshold}.` : "No scorecard: overall scores are recorded as given."}</p>}
        </div>
        <div>
          <label className="label" htmlFor="imp-batch">2. Draft batch</label>
          <select id="imp-batch" className="field" value={batchChoice} onChange={(e) => setBatchChoice(e.target.value)} disabled={!campaign}>
            <option value="today">Today&apos;s draft batch (created if needed)</option>
            {batchOptions.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
          </select>
          <p className="hint">Imported prospects are added as unpublished drafts. Nothing is published automatically.</p>
        </div>
        <div>
          <label className="label" htmlFor="imp-date">Research date</label>
          <input id="imp-date" type="date" className="field" value={researchDate} onChange={(e) => setResearchDate(e.target.value)} disabled={!campaign || batchChoice !== "today"} />
          <p className="hint">Defaults to today in the client&apos;s time zone. You are recorded as the researcher.</p>
        </div>
      </div>

      {/* 4: research input */}
      {rows.length === 0 && !table && (
        <div className="panel p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist">
            <span className="mr-2 text-[13px] font-medium">3. Add the research</span>
            {(["paste", "file"] as const).map((m) => (
              <button key={m} role="tab" aria-selected={method === m} onClick={() => setMethod(m)}
                className={cx("rounded-[6px] px-3 py-1.5 text-[13px]", method === m ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2")}>
                {m === "paste" ? "Paste JSON from Claude (recommended)" : "Upload a file"}
              </button>
            ))}
          </div>

          {method === "paste" ? (
            <>
              <div className="mb-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => copy("instructions", claudeInstructions({ client: campaign?.workspaceName, campaign: campaign?.name, services: campaign?.services, scorecard: template?.criteria, max: template?.max_score ?? null }))}>
                  <ClipboardCopy className="h-3.5 w-3.5" /> {copied === "instructions" ? "Copied" : "Copy instructions for Claude"}
                </Button>
                <Button size="sm" onClick={() => copy("schema", JSON.stringify(RESEARCH_JSON_SCHEMA, null, 2))}>
                  <ClipboardCopy className="h-3.5 w-3.5" /> {copied === "schema" ? "Copied" : "Copy JSON schema"}
                </Button>
                <Button size="sm" onClick={() => download("proddock-research-example.json", JSON.stringify(EXAMPLE_RESEARCH, null, 2), "application/json")}>
                  <Download className="h-3.5 w-3.5" /> Download example JSON
                </Button>
              </div>
              <p className="hint mb-2">Give Claude the copied instructions with your research request{campaign ? " (they include this campaign's scorecard)" : ""}, then paste its JSON reply here.</p>
              <textarea className="field min-h-[220px] font-mono text-[12px]" value={jsonText} onChange={(e) => setJsonText(e.target.value)}
                placeholder='{"schema": "proddock.research.v1", "prospects": [ … ]}' aria-label="Research JSON" spellCheck={false} />
              <div className="mt-2 flex gap-2">
                <Button variant="primary" onClick={validateJson} disabled={!jsonText.trim() || !campaign}>Validate and preview</Button>
                {!campaign && <span className="self-center text-[12.5px] text-mute">Choose a campaign first.</span>}
              </div>
            </>
          ) : (
            <>
              <label className={cx("flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[8px] border border-dashed border-line px-4 py-8 text-center text-[13px]", !campaign && "pointer-events-none opacity-50")}>
                <FileUp className="h-5 w-5 text-mute" />
                <span><span className="font-medium">Choose a file</span>: JSON, CSV, XLSX, PDF, DOCX, TXT or Markdown (up to 10 MB)</span>
                <input ref={fileRef} type="file" className="sr-only" accept=".json,.csv,.xlsx,.pdf,.docx,.txt,.md,.markdown"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} disabled={!campaign || pending} />
              </label>
              <p className="hint mt-2">
                Files are read on ProdDock&apos;s own server; nothing is sent to an outside service. Documents are read with ProdDock&apos;s prospect-pack template; anything unclear is flagged, not guessed.
                For spreadsheets you will map columns next. <a className="underline" href="/api/import-template">Download the spreadsheet template</a>.
              </p>
              {pending && <p className="mt-2 text-[13px] text-mute">Reading the file…</p>}
            </>
          )}
        </div>
      )}

      {fileIssues.length > 0 && (
        <Notice tone={fileIssues.some((i) => i.level === "error") ? "negative" : "info"} title={source.filename ?? undefined}>
          <ul className="list-disc pl-5">{fileIssues.map((i, n) => <li key={n}>{i.message}</li>)}</ul>
        </Notice>
      )}

      {/* Spreadsheet column mapping */}
      {table && rows.length === 0 && (
        <div className="panel p-4">
          <p className="mb-1 text-[13px] font-medium">Match the spreadsheet columns ({table.rows.length} rows in {source.filename})</p>
          <p className="hint mb-3">Columns were matched automatically where the names were clear. A spreadsheet can carry up to three contacts and three sources per row, an overall score with its maximum, and a breakdown written as &quot;Criterion: points; …&quot;. Findings, more contacts or sources, and per-criterion justifications need JSON.</p>
          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {table.headers.map((h, i) => (
              <div key={i} className="flex items-center gap-2 text-[13px]">
                <span className="w-[42%] truncate" title={h}>{h}</span>
                <select className="field !py-1 text-[12.5px]" value={table.mapping[i] ?? ""} aria-label={`Field for column ${h}`}
                  onChange={(e) => setTable({ ...table, mapping: Object.fromEntries(Object.entries({ ...table.mapping, [i]: e.target.value }).filter(([k, v]) => v && (Number(k) === i || v !== e.target.value))) })}>
                  <option value="">Don&apos;t import</option>
                  {TABLE_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.group}: {f.label}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={applyMapping}>Preview prospects</Button>
            <Button onClick={reset}>Start again</Button>
          </div>
        </div>
      )}

      {/* 5–8: preview, correct, select, import */}
      {rows.length > 0 && (
        <>
          <details className="panel p-4 text-[13px]">
            <summary className="cursor-pointer font-medium">Batch defaults <span className="font-normal text-mute">(fill empty fields for every prospect, e.g. country or service)</span></summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(["country", "region", "city", "industry", "category", "relevant_service"] as const).map((k) => (
                <div key={k}>
                  <label className="label" htmlFor={`def-${k}`}>{k === "relevant_service" ? "Relevant service" : k[0]!.toUpperCase() + k.slice(1)}</label>
                  <input id={`def-${k}`} className="field" value={defaults[k] ?? ""} onChange={(e) => setDefaults({ ...defaults, [k]: e.target.value })} />
                </div>
              ))}
              {(["priority", "confidence"] as const).map((k) => (
                <div key={k}>
                  <label className="label" htmlFor={`def-${k}`}>{k === "confidence" ? "Research confidence" : "Priority"}</label>
                  <select id={`def-${k}`} className="field" value={defaults[k] ?? ""} onChange={(e) => setDefaults({ ...defaults, [k]: e.target.value as "high" })}>
                    <option value="">As given (else medium)</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
                  </select>
                </div>
              ))}
            </div>
          </details>

          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium">4. Check the preview</span>
            <Pill>{rows.length} found</Pill>
            <Pill tone="positive">{selected.length} selected</Pill>
            {counts.errors > 0 && <Pill tone="negative">{counts.errors} must be fixed</Pill>}
            {counts.flagged > 0 && <Pill tone="caution">{counts.flagged} possible duplicates or exclusions</Pill>}
            {checking && <span className="text-mute">Checking duplicates…</span>}
            <span className="flex-1" />
            {docText !== null && <Button size="sm" onClick={() => setOpen(open === "__text" ? null : "__text")}>Edit extracted text</Button>}
            <Button size="sm" onClick={reset}>Start again</Button>
          </div>

          {open === "__text" && docText !== null && (
            <div className="panel p-4">
              <p className="hint mb-2">Correct the text the document produced (for example, put each prospect under its own heading), then read it again. Pages are separated by a form-feed line.</p>
              <textarea className="field min-h-[260px] font-mono text-[12px]" value={docText} onChange={(e) => setDocText(e.target.value)} aria-label="Extracted text" />
              <Button className="mt-2" onClick={reparseText}>Read the text again</Button>
            </div>
          )}

          <div className="panel overflow-x-auto">
            <table className="w-full min-w-[980px] text-[13px]">
              <thead className="border-b border-line text-left text-[12px] text-mute">
                <tr>
                  <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Select all importable rows"
                    checked={selected.length > 0 && selected.length === rows.filter((r, i) => !hasErrors(issues[i]!) && !Object.values(flagsOf(checks?.[i])).some((v) => v === true || (typeof v === "number"))).length}
                    onChange={(e) => setRows((rs) => rs.map((r, i) => { const f = flagsOf(checks?.[i]); const flagged = f.dup || f.exc || f.before || f.same !== null; return flagged && !r.allowFlagged ? r : { ...r, include: e.target.checked }; }))} /></th>
                  <th className="px-2 py-2">Organisation</th>
                  <th className="px-2 py-2">Opportunity</th>
                  <th className="px-2 py-2">Location</th>
                  <th className="px-2 py-2">Contact</th>
                  <th className="px-2 py-2">Score</th>
                  <th className="px-2 py-2">Reason for selection</th>
                  <th className="px-2 py-2">Sources</th>
                  <th className="px-2 py-2">Checks</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = effective[i]!;
                  const iss = issues[i]!;
                  const errs = iss.filter((x) => x.level === "error");
                  const warns = iss.filter((x) => x.level === "warning");
                  const f = flagsOf(checks?.[i]);
                  const flagged = f.dup || f.exc || f.before || f.same !== null;
                  const c0 = p.contacts[0];
                  const isOpen = open === r.key;
                  return (
                    <RowView key={r.key} n={i + 1} r={r} p={p} isOpen={isOpen} errs={errs} warns={warns} infos={iss.filter((x) => x.level === "info")}
                      ck={checks?.[i]} flagged={flagged} f={f} c0={c0} template={template}
                      onToggleOpen={() => setOpen(isOpen ? null : r.key)}
                      onInclude={(v) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, include: v, allowFlagged: flagged ? v : x.allowFlagged } : x)))}
                      onEdit={(fn) => edit(r.key, fn)} />
                  );
                })}
              </tbody>
            </table>
          </div>

          {msg && <Notice tone={msg.ok ? "positive" : "negative"}>{msg.text}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={doImport} disabled={pending || selected.length === 0 || !campaign || checking || !checks}>
              {pending ? "Importing…" : `5. Import ${selected.length} prospect${selected.length === 1 ? "" : "s"} as drafts`}
            </Button>
            <span className="text-[12.5px] text-mute">
              Into {batchChoice === "today" ? `today's draft batch (${researchDate || campaign?.today})` : batchOptions.find((b) => b.id === batchChoice)?.title}. Rows with errors are not imported.
            </span>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------

const inputCls = "field !py-1 !text-[12.5px]";

function RowView({
  n, r, p, isOpen, errs, warns, infos, ck, flagged, f, c0, template, onToggleOpen, onInclude, onEdit,
}: {
  n: number; r: Row; p: ResearchProspect; isOpen: boolean; errs: Issue[]; warns: Issue[]; infos: Issue[]; ck: RowCheck | undefined;
  flagged: boolean; f: ReturnType<typeof flagsOf>; c0: ResearchProspect["contacts"][number] | undefined; template: TemplateInfo | null;
  onToggleOpen: () => void; onInclude: (v: boolean) => void; onEdit: (fn: (p: ResearchProspect) => void) => void;
}) {
  const scoreText = p.score && p.score.total !== null && !Number.isNaN(p.score.total) ? `${p.score.total}${p.score.max ? `/${p.score.max}` : template ? `/${template.max_score}` : ""}` : "";
  const setScore = (v: string) => onEdit((x) => {
    const m = v.trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/);
    if (!v.trim()) x.score = null;
    else x.score = { total: m ? Number(m[1]) : NaN, max: m?.[2] ? Number(m[2]) : x.score?.max ?? null, breakdown: x.score?.breakdown ?? [], note: x.score?.note ?? null };
  });
  const ensureContact = (x: ResearchProspect) => {
    if (!x.contacts[0]) x.contacts.push({ name: null, job_title: null, department: null, email: null, verification: null, profile_url: null, phone: null, source: null, notes: null, primary: true });
    return x.contacts[0]!;
  };
  return (
    <>
      <tr className={cx("border-b border-line align-top", errs.length ? "bg-negative/5" : !r.include && "opacity-70")}>
        <td className="px-3 py-2">
          <input type="checkbox" checked={r.include && errs.length === 0} disabled={errs.length > 0} onChange={(e) => onInclude(e.target.checked)}
            aria-label={`Import ${p.organisation.name ?? `row ${n}`}`} title={errs.length ? "Fix the errors first" : flagged ? "Tick to import despite the flag" : undefined} />
        </td>
        <td className="px-2 py-2">
          <input className={inputCls} value={p.organisation.name ?? ""} aria-label={`Organisation, row ${n}`} onChange={(e) => onEdit((x) => { x.organisation.name = e.target.value || null; })} />
          {p.organisation.website && <p className="mt-0.5 truncate text-[11.5px] text-mute">{p.organisation.website}</p>}
        </td>
        <td className="max-w-[220px] px-2 py-2">
          <input className={inputCls} value={p.opportunity.project_name ?? ""} placeholder="Project" aria-label={`Project, row ${n}`} onChange={(e) => onEdit((x) => { x.opportunity.project_name = e.target.value || null; })} />
          {p.opportunity.details && <p className="mt-0.5 line-clamp-2 text-[11.5px] text-mute">{p.opportunity.details}</p>}
        </td>
        <td className="px-2 py-2">
          <input className={cx(inputCls, "w-[120px]")} value={p.organisation.city ?? ""} placeholder="City" aria-label={`City, row ${n}`} onChange={(e) => onEdit((x) => { x.organisation.city = e.target.value || null; })} />
          {(p.organisation.region || p.organisation.country) && <p className="mt-0.5 text-[11.5px] text-mute">{[p.organisation.region, p.organisation.country].filter(Boolean).join(", ")}</p>}
        </td>
        <td className="max-w-[200px] px-2 py-2">
          {c0 ? <>
            <p className="truncate">{c0.name ?? <span className="text-mute">{c0.job_title}</span>}</p>
            {c0.name && c0.job_title && <p className="truncate text-[11.5px] text-mute">{c0.job_title}</p>}
            <p className="truncate text-[11.5px]">{c0.email ?? <span className="text-faint">No email</span>}</p>
          </> : <span className="text-faint">None</span>}
          {p.contacts.length > 1 && <p className="text-[11.5px] text-mute">+{p.contacts.length - 1} more</p>}
        </td>
        <td className="px-2 py-2">
          <input className={cx(inputCls, "w-[64px]")} value={scoreText} placeholder="—" aria-label={`Score, row ${n}`}
            onChange={(e) => setScore(e.target.value)} />
        </td>
        <td className="max-w-[240px] px-2 py-2"><p className="line-clamp-3 text-[12.5px]">{p.opportunity.why_selected ?? <span className="text-faint">Not given</span>}</p></td>
        <td className="px-2 py-2">{p.sources.length ? <Pill>{p.sources.length}</Pill> : <span className="text-faint">None</span>}</td>
        <td className="px-2 py-2">
          <div className="flex flex-wrap gap-1">
            {errs.length > 0 && <Pill tone="negative">{errs.length} error{errs.length > 1 ? "s" : ""}</Pill>}
            {f.before && <Pill tone="muted">Imported before</Pill>}
            {f.same !== null && <Pill tone="caution">Same as row {f.same + 1}</Pill>}
            {f.exc && <Pill tone="negative">Exclusion match</Pill>}
            {f.dup && <Pill tone="caution">Possible duplicate</Pill>}
            {warns.length > 0 && <Pill tone="caution">{warns.length} warning{warns.length > 1 ? "s" : ""}</Pill>}
            {!errs.length && !warns.length && !flagged && <Pill tone="positive">Ready</Pill>}
          </div>
        </td>
        <td className="px-2 py-2">
          <button onClick={onToggleOpen} aria-expanded={isOpen} aria-label={`Details for row ${n}`} className="rounded p-1 text-mute hover:bg-paper-2">
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b border-line bg-surface-2/50">
          <td colSpan={10} className="px-4 py-4">
            <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
              <div className="grid gap-3 sm:grid-cols-2">
                <Edit label="Website" v={p.organisation.website} on={(v) => onEdit((x) => { x.organisation.website = v; })} />
                <Edit label="Category" v={p.organisation.category} on={(v) => onEdit((x) => { x.organisation.category = v; })} />
                <Edit label="Address or location" v={p.organisation.address} on={(v) => onEdit((x) => { x.organisation.address = v; })} />
                <Edit label="Country" v={p.organisation.country} on={(v) => onEdit((x) => { x.organisation.country = v; })} />
                <Edit label="Project details" v={p.opportunity.details} long on={(v) => onEdit((x) => { x.opportunity.details = v; })} />
                <Edit label="Reason for selection" v={p.opportunity.why_selected} long on={(v) => onEdit((x) => { x.opportunity.why_selected = v; })} />
                <Edit label="Why now" v={p.opportunity.why_now} long on={(v) => onEdit((x) => { x.opportunity.why_now = v; })} />
                <Edit label="Suggested approach" v={p.outreach.suggested_approach} long on={(v) => onEdit((x) => { x.outreach.suggested_approach = v; })} />
                <Edit label="Relevant client service" v={p.opportunity.relevant_service} on={(v) => onEdit((x) => { x.opportunity.relevant_service = v; })} />
                <Edit label="Risks and uncertainties" v={p.opportunity.risks} long on={(v) => onEdit((x) => { x.opportunity.risks = v; })} />
                <Edit label="Needs verification" v={p.opportunity.needs_verification} long on={(v) => onEdit((x) => { x.opportunity.needs_verification = v; })} />
                <Edit label="Internal note (ProdDock only)" v={p.internal_notes} long on={(v) => onEdit((x) => { x.internal_notes = v; })} />
                <Edit label="Primary contact name" v={c0?.name ?? null} on={(v) => onEdit((x) => { ensureContact(x).name = v; })} />
                <Edit label="Primary contact job title" v={c0?.job_title ?? null} on={(v) => onEdit((x) => { ensureContact(x).job_title = v; })} />
                <Edit label="Primary contact business email" v={c0?.email ?? null} on={(v) => onEdit((x) => { ensureContact(x).email = v?.toLowerCase() ?? null; })} />
                <div>
                  <label className="label" htmlFor={`ver-${r.key}`}>Email verification</label>
                  <select id={`ver-${r.key}`} className={inputCls} value={c0?.verification ?? ""} onChange={(e) => onEdit((x) => { ensureContact(x).verification = (e.target.value || null) as never; })}>
                    <option value="">Not stated</option>
                    <option value="verified_externally">Verified</option>
                    <option value="unverified">Unverified</option>
                    <option value="role_based">Role-based mailbox</option>
                    <option value="requires_verification">Requires verification</option>
                    <option value="email_unavailable">No email available</option>
                  </select>
                </div>
              </div>
              <div className="space-y-3 text-[12.5px]">
                {[...(errs.length ? [["Must fix", errs, "text-negative"]] : []), ...(warns.length ? [["Warnings", warns, "text-caution"]] : []), ...(infos.length ? [["Notes", infos, "text-mute"]] : [])].map(([t, list, cls]) => (
                  <div key={t as string}>
                    <p className="font-medium">{t as string}</p>
                    <ul className={cx("list-disc pl-4", cls as string)}>{(list as Issue[]).map((x, k) => <li key={k}>{x.message}</li>)}</ul>
                  </div>
                ))}
                {ck && ck.duplicates.length > 0 && (
                  <div><p className="font-medium">Possible duplicates</p>
                    <ul className="list-disc pl-4">{ck.duplicates.map((d) => <li key={d.prospect_id}><Link className="underline" href={`/admin/prospects/${d.prospect_id}`} target="_blank">{d.organisation_name}</Link> ({d.campaign_name}): {d.reasons.join(", ")}</li>)}</ul></div>
                )}
                {ck && ck.exclusions.length > 0 && (
                  <div><p className="font-medium text-negative">Exclusion list</p>
                    <ul className="list-disc pl-4">{ck.exclusions.map((x, k) => <li key={k}>{x.organisation ?? x.domain_or_email}: {x.reason.replace(/_/g, " ")}</li>)}</ul>
                    <p className="text-mute">Outreach stays blocked while the exclusion is active.</p></div>
                )}
                {ck?.alreadyImported && <p>Already imported: <Link className="underline" href={`/admin/prospects/${ck.alreadyImported.prospect_id}`} target="_blank">open the existing prospect</Link>. Importing again is skipped.</p>}
                {p.contacts.length > 0 && (
                  <div><p className="font-medium">Contacts ({p.contacts.length})</p>
                    <ul className="list-disc pl-4">{p.contacts.map((c, k) => <li key={k}>{[c.name, c.job_title].filter(Boolean).join(", ")}{c.email ? ` · ${c.email}` : ""}{c.notes ? ` (${c.notes})` : ""}</li>)}</ul></div>
                )}
                {p.sources.length > 0 && (
                  <div><p className="font-medium">Sources ({p.sources.length})</p>
                    <ul className="list-disc pl-4">{p.sources.map((s, k) => <li key={k}>{s.title}{s.published_on ? `, ${s.published_on}` : ""}</li>)}</ul></div>
                )}
                {p.score?.breakdown.length ? (
                  <div><p className="font-medium">Score breakdown</p>
                    <ul className="list-disc pl-4">{p.score.breakdown.map((b, k) => <li key={k}>{b.criterion}: {b.points ?? "?"} ({b.status.replace("_", " ")})</li>)}</ul></div>
                ) : null}
                {p.findings.length > 0 && <p>{p.findings.length} finding{p.findings.length > 1 ? "s" : ""} will be imported.</p>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Edit({ label, v, on, long }: { label: string; v: string | null; on: (v: string | null) => void; long?: boolean }) {
  const id = useId();
  return (
    <div className={long ? "sm:col-span-2" : undefined}>
      <label className="label" htmlFor={id}>{label}</label>
      {long
        ? <textarea id={id} className={cx(inputCls, "min-h-[56px]")} value={v ?? ""} onChange={(e) => on(e.target.value || null)} />
        : <input id={id} className={inputCls} value={v ?? ""} onChange={(e) => on(e.target.value || null)} />}
    </div>
  );
}
