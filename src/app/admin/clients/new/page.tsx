import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { NewClientForm } from "./new-client-form";

export const metadata = { title: "New client" };

export default async function NewClientPage() {
  await requireSuperAdmin();
  return (
    <>
      <PageHeader title="New client" crumbs={[{ label: "Clients", href: "/admin/clients" }, { label: "New" }]}
        description="Creates the client organisation and an empty, private workspace. No sample data is added." />
      <div className="panel max-w-2xl px-5 py-5"><NewClientForm /></div>
    </>
  );
}
