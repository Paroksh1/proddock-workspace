"use client";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Loader2 } from "lucide-react";
import type { ActionResult } from "@/lib/action";
import { buttonClass } from "@/components/ui";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "accent";

export function SubmitButton({
  children,
  variant = "primary",
  size = "md",
  pendingLabel,
  className,
  name,
  value,
  disabled,
  formNoValidate,
}: {
  children: ReactNode;
  variant?: Variant;
  size?: "sm" | "md";
  pendingLabel?: string;
  className?: string;
  name?: string;
  value?: string;
  disabled?: boolean;
  formNoValidate?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      formNoValidate={formNoValidate}
      disabled={pending || disabled}
      aria-busy={pending}
      className={buttonClass(variant, size, className)}
    >
      {pending && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}

export function FormMessage({ result }: { result: ActionResult | undefined }) {
  if (!result) return null;
  if (result.error)
    return (
      <p role="alert" className="rounded-[6px] border border-[#ecc7c1] bg-neg-soft px-3 py-2 text-[13px] text-neg">
        {result.error}
      </p>
    );
  if (result.ok && result.message)
    return (
      <p role="status" className="rounded-[6px] border border-[#c7dfd0] bg-pos-soft px-3 py-2 text-[13px] text-pos">
        {result.message}
      </p>
    );
  return null;
}

export function FieldError({ result, name }: { result: ActionResult | undefined; name: string }) {
  const msg = result?.fieldErrors?.[name];
  if (!msg) return null;
  return <p className="mt-1 text-[12px] text-neg">{msg}</p>;
}

/**
 * A form bound to a server action that returns ActionResult. Shows errors inline,
 * refreshes server data on success, and optionally resets or redirects.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  redirectOnSuccess,
  onSuccess,
  showMessage = true,
  id,
}: {
  action: (prev: ActionResult, fd: FormData) => Promise<ActionResult>;
  children: ReactNode | ((state: ActionResult) => ReactNode);
  className?: string;
  resetOnSuccess?: boolean;
  redirectOnSuccess?: string;
  onSuccess?: (r: ActionResult) => void;
  showMessage?: boolean;
  id?: string;
}) {
  const [state, formAction] = useActionState(action, { ok: false } as ActionResult);
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const handled = useRef<ActionResult | null>(null);
  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state.ok) {
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.(state);
      if (redirectOnSuccess) router.push(redirectOnSuccess);
      else router.refresh();
    }
  }, [state, resetOnSuccess, redirectOnSuccess, router, onSuccess]);
  return (
    <form ref={ref} action={formAction} className={clsx(className)} id={id} noValidate={false}>
      {showMessage && (state.error || (state.ok && state.message)) && (
        <div className="mb-3">
          <FormMessage result={state} />
        </div>
      )}
      {typeof children === "function" ? children(state) : children}
    </form>
  );
}
