import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { NewClientForm } from "./new-client-form";

export const metadata = { title: "New client" };

export default async function NewClientPage() {
  await requireSuperAdmin();
  return (
    <>
      <PageHeader title="New client" crumbs={[{ label: "Clients", href: "/admin/clients" }, { label: "New" }]}
        description="Creates the client, their private portal and the logins for the people who will use it. No sample data is added." />
      <div className="panel max-w-3xl px-5 py-5"><NewClientForm /></div>
    </>
  );
}
