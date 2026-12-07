import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { LoginForm } from "./login-form";
import { BrandMark } from "@/components/brand";
import { buttonClass } from "@/components/ui";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : undefined;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-[380px]">
        <div className="mb-6 flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <div>
            <p className="text-[15px] font-semibold tracking-[-0.01em]">ProdDock Workspace</p>
            <p className="text-[12.5px] text-mute">Client Outreach Portal</p>
          </div>
        </div>
        <div className="panel p-6">
          {user ? (
            <>
              <h1 className="text-[16px] font-semibold">You are already signed in</h1>
              <p className="mb-5 mt-1 text-[13px] text-mute">
                Signed in as <span className="font-medium text-ink">{user.fullName}</span> ({user.email}). To use a different account, sign out first.
              </p>
              <div className="flex flex-col gap-2">
                <Link href={next ?? "/"} className={buttonClass("primary", "md", "w-full justify-center")}>Continue as {user.fullName}</Link>
                <form action="/auth/signout" method="post">
                  {next && <input type="hidden" name="next" value={next} />}
                  <button type="submit" className={buttonClass("secondary", "md", "w-full justify-center")}>Sign out and use another account</button>
                </form>
              </div>
            </>
          ) : (
            <>
            <h1 className="text-[16px] font-semibold">Sign in</h1>
            <p className="mb-5 mt-1 text-[13px] text-mute">Accounts are created by ProdDock. There is no public registration.</p>
            {sp.reason === "signed-out" && (
              <p className="mb-4 rounded-[6px] border border-line bg-surface-2 px-3 py-2 text-[12.5px] text-mute">Your session ended. Sign in again to continue.</p>
            )}
            <LoginForm next={sp.next} />
            </>
          )}
        </div>
        <p className="mt-5 text-[12px] leading-relaxed text-faint">
          Forgotten your password? Ask your ProdDock contact to issue a new temporary password.
        </p>
      </div>
    </main>
  );
}
