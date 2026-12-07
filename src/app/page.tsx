import { redirect } from "next/navigation";
import { requireUser, listAccessibleWorkspaces } from "@/lib/auth";

export default async function Home() {
  const user = await requireUser();
  if (user.isStaff) redirect("/admin");
  const workspaces = await listAccessibleWorkspaces(user.id);
  if (workspaces.length === 1) redirect(`/c/${workspaces[0]!.slug}`);
  return (
    <main className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-[18px] font-semibold">Choose a workspace</h1>
      {workspaces.length === 0 ? (
        <p className="mt-2 text-[13.5px] text-mute">Your account is not linked to a workspace yet. Contact ProdDock.</p>
      ) : (
        <ul className="panel mt-4 divide-y divide-line">
          {workspaces.map((w) => (
            <li key={w.id}>
              <a href={`/c/${w.slug}`} className="block px-4 py-3 hover:bg-surface-2">
                <span className="font-medium">{w.name}</span>
                <span className="block text-[12.5px] text-mute">{w.client_org_name}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <form action="/auth/signout" method="post" className="mt-6">
        <button className="link text-[13px]">Sign out</button>
      </form>
    </main>
  );
}
