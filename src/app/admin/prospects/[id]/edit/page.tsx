import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { loadFormOptions, loadProspectValues } from "../../form-data";
import { ProspectForm } from "../../prospect-form";

export const metadata = { title: "Edit prospect" };

export default async function EditProspectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await asUser(user.id, async (tx) => {
    const values = await loadProspectValues(tx, id);
    if (!values) return null;
    const opts = await loadFormOptions(tx, values.workspaceId);
    const [p] = await tx<{ approval_status: string; archived_at: string | null }[]>`select approval_status, archived_at from prospects where id = ${id}`;
    return { values, opts, approval: p!.approval_status, archived: !!p!.archived_at };
  });
  if (!data) notFound();
  const { values, opts } = data;
  return (
    <>
      <PageHeader
        title={`Edit ${values.org.organisation_name}`}
        crumbs={[{ label: "Prospects", href: "/admin/prospects" }, { label: values.org.organisation_name, href: `/admin/prospects/${id}` }, { label: "Edit" }]}
      />
      <ProspectForm
        initial={values}
        opts={opts}
        mode="edit"
        meta={{ updatedAt: values.updatedAt, published: values.published, batchLocked: values.batchLocked, approvalStatus: values.published ? data.approval : undefined }}
      />
    </>
  );
}
