import type { ReactNode } from "react";
import { HelpCircle } from "lucide-react";

/**
 * Short contextual help for an admin page: what it is for, what to do, what the client sees and
 * whether the work is private, draft or published. Collapsed by default; never a popup.
 */
export function PageHelp({
  purpose,
  todo,
  client,
  visibility,
  children,
}: {
  purpose: ReactNode;
  todo: ReactNode;
  client: ReactNode;
  visibility: "private" | "draft" | "published" | "mixed";
  children?: ReactNode;
}) {
  const vis = {
    private: "Private to ProdDock. The client never sees this.",
    draft: "Drafts stay private until you publish them.",
    published: "Actions here are visible to the client.",
    mixed: "Some actions here are private and some are published; each one says which.",
  }[visibility];
  return (
    <details className="group mb-5 rounded-[8px] border border-line bg-surface-2/60 text-[13px]">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-ink-2 [&::-webkit-details-marker]:hidden">
        <HelpCircle className="h-4 w-4 shrink-0 text-mute" aria-hidden />
        <span className="min-w-0 flex-1 truncate"><span className="font-medium">About this page:</span> {purpose}</span>
        <span className="shrink-0 text-[12px] text-mute group-open:hidden">Show</span>
        <span className="hidden shrink-0 text-[12px] text-mute group-open:inline">Hide</span>
      </summary>
      <dl className="grid gap-x-6 gap-y-2 border-t border-line px-3 py-3 sm:grid-cols-[150px_1fr]">
        <dt className="text-mute">What to do here</dt>
        <dd>{todo}</dd>
        <dt className="text-mute">What the client sees</dt>
        <dd>{client}</dd>
        <dt className="text-mute">Private or published</dt>
        <dd>{vis}</dd>
        {children}
      </dl>
    </details>
  );
}
