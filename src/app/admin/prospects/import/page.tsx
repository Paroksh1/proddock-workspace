import { redirect } from "next/navigation";

/** The CSV importer moved into the Import Research centre, which also handles column mapping. */
export default function LegacyImportPage() {
  redirect("/admin/import");
}
