import { Download } from "lucide-react";
import { buttonClass } from "@/components/ui";
import type { PortalContext } from "@/server/portal";

const LABELS: Record<string, string> = { prospects: "Prospects", outreach: "Outreach log", responses: "Responses", decisions: "Decisions" };

/** CSV export links. Shown to client users only when ProdDock has enabled exports for the workspace. */
export function ExportLinks({ ctx, kinds }: { ctx: PortalContext; kinds: (keyof typeof LABELS)[] }) {
  if (ctx.preview) return ctx.ws.clientExportsEnabled ? <span className="text-[12px] text-faint">Client CSV exports are enabled</span> : null;
  if (!ctx.ws.clientExportsEnabled) return null;
  return (
    <>
      {kinds.map((k) => (
        <a key={k} href={`/api/export/${k}?workspace=${ctx.ws.id}`} className={buttonClass("secondary", "sm")} download>
          <Download aria-hidden className="h-3.5 w-3.5" /> {LABELS[k]} CSV
        </a>
      ))}
    </>
  );
}
