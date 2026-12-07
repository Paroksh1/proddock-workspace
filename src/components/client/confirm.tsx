"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui";

/** Accessible modal used for confirmations and short forms. */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[rgba(29,28,26,0.32)]" />
        <Dialog.Content
          className={`fixed inset-x-3 bottom-3 z-50 max-h-[88vh] overflow-y-auto rounded-[10px] border border-line bg-surface p-5 shadow-2xl sm:inset-auto sm:left-1/2 sm:top-[12vh] sm:bottom-auto sm:w-full sm:-translate-x-1/2 ${wide ? "sm:max-w-2xl" : "sm:max-w-md"}`}
        >
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-[15px] font-semibold text-ink">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-1 text-[13px] text-mute">{description}</Dialog.Description>}
            </div>
            <Dialog.Close className={buttonClass("ghost", "sm", "-mr-2 -mt-1 px-1.5")} aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
