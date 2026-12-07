import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { changePassword } from "./actions";
import { BrandMark } from "@/components/brand";

export const metadata: Metadata = { title: "Set your password" };

export default async function PasswordPage() {
  const user = await requireUser({ allowPasswordChange: true });
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <p className="text-[15px] font-semibold">ProdDock Workspace</p>
        </div>
        <div className="panel p-6">
          <h1 className="text-[16px] font-semibold">{user.mustChangePassword ? "Choose your password" : "Change password"}</h1>
          <p className="mb-5 mt-1 text-[13px] text-mute">
            {user.mustChangePassword
              ? "You signed in with a temporary password. Choose a private password to continue."
              : "Choose a new password for your account."}{" "}
            Use at least 12 characters with upper- and lower-case letters and a number.
          </p>
          <ActionForm action={changePassword} className="space-y-4">
            <div>
              <label htmlFor="password" className="label">New password</label>
              <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} required className="field" />
            </div>
            <div>
              <label htmlFor="confirm" className="label">Confirm new password</label>
              <input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} required className="field" />
            </div>
            <SubmitButton className="w-full" pendingLabel="Saving…">Save password</SubmitButton>
          </ActionForm>
        </div>
      </div>
    </main>
  );
}
