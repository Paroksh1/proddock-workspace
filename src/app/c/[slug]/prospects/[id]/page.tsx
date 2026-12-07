import type { Metadata } from "next";
import { ClientDossier } from "../../client-dossier";

export const metadata: Metadata = { title: "Prospect" };

export default async function ClientProspect({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ version?: string }> }) {
  const { slug, id } = await params;
  return <ClientDossier slug={slug} id={id} sp={await searchParams} mode="prospects" />;
}
