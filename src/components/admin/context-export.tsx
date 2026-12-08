"use client";
import { useState } from "react";
import { ClipboardCopy, Download } from "lucide-react";
import { Button, buttonClass } from "@/components/ui";

/** Export Research Context: JSON, Markdown, or a ready-to-paste prompt for the external research environment. */
export function ContextExport({ campaignId, compact = false }: { campaignId: string; compact?: boolean }) {
  const [history, setHistory] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const url = (format: string) => `/api/research-context/${campaignId}?format=${format}${history ? "" : "&history=0"}`;
  const copy = async () => {
    setMsg(null);
    try {
      const r = await fetch(url("prompt"), { cache: "no-store" });
      if (!r.ok) throw new Error();
      await navigator.clipboard.writeText(await r.text());
      setMsg("Prompt copied. Paste it into the external research project.");
    } catch {
      setMsg("Could not copy. Download the JSON instead.");
    }
  };
  return (
    <div className={compact ? "flex flex-wrap items-center gap-2" : "space-y-2"}>
      {!compact && <p className="text-[12.5px] text-mute">Current objective, offering, targeting, scorecard, threshold, policy, approvals, exclusions and suppressions, and the import schema version. No passwords, keys, internal notes or contact details beyond suppressed addresses.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={copy}><ClipboardCopy aria-hidden className="h-3.5 w-3.5" /> Copy research prompt</Button>
        <a className={buttonClass("secondary", "sm")} href={url("json")}><Download aria-hidden className="h-3.5 w-3.5" /> JSON</a>
        <a className={buttonClass("secondary", "sm")} href={url("md")}><Download aria-hidden className="h-3.5 w-3.5" /> Markdown</a>
        <label className="inline-flex items-center gap-1.5 text-[12.5px] text-mute"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /> Include earlier research and rejected history</label>
      </div>
      {msg && <p className="text-[12.5px] text-mute" role="status">{msg}</p>}
    </div>
  );
}
