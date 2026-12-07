"use client";
import { Printer } from "lucide-react";
import { buttonClass } from "@/components/ui";

export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={buttonClass("secondary", "md", "no-print")}>
      <Printer aria-hidden className="h-3.5 w-3.5" /> {label}
    </button>
  );
}
