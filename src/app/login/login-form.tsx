"use client";
import { useActionState } from "react";
import { signIn } from "./actions";
import { SubmitButton, FormMessage } from "@/components/client/forms";
import type { ActionResult } from "@/lib/action";

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signIn, { ok: false } as ActionResult);
  return (
    <form action={action} className="space-y-4">
      <FormMessage result={state} />
      <input type="hidden" name="next" value={next ?? ""} />
      <div>
        <label htmlFor="email" className="label">Work email</label>
        <input id="email" name="email" type="email" autoComplete="username" required className="field" autoFocus />
      </div>
      <div>
        <label htmlFor="password" className="label">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="field" />
      </div>
      <SubmitButton className="w-full" pendingLabel="Signing in…">Sign in</SubmitButton>
    </form>
  );
}
