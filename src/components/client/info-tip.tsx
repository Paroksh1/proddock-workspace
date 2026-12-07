"use client";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";

/** Small (i) with a definition. Keyboard focusable; also readable by screen readers. */
export function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip.Provider delayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" className="inline-flex h-4 w-4 items-center justify-center rounded-full text-faint hover:text-ink" aria-label={text}>
            <Info aria-hidden className="h-3 w-3" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={6}
            className="z-50 max-w-[280px] rounded-[6px] bg-ink px-2.5 py-1.5 text-[12px] leading-snug text-white shadow-lg"
          >
            {text}
            <Tooltip.Arrow className="fill-ink" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
